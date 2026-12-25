import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'
import {
  mqttConnect,
  mqttDisconnect,
  mqttSubscribe,
  mqttUnsubscribe,
  mqttPublish,
  listenMqttState,
  listenMqttMessageBatch,
} from '@/api'
import { useSessionsStore } from '@/stores/sessions'
import { defaultMqttPort, mqttAddressLabel } from '@/utils/mqttConfig'
import {
  formatByteSize,
  hexToBase64,
  base64ByteLength,
  hexToText,
  topicMatchesFilter,
  validatePublishTopic,
  validateTopicFilter,
  encodePublishPayload,
  type MqttDisplayMode,
  type MqttPayloadFormat,
  type MqttQos,
} from '@/utils/mqttProtocol'

export interface MqttSub {
  topic: string
  qos: MqttQos
}

export interface MqttTimelineItem {
  id: string
  seq: number
  kind: 'recv' | 'sent' | 'sys'
  topic: string
  qos: MqttQos
  retain: boolean
  b64: string
  size: number
  time: number
  text?: string
}

export interface MqttPubHistoryItem {
  topic: string
  text: string
  format: MqttPayloadFormat
  qos: MqttQos
  retain: boolean
  time: number
}

export interface MqttSessionState {
  profileId: string
  status: 'connecting' | 'connected' | 'disconnected'
  connectedAt: number | null
  subs: MqttSub[]
  timeline: MqttTimelineItem[]
  nextSeq: number
  filterKey: string
  expandedSubs: Record<string, boolean>
  pubTopic: string
  pubFormat: MqttPayloadFormat
  pubQos: MqttQos
  pubRetain: boolean
  pubText: string
  pubTimerOn: boolean
  pubIntervalMs: number
  pubHistory: MqttPubHistoryItem[]
  displayMode: MqttDisplayMode
  streamQuery: string
  paused: boolean
  pausedMaxSeq: number
  pausedPendingCount: number
  nonSysTotal: number
}

const MAX_TIMELINE = 1200
const MAX_PENDING_MSGS = 3000
const FLUSH_INTERVAL_MS = 100
interface RawIncomingMsg {
  topic: string
  payloadBase64: string
  qos: number
  retain: boolean
  time: number
}
const msgBuffers = new Map<string, RawIncomingMsg[]>()
let flushTimer: number | null = null

interface WindowIdx {
  nonSys: number
  byTopic: Map<string, number>
  subCounts: Map<string, number>
  childCache: Map<string, { topic: string; count: number }[]>
}
const windowIdxMap = new Map<string, WindowIdx>()
function getWinIdx(pid: string): WindowIdx {
  let idx = windowIdxMap.get(pid)
  if (!idx) {
    idx = { nonSys: 0, byTopic: new Map(), subCounts: new Map(), childCache: new Map() }
    windowIdxMap.set(pid, idx)
  }
  return idx
}
function indexAddTopic(s: MqttSessionState, topic: string) {
  const idx = getWinIdx(s.profileId)
  idx.nonSys++
  s.nonSysTotal = idx.nonSys
  idx.byTopic.set(topic, (idx.byTopic.get(topic) || 0) + 1)
  for (const sub of s.subs) {
    const hasCached = idx.subCounts.has(sub.topic) || idx.childCache.has(sub.topic)
    if (!hasCached) continue
    if (topicMatchesFilter(topic, sub.topic)) {
      if (idx.subCounts.has(sub.topic)) idx.subCounts.set(sub.topic, (idx.subCounts.get(sub.topic) || 0) + 1)
      idx.childCache.delete(sub.topic)
    }
  }
}
function indexRemoveItem(s: MqttSessionState, item: MqttTimelineItem) {
  if (item.kind === 'sys') return
  const idx = getWinIdx(s.profileId)
  idx.nonSys = Math.max(0, idx.nonSys - 1)
  s.nonSysTotal = idx.nonSys
  const tc = idx.byTopic.get(item.topic) || 0
  if (tc <= 1) idx.byTopic.delete(item.topic)
  else idx.byTopic.set(item.topic, tc - 1)
  for (const sub of s.subs) {
    const hasCached = idx.subCounts.has(sub.topic) || idx.childCache.has(sub.topic)
    if (!hasCached) continue
    if (topicMatchesFilter(item.topic, sub.topic)) {
      if (idx.subCounts.has(sub.topic)) idx.subCounts.set(sub.topic, Math.max(0, (idx.subCounts.get(sub.topic) || 1) - 1))
      idx.childCache.delete(sub.topic)
    }
  }
}
const pubTimers = new Map<string, number>()
let listenersPromise: Promise<void> | null = null

