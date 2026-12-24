import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'
import { useSessionsStore } from '@/stores/sessions'
import { mqttAddressLabel } from '@/utils/mqttConfig'
import {
  bytesToHex,
  formatByteSize,
  hexToText,
  sampleTopicForFilter,
  textToHex,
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
  hex: string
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
  filterKey: string // 'all' | 'sub:<filter>' | 'exact:<topic>'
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
}

const MAX_TIMELINE = 1200
const mockTickers = new Map<string, number>()
const connectTimers = new Map<string, number>()
const echoTimers = new Map<string, number[]>()
const pubTimers = new Map<string, number>()
const retainedByProfile = new Map<string, Map<string, { hex: string; qos: MqttQos }>>()
const tickCounter = new Map<string, number>()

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
  }
}

function demoPayloadFor(topic: string, tick: number): { hex: string; retain: boolean } {
  const seg = topic.split('/').filter(Boolean).pop() || 'dev'
  if (topic.includes('raw') || topic.includes('hex') || topic.includes('bin')) {
    if (tick % 3 === 0) {
      const bytes = new Uint8Array(8).map((_, i) => (i * 17 + tick * 13) % 256)
      return { hex: bytesToHex(bytes), retain: false }
    }
  }
  if (topic.includes('humidity')) {
    return { hex: textToHex(JSON.stringify({ humidity: Number((45 + Math.random() * 15).toFixed(1)), ts: Date.now() })), retain: false }
  }
  if (topic.includes('status')) {
    const online = tick % 5 !== 0
    return { hex: textToHex(JSON.stringify({ device: seg, online, rssi: -50 - (tick % 12), ts: Date.now() })), retain: false }
  }
  if (topic.includes('light')) {
    return { hex: textToHex(topic.endsWith('state') ? JSON.stringify({ on: tick % 2 === 0, brightness: 60 + (tick % 4) * 10 }) : JSON.stringify({ ok: true })), retain: false }
  }
  if (topic.includes('temp') || topic.includes('livingroom')) {
    return {
      hex: textToHex(
        JSON.stringify({
          device: 'livingroom-sensor',
          temperature: Number((20 + Math.random() * 5).toFixed(2)),
          humidity: Number((50 + Math.random() * 10).toFixed(1)),
          unit: 'C',
          ts: Date.now(),
        }),
      ),
      retain: false,
    }
  }
  if (tick % 4 === 3) {
    return { hex: textToHex(`hello mqtt #${tick}`), retain: false }
  }
  return { hex: textToHex(JSON.stringify({ seq: tick, value: Math.round(Math.random() * 1000), topic })), retain: false }
}

export const useMqttSessionsStore = defineStore('mqttSessions', () => {
  const openIds = ref<string[]>([])
  const activeId = ref<string | null>(null)
  const states = reactive<Record<string, MqttSessionState>>({})

  function pushSys(s: MqttSessionState, text: string) {
    pushItem(s, { kind: 'sys', topic: '', qos: 0, retain: false, hex: '', text })
  }

  function pushItem(
    s: MqttSessionState,
    partial: { kind: 'recv' | 'sent' | 'sys'; topic: string; qos: MqttQos; retain: boolean; hex: string; text?: string },
  ) {
    const item: MqttTimelineItem = {
      ...partial,
      id: `${s.profileId}-${s.nextSeq}-${Date.now()}`,
      seq: s.nextSeq++,
      time: Date.now(),
    }
    s.timeline.push(item)
    if (s.timeline.length > MAX_TIMELINE) {
      s.timeline.splice(0, s.timeline.length - MAX_TIMELINE)
    }
    return item
  }

  function pushRecv(s: MqttSessionState, topic: string, hex: string, qos: MqttQos, retain = false) {
    pushItem(s, { kind: 'recv', topic, qos, retain, hex })
  }

  function clearConnectTimer(profileId: string) {
    const t = connectTimers.get(profileId)
    if (t != null) {
      window.clearTimeout(t)
      connectTimers.delete(profileId)
    }
  }

  function clearMockTicker(profileId: string) {
    const t = mockTickers.get(profileId)
    if (t != null) {
      window.clearInterval(t)
      mockTickers.delete(profileId)
    }
  }

  function clearEchoTimers(profileId: string) {
    const list = echoTimers.get(profileId)
    if (list?.length) {
      list.forEach((id) => window.clearTimeout(id))
    }
    echoTimers.delete(profileId)
  }

  function clearPubTimer(profileId: string, state?: MqttSessionState) {
    const t = pubTimers.get(profileId)
    if (t != null) {
      window.clearInterval(t)
      pubTimers.delete(profileId)
    }
    if (state) state.pubTimerOn = false
  }

  function startMockTicker(profileId: string) {
    clearMockTicker(profileId)
    const id = window.setInterval(() => {
      const s = states[profileId]
      if (!s || s.status !== 'connected') return
      emitRandomDemo(s)
    }, 2600)
    mockTickers.set(profileId, id)
  }

  function emitRandomDemo(s: MqttSessionState) {
    if (!s.subs.length) return
    const tick = (tickCounter.get(s.profileId) || 0) + 1
    tickCounter.set(s.profileId, tick)
    const sub = s.subs[Math.floor(Math.random() * s.subs.length)]!
    const topic = sampleTopicForFilter(sub.topic, tick)
    const payload = demoPayloadFor(topic, tick)
    pushRecv(s, topic, payload.hex, sub.qos, payload.retain)
  }

  function scheduleEcho(profileId: string, fn: () => void, delayMs = 150) {
    const id = window.setTimeout(fn, delayMs)
    const list = echoTimers.get(profileId) || []
    list.push(id)
    echoTimers.set(profileId, list)
  }

  function deliverRetained(s: MqttSessionState, filter: string) {
    const retained = retainedByProfile.get(s.profileId)
    if (!retained || !retained.size) return
    let count = 0
    for (const [topic, entry] of retained.entries()) {
      if (topicMatchesFilter(topic, filter)) {
        pushRecv(s, topic, entry.hex, entry.qos, true)
        count++
      }
    }
    if (count > 0) {
      pushSys(s, `Broker 推送了 ${count} 条保留消息（Retain，本地模拟）`)
    }
  }

  function ensureSession(profileId: string) {
    if (!useSessionsStore().getMqttProfile(profileId)) return
    if (!states[profileId]) states[profileId] = createSessionState(profileId)
    if (states[profileId]!.status === 'disconnected') connectSession(profileId)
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

  function connectSession(profileId: string) {
    const sessions = useSessionsStore()
    const profile = sessions.getMqttProfile(profileId)
    if (!profile) return
    if (!states[profileId]) states[profileId] = createSessionState(profileId)
    const s = states[profileId]!
    clearConnectTimer(profileId)
    clearMockTicker(profileId)
    s.status = 'connecting'
    pushSys(s, `正在连接 ${mqttAddressLabel(profile)}（本地预览模拟）…`)
    connectTimers.set(
      profileId,
      window.setTimeout(() => {
        connectTimers.delete(profileId)
        const cur = states[profileId]
        if (!cur) return
        cur.status = 'connected'
        cur.connectedAt = Date.now()
        sessions.setMqttConnected(profileId, true)
        pushSys(cur, `已连接（模拟会话） · 默认订阅自动恢复中`)

        if (!cur.subs.length) {
          const demoSubs: MqttSub[] = profile.mqtt.presets.length
            ? profile.mqtt.presets.map((topic) => ({ topic, qos: profile.mqtt.defaultQos }))
            : [
                { topic: 'home/livingroom/#', qos: 0 },
                { topic: 'devices/+/status', qos: 1 },
                { topic: 'sensor/raw/data', qos: 0 },
              ]
          for (const sub of demoSubs) {
            if (!validateTopicFilter(sub.topic)) {
              cur.subs.push(sub)
              cur.expandedSubs[sub.topic] = true
              pushSys(cur, `已订阅 ${sub.topic}`)
            }
          }
          if (!profile.mqtt.presets.length) {
            pushSys(cur, '预览模式已添加演示订阅主题，可在左侧退订或自行新增')
          }
        }

        // 预热几条演示消息，让订阅树与消息流立即可见
        const seedTopics = ['home/livingroom/temp', 'home/livingroom/humidity', 'devices/sensor-a/status', 'home/livingroom/light/state']
        seedTopics.forEach((topic, idx) => {
          const matched = cur.subs.find((sub) => topicMatchesFilter(topic, sub.topic))
          if (matched) {
            const payload = demoPayloadFor(topic, idx + 1)
            pushRecv(cur, topic, payload.hex, matched.qos, false)
          }
        })
        startMockTicker(profileId)
      }, 360),
    )
  }

  function disconnectSession(profileId: string, notifyState = true) {
    clearConnectTimer(profileId)
    clearMockTicker(profileId)
    clearEchoTimers(profileId)
    clearPubTimer(profileId, states[profileId])
    useSessionsStore().setMqttConnected(profileId, false)
    const s = states[profileId]
    if (s) {
      const wasActive = s.status !== 'disconnected'
      s.status = 'disconnected'
      s.connectedAt = null
      if (wasActive && notifyState) pushSys(s, '已断开连接')
    }
  }

  function subscribeTopic(profileId: string, rawTopic: string, qos: MqttQos): string {
    const err = validateTopicFilter(rawTopic)
    if (err) return err
    const s = states[profileId]
    if (!s) return '会话不存在'
    const topic = rawTopic.trim()
    if (s.subs.some((sub) => sub.topic === topic)) return '该主题已在订阅列表中'
    s.subs.push({ topic, qos })
    s.expandedSubs[topic] = true
    pushSys(s, `已订阅 ${topic}`)
    deliverRetained(s, topic)
    return ''
  }

  function unsubscribeTopic(profileId: string, topic: string) {
    const s = states[profileId]
    if (!s) return
    s.subs = s.subs.filter((sub) => sub.topic !== topic)
    delete s.expandedSubs[topic]
    if (s.filterKey === `sub:${topic}`) s.filterKey = 'all'
    pushSys(s, `已取消订阅 ${topic}`)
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
      if (err) {
        clearPubTimer(profileId, cur)
      }
    }
    pubTimers.set(profileId, window.setInterval(tick, s.pubIntervalMs))
  }

  function publishMessage(
    profileId: string,
    override?: { topic: string; text: string; format: MqttPayloadFormat; qos: MqttQos; retain: boolean },
  ): string {
    const s = states[profileId]
    if (!s) return '会话不存在'
    if (s.status !== 'connected') return '当前会话未连接，请先点击「重新连接」（本地预览模拟）'
    const topic = (override?.topic ?? s.pubTopic).trim()
    const text = override?.text ?? s.pubText
    const format = override?.format ?? s.pubFormat
    const qos = override?.qos ?? s.pubQos
    const retain = override?.retain ?? s.pubRetain
    const tErr = validatePublishTopic(topic)
    if (tErr) return tErr
    const enc = encodePublishPayload(text, format)
    if (!enc.ok) return enc.error

    pushItem(s, { kind: 'sent', topic, qos, retain, hex: enc.hex })
    s.pubHistory = [
      { topic, text, format, qos, retain, time: Date.now() },
      ...s.pubHistory.filter((h) => !(h.topic === topic && h.text === text && h.format === format)),
    ].slice(0, 30)

    if (retain) {
      const map = retainedByProfile.get(profileId) || new Map<string, { hex: string; qos: MqttQos }>()
      map.set(topic, { hex: enc.hex, qos })
      retainedByProfile.set(profileId, map)
    }

    // 模拟 Broker 回环投递：本地有订阅匹配该发布主题时，按规则再收到一条
    const matching = s.subs.filter((sub) => topicMatchesFilter(topic, sub.topic))
    if (matching.length) {
      const maxSubQos = Math.max(...matching.map((m) => m.qos)) as MqttQos
      scheduleEcho(profileId, () => {
        const cur = states[profileId]
        if (cur && cur.status === 'connected') {
          pushRecv(cur, topic, enc.hex, Math.min(qos, maxSubQos) as MqttQos, false)
        }
      })
    }
    return ''
  }

  function burstDemo(profileId: string, count = 20): string {
    const s = states[profileId]
    if (!s) return '会话不存在'
    if (s.status !== 'connected') return '请先连接会话（预览模拟）'
    if (!s.subs.length) return '请先订阅至少一个主题，再模拟批量推送'
    for (let i = 0; i < count; i++) {
      const sub = s.subs[i % s.subs.length]!
      const topic = sampleTopicForFilter(sub.topic, i + Date.now() % 97)
      const payload = demoPayloadFor(topic, i + 3)
      pushItem(s, { kind: 'recv', topic, qos: sub.qos, retain: false, hex: payload.hex })
    }
    return ''
  }

  function togglePause(profileId: string) {
    const s = states[profileId]
    if (!s) return
    s.paused = !s.paused
    if (s.paused) s.pausedMaxSeq = s.nextSeq - 1
    else s.pausedMaxSeq = 0
  }

  function clearTimeline(profileId: string) {
    const s = states[profileId]
    if (s) s.timeline = []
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
    let pred: (item: MqttTimelineItem) => boolean = () => true
    if (filterKey.startsWith('sub:')) {
      const f = filterKey.slice(4)
      pred = (i) => i.kind !== 'sys' && topicMatchesFilter(i.topic, f)
    } else if (filterKey.startsWith('exact:')) {
      const t = filterKey.slice(6)
      pred = (i) => i.kind !== 'sys' && i.topic === t
    }
    return s.timeline.filter(pred).length
  }

  function childTopicsOf(s: MqttSessionState, subFilter: string): { topic: string; count: number }[] {
    const map = new Map<string, number>()
    for (const item of s.timeline) {
      if (item.kind === 'sys') continue
      if (topicMatchesFilter(item.topic, subFilter)) {
        map.set(item.topic, (map.get(item.topic) || 0) + 1)
      }
    }
    return [...map.entries()]
      .map(([topic, count]) => ({ topic, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 60)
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
    disconnectSession,
    subscribeTopic,
    unsubscribeTopic,
    setPublishTimer,
    publishMessage,
    burstDemo,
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