function normalizeQos(q: number): MqttQos {
  return q === 1 || q === 2 ? q : 0
}

function createSessionState(profileId: string): MqttSessionState {
  return {
    profileId,
    status: 'disconnected',
    connectedAt: null,
    subs: [],
    timeline: [],
    nextSeq: 1,
    filterKey: 'all',
    expandedSubs: {},
    pubTopic: 'home/livingroom/cmd',
    pubFormat: 'json',
    pubQos: 0,
    pubRetain: false,
    pubText: '{\n  "cmd": "ping",\n  "value": 1\n}',
    pubTimerOn: false,
    pubIntervalMs: 2000,
    pubHistory: [],
    displayMode: 'auto',
    streamQuery: '',
    paused: false,
    pausedMaxSeq: 0,
    pausedPendingCount: 0,
    nonSysTotal: 0,
  }
}

export const useMqttSessionsStore = defineStore('mqttSessions', () => {
  const openIds = ref<string[]>([])
  const activeId = ref<string | null>(null)
  const states = reactive<Record<string, MqttSessionState>>({})

  function pushSys(s: MqttSessionState, text: string) {
    pushItem(s, { kind: 'sys', topic: '', qos: 0, retain: false, b64: '', size: 0, text })
  }

  function pushItem(
    s: MqttSessionState,
    partial: {
      kind: 'recv' | 'sent' | 'sys'
      topic: string
      qos: MqttQos
      retain: boolean
      b64: string
      size: number
      time?: number
      text?: string
    },
  ) {
    const seq = s.nextSeq++
    const now = partial.time ?? Date.now()
    const b64 = partial.b64 || ""
    const item: MqttTimelineItem = {
      ...partial,
      b64,
      size: b64 ? base64ByteLength(b64) : (partial.size || 0),
      id: `${s.profileId}-${seq}`,
      seq,
      time: now,
    }
    s.timeline.push(item)
    if (item.kind !== 'sys') indexAddTopic(s, item.topic)
    if (s.timeline.length > MAX_TIMELINE) {
      const removed = s.timeline.splice(0, s.timeline.length - MAX_TIMELINE)
      for (const r of removed) indexRemoveItem(s, r)
    }
    return item
  }


  function clearMsgBuffer(profileId: string) {
    msgBuffers.delete(profileId)
  }

  function flushMsgBuffers() {
    for (const [pid, buf] of msgBuffers.entries()) {
      if (!buf.length) continue
      const s = states[pid]
      if (!s || s.status !== 'connected') {
        buf.length = 0
        continue
      }
      const batch = buf.splice(0, buf.length)
      // 在同一个定时器任务里一次性写入，Vue 只会合并触发一次渲染，避免逐条 postMessage 反复重绘
      for (const m of batch) {
        const b64 = m.payloadBase64 || ''
        pushItem(s, {
          kind: 'recv',
          topic: m.topic,
          qos: normalizeQos(m.qos),
          retain: Boolean(m.retain),
          b64,
          size: base64ByteLength(b64),
          time: m.time,
        })
      }
      if (s.paused) s.pausedPendingCount += batch.length
    }
  }

  function clearPubTimer(profileId: string, state?: MqttSessionState) {
    const t = pubTimers.get(profileId)
    if (t != null) {
      window.clearInterval(t)
      pubTimers.delete(profileId)
    }
    if (state) state.pubTimerOn = false
  }

  function ensureListeners(): Promise<void> {
    if (!listenersPromise) {
      listenersPromise = (async () => {
        await listenMqttState((payload) => {
          const pid = payload.profileId
          if (!pid) return
          const sessions = useSessionsStore()
          if (!states[pid] && !sessions.getMqttProfile(pid)) return
          if (!states[pid]) states[pid] = createSessionState(pid)
          const s = states[pid]!
          if (payload.status === 'connected') {
            const prev = s.status
            s.status = 'connected'
            if (prev !== 'connected') {
              s.connectedAt = Date.now()
              pushSys(s, '已连接 MQTT Broker')
            }
            sessions.setMqttConnected(pid, true)
          } else if (payload.status === 'connecting') {
            clearMsgBuffer(pid)
            if (s.status !== 'disconnected') s.status = 'connecting'
          } else {
            clearMsgBuffer(pid)
            const prev = s.status
            s.status = 'disconnected'
            s.connectedAt = null
            sessions.setMqttConnected(pid, false)
            clearPubTimer(pid, s)
            if (prev !== 'disconnected') {
              if (payload.message) pushSys(s, payload.message)
              else pushSys(s, '已断开连接')
            }
          }
        })
        await listenMqttMessageBatch((batch) => {
          for (const payload of batch) {
            const s = states[payload.profileId]
            if (!s || s.status !== 'connected') continue
            let buf = msgBuffers.get(payload.profileId)
            if (!buf) {
              buf = []
              msgBuffers.set(payload.profileId, buf)
            }
            if (buf.length >= MAX_PENDING_MSGS) break
            buf.push({
              topic: payload.topic,
              payloadBase64: payload.payloadBase64 || '',
              qos: payload.qos,
              retain: Boolean(payload.retain),
              time: payload.time || Date.now(),
            })
          }
        })
        if (flushTimer == null) {
          flushTimer = window.setInterval(flushMsgBuffers, FLUSH_INTERVAL_MS)
        }
      })().catch((e) => {
        listenersPromise = null
        throw e
      })
    }
    return listenersPromise
  }

  function ensureSession(profileId: string) {
    if (!useSessionsStore().getMqttProfile(profileId)) return
    if (!states[profileId]) states[profileId] = createSessionState(profileId)
    void ensureListeners().catch(() => {})
    if (states[profileId]!.status === 'disconnected') void connectSession(profileId)
  }

  function openSession(profileId: string) {
    if (!useSessionsStore().getMqttProfile(profileId)) return
    if (!openIds.value.includes(profileId)) openIds.value.push(profileId)
    activeId.value = profileId
    ensureSession(profileId)
  }

  function closeSession(profileId: string) {
    disconnectSession(profileId, false)
    openIds.value = openIds.value.filter((id) => id !== profileId)
    if (activeId.value === profileId) activeId.value = openIds.value[openIds.value.length - 1] || null
  }

  async function connectSession(profileId: string): Promise<string | null> {
    const sessions = useSessionsStore()
    const profile = sessions.getMqttProfile(profileId)
    if (!profile) return '连接配置不存在'
    if (!states[profileId]) states[profileId] = createSessionState(profileId)
    const s = states[profileId]!
    if (s.status === 'connecting' || s.status === 'connected') {
      if (s.status === 'connected') return null
    }
    clearPubTimer(profileId, s)
    clearMsgBuffer(profileId)
    s.status = 'connecting'
    pushSys(s, `正在连接 ${mqttAddressLabel(profile)} …`)

    try {
      await ensureListeners()
      await mqttConnect({
        profileId: profile.id,
        host: profile.host.trim(),
        port: profile.port || defaultMqttPort(profile.mqtt.protocol),
        username: profile.username || '',
        password: profile.password || '',
        version: profile.mqtt.version,
        protocol: profile.mqtt.protocol,
        wsPath: profile.mqtt.wsPath,
        clientId: profile.mqtt.clientId,
        keepAlive: profile.mqtt.keepAlive,
        cleanSession: profile.mqtt.cleanSession,
      })
      s.status = 'connected'
      if (!s.connectedAt) s.connectedAt = Date.now()
      sessions.setMqttConnected(profileId, true)

      if (!s.subs.length && profile.mqtt.presets.length) {
        for (const topic of profile.mqtt.presets) {
          subscribeTopic(profileId, topic, profile.mqtt.defaultQos)
        }
      } else if (s.subs.length) {
        // 手动重连后重新下发已有订阅（后端事件循环亦会自动恢复）
        for (const sub of s.subs) {
          mqttSubscribe(profileId, sub.topic, sub.qos).catch((e) => pushSys(s, `恢复订阅 ${sub.topic} 失败：${String(e)}`))
        }
      } else {
        pushSys(s, '已连接，可在左侧「添加订阅」订阅主题（支持 # / + 通配符）')
      }
      return null
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).replace(/^Error:\s*/, '')
      const alreadyShown = s.timeline
        .slice(-3)
        .some((it) => it.kind === 'sys' && !!it.text && (it.text.includes(msg) || msg.includes(it.text)))
      if (!alreadyShown) pushSys(s, `连接失败：${msg}`)
      s.status = 'disconnected'
      s.connectedAt = null
      sessions.setMqttConnected(profileId, false)
      mqttDisconnect(profileId).catch(() => {})
      return msg
    }
  }

  async function connectAndOpenSession(profileId: string): Promise<{ ok: boolean; error?: string }> {
    const sessions = useSessionsStore()
    const profile = sessions.getMqttProfile(profileId)
    if (!profile) return { ok: false, error: '连接配置不存在' }
    if (!states[profileId]) states[profileId] = createSessionState(profileId)
    const s = states[profileId]!
    if (s.status === 'connecting') return { ok: false }
    if (s.status === 'connected' || sessions.isMqttConnected(profileId)) {
      openSession(profileId)
      return { ok: true }
    }
    const err = await connectSession(profileId)
    if (!err && states[profileId]?.status === 'connected') {
      openSession(profileId)
      return { ok: true }
    }
    return { ok: false, error: err || '连接失败' }
  }

  function disconnectSession(profileId: string, notifyState = true) {
    clearPubTimer(profileId, states[profileId])
    clearMsgBuffer(profileId)
    const s = states[profileId]
    const wasActive = s ? s.status !== 'disconnected' : false
    if (s) {
      s.status = 'disconnected'
      s.connectedAt = null
      if (wasActive && notifyState) pushSys(s, '已断开连接')
    }
    useSessionsStore().setMqttConnected(profileId, false)
    mqttDisconnect(profileId).catch(() => {})
  }

  function subscribeTopic(profileId: string, rawTopic: string, qos: MqttQos): string {
    const err = validateTopicFilter(rawTopic)
    if (err) return err
    const s = states[profileId]
    if (!s) return '会话不存在'
    if (s.status !== 'connected') return '请先连接 MQTT Broker，再添加订阅主题'
    const topic = rawTopic.trim()
    if (s.subs.some((sub) => sub.topic === topic)) return '该主题已在订阅列表中'

    const entry: MqttSub = { topic, qos }
    s.subs.push(entry)
    s.expandedSubs[topic] = true
    pushSys(s, `已订阅 ${topic} (QoS ${qos})`)
    mqttSubscribe(profileId, topic, qos).catch((e) => {
      s.subs = s.subs.filter((sub) => sub.topic !== topic)
      delete s.expandedSubs[topic]
      pushSys(s, `订阅失败 ${topic}：${String(e)}`)
    })
    return ''
  }

  function unsubscribeTopic(profileId: string, topic: string) {
    const widx = getWinIdx(profileId)
    widx.subCounts.delete(topic)
    widx.childCache.delete(topic)
    const s = states[profileId]
    if (!s) return
    s.subs = s.subs.filter((sub) => sub.topic !== topic)
    delete s.expandedSubs[topic]
    if (s.filterKey === `sub:${topic}`) s.filterKey = 'all'
    pushSys(s, `已取消订阅 ${topic}`)
    mqttUnsubscribe(profileId, topic).catch((e) => pushSys(s, `退订请求异常 ${topic}：${String(e)}`))
  }

  function setPublishTimer(profileId: string, on: boolean, intervalMs?: number) {
    const s = states[profileId]
    if (!s) return
    if (intervalMs != null) {
      s.pubIntervalMs = Math.min(60000, Math.max(100, Math.round(intervalMs)))
    }
    s.pubTimerOn = on
    clearPubTimer(profileId, undefined)
    if (!on) return
    s.pubTimerOn = true
    const tick = () => {
      const cur = states[profileId]
      if (!cur) return
      if (cur.status !== 'connected') {
        clearPubTimer(profileId, cur)
        return
      }
      const err = publishMessage(profileId)
      if (err) clearPubTimer(profileId, cur)
    }
    pubTimers.set(profileId, window.setInterval(tick, s.pubIntervalMs))
  }

  function publishMessage(
    profileId: string,
    override?: { topic: string; text: string; format: MqttPayloadFormat; qos: MqttQos; retain: boolean },
  ): string {
    const s = states[profileId]
    if (!s) return '会话不存在'
    if (s.status !== 'connected') return '当前会话未连接，请先点击「连接」'
    const topic = (override?.topic ?? s.pubTopic).trim()
    const text = override?.text ?? s.pubText
    const format = override?.format ?? s.pubFormat
    const qos = override?.qos ?? s.pubQos
    const retain = override?.retain ?? s.pubRetain
    const tErr = validatePublishTopic(topic)
    if (tErr) return tErr
    const enc = encodePublishPayload(text, format)
    if (!enc.ok) return enc.error

    const b64 = hexToBase64(enc.hex)
    pushItem(s, { kind: 'sent', topic, qos, retain, b64, size: enc.hex.length / 2 })
    s.pubHistory = [
      { topic, text, format, qos, retain, time: Date.now() },
      ...s.pubHistory.filter((h) => !(h.topic === topic && h.text === text && h.format === format)),
    ].slice(0, 30)

    mqttPublish(profileId, topic, b64, qos, retain).catch((e) => {
      pushSys(s, `发布失败 ${topic}：${String(e)}`)
    })
    return ''
  }

  /** 将 AI 生成的负载填入发布表单；不自动发送，主题缺省时保留当前值 */
  function fillPublish(
    profileId: string,
    payload: { topic?: string; text: string; format?: MqttPayloadFormat },
  ): boolean {
    const s = states[profileId]
    if (!s) return false
    if (payload.topic?.trim()) s.pubTopic = payload.topic.trim()
    s.pubText = payload.text
    if (payload.format === 'json' || payload.format === 'hex' || payload.format === 'text') {
      s.pubFormat = payload.format
    }
    return true
  }

  function togglePause(profileId: string) {
    const s = states[profileId]
    if (!s) return
    s.paused = !s.paused
    if (s.paused) s.pausedMaxSeq = s.nextSeq - 1
    else s.pausedMaxSeq = 0
    s.pausedPendingCount = 0
  }

  function clearTimeline(profileId: string) {
    clearMsgBuffer(profileId)
    const s = states[profileId]
    if (s) {
      s.timeline = []
      s.pausedPendingCount = 0
      s.nonSysTotal = 0
    }
    windowIdxMap.delete(profileId)
  }

  function sessionByProfileFilter(s: MqttSessionState): (item: MqttTimelineItem) => boolean {
    if (s.filterKey.startsWith('sub:')) {
      const filter = s.filterKey.slice(4)
      return (item) => item.kind !== 'sys' && topicMatchesFilter(item.topic, filter)
    }
    if (s.filterKey.startsWith('exact:')) {
      const topic = s.filterKey.slice(6)
      return (item) => item.kind !== 'sys' && item.topic === topic
    }
    return (item) => item.kind !== 'sys'
  }

  function messageCountForFilter(s: MqttSessionState, filterKey: string): number {
    const idx = getWinIdx(s.profileId)
    if (filterKey.startsWith('sub:')) {
      const f = filterKey.slice(4)
      const hit = idx.subCounts.get(f)
      if (hit !== undefined) return hit
      const c = s.timeline.filter((i) => i.kind !== 'sys' && topicMatchesFilter(i.topic, f)).length
      idx.subCounts.set(f, c)
      return c
    }
    if (filterKey.startsWith('exact:')) {
      return idx.byTopic.get(filterKey.slice(6)) || 0
    }
    return idx.nonSys
  }

  function childTopicsOf(s: MqttSessionState, subFilter: string): { topic: string; count: number }[] {
    const idx = getWinIdx(s.profileId)
    const cached = idx.childCache.get(subFilter)
    if (cached) return cached
    const list: { topic: string; count: number }[] = []
    for (const [topic, count] of idx.byTopic.entries()) {
      if (topicMatchesFilter(topic, subFilter)) list.push({ topic, count })
    }
    // 按名称自然序排列，名次稳定不跳动
    list.sort((a, b) => a.topic.localeCompare(b.topic, undefined, { numeric: true }))
    if (idx.childCache.size >= 32) idx.childCache.clear()
    idx.childCache.set(subFilter, list)
    return list
  }

  function stopAllForCleanup() {
    for (const id of [...openIds.value]) {
      disconnectSession(id, false)
    }
  }

  return {
    openIds,
    activeId,
    states,
    ensureSession,
    openSession,
    closeSession,
    connectSession,
    connectAndOpenSession,
    disconnectSession,
    subscribeTopic,
    unsubscribeTopic,
    setPublishTimer,
    publishMessage,
    fillPublish,
    togglePause,
    clearTimeline,
    sessionByProfileFilter,
    messageCountForFilter,
    childTopicsOf,
    stopAllForCleanup,
  }
})

// 保留工具导出，供工作台展示使用
export { formatByteSize, hexToText }
