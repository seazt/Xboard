import { defineStore } from 'pinia'
import { markRaw, reactive, ref, watch } from 'vue'
import {
  commAddressLabel,
  commProtocolLabel,
  loadCommProfiles,
  migrateDefaultViewToHex,
  normalizeCommProfile,
  persistCommProfiles,
  validateCommProfile,
  type CommEncoding,
  type CommProfile,
} from '@/utils/commConfig'
import * as commApi from '@/api/comm'
import type { UnlistenFn } from '@tauri-apps/api/event'
import {
  analyzeCommFrame,
  appendModbusCrc,
  buildModbusTcpFrame,
  buildOutgoingFrame,
  bytesToAsciiView,
  bytesToHex,
  crc16Modbus,
  decodeTextBytes,
  encodeTextInput,
  parseHex,
  parseModbusTcpFrame,
  type ModbusFrameDetail,
} from '@/utils/commProtocol'

export interface CommFrameItem {
  id: string
  seq: number
  dir: 'rx' | 'tx' | 'sys'
  bytesHex: string
  byteLength: number
  time: number
  summary: string
  level: 'ok' | 'err' | 'normal' | 'sys'
  peerLabel?: string
  peerKey?: string
  crcOk?: boolean
  txnId?: number
}

export interface CommClientInfo {
  id: string
  ip: string
  port: number
  note: string
  connectedAt: number
  rxBytes: number
  txBytes: number
}

export type CommViewMode = 'hex-ascii' | 'hex' | 'text'
export type CommModeTab = 'frame' | 'raw' | 'terminal'
export type SendMode = 'auto' | 'raw' | 'crc16' | 'mbap'

export interface CommSessionState {
  profileId: string
  epoch: number
  status: 'connected' | 'disconnected'
  connectedAt: number | null
  rttMs: number | null
  rttAvgMs: number | null
  rttCount: number
  rttTimeouts: number
  recording: boolean
  recordCount: number
  replayActive: boolean
  replayPlaying: boolean
  replaySpeed: number
  replayName: string
  replayItems: CommFrameItem[]
  replayCursor: number
  replayTotal: number
  rxBytes: number
  txBytes: number
  seq: number
  nextTxnId: number
  timeline: CommFrameItem[]
  selectedId: string | null
  autoScroll: boolean
  showTimestamp: boolean
  viewMode: CommViewMode
  modeTab: CommModeTab
  encoding: CommEncoding
  filterDir: 'all' | 'rx' | 'tx'
  filterQuery: string
  onlyErrors: boolean
  onlyCurrentTarget: boolean
  showSysEvents: boolean
  sendFormat: 'hex' | 'text'
  sendMode: SendMode
  unitId: number
  sendText: string
  timerOn: boolean
  timerMs: number
  dtr: boolean
  rts: boolean
  autoReconnect: boolean
  clients: CommClientInfo[]
  targetId: string
  toolOpen: boolean
  termText: string
  terminalLines: string[]
  floatOrder: 'ABCD' | 'BADC' | 'CDAB' | 'DCBA'
  scale: number
  offset: number
  floatUnit: string
  /** Tauri 后端会话连接 ID（忽略旧连接迟到事件） */
  backendConnId?: string
}

export interface CommCommandItem {
  id: string
  name: string
  format: 'hex' | 'text'
  text: string
  desc: string
}

export interface ScenarioResult {
  ok: boolean
  message: string
}

export interface CommCaptureRecord {
  id: string
  profileId: string
  profileName: string
  name: string
  createdAt: number
  frames: CommFrameItem[]
}

interface PendingRttItem {
  key: string
  baseFc: number
  sentAt: number
  peerKey?: string
  timer: number
}

const RTT_TIMEOUT_MS = 2000
const rttPending = new Map<string, PendingRttItem[]>()
const rttSum = new Map<string, number>()
const recordBuffers = new Map<string, CommFrameItem[]>()
const replaySources = new Map<string, CommFrameItem[]>()
const replayTimers = new Map<string, number>()
const replayClock = new Map<string, number>()
let seedingFrames = false

const MAX_TIMELINE = 1500
const COMMANDS_KEY = 'xb-comm-commands-v1'
const REMEMBER_NOTES_KEY = 'xb-comm-client-notes'

const bgTimers = new Map<string, number>()
const pubTimers = new Map<string, number>()
const reconnectTimers = new Map<string, number>()
const replyTimeouts = new Set<number>()
let peerNoteMap: Record<string, string> = {}
try {
  peerNoteMap = JSON.parse(localStorage.getItem(REMEMBER_NOTES_KEY) || '{}') || {}
} catch {
  peerNoteMap = {}
}

// ── Tauri 真实后端桥接状态 ─────────────────────────────────
const IS_TAURI = commApi.isTauriRuntime()
const realRunning = new Set<string>()
let backendUnlisteners: UnlistenFn[] = []
let backendInitPromise: Promise<void> | null = null
let persistToSqlite = false
let profileSaveDebounce: number | null = null
let cmdSaveDebounce: number | null = null

function bytesToBase64(bytes: readonly number[]): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i] & 0xff)
  return btoa(bin)
}

function base64ToBytes(b64: string): number[] {
  if (!b64) return []
  const bin = atob(b64)
  const out = new Array<number>(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function defaultCommands(): CommCommandItem[] {
  return [
    { id: 'cmd-rtu-pressure', name: '读流量/压力（0x0000×4）', format: 'hex', text: '01 03 00 00 00 04', desc: 'Modbus 03 读 4 个保持寄存器' },
    { id: 'cmd-temp', name: '读温度寄存器（0x0006×1）', format: 'hex', text: '01 03 00 06 00 01', desc: '读取单寄存器' },
    { id: 'cmd-write-valve', name: '写阀位设定 8000', format: 'hex', text: '01 06 00 10 1F 40', desc: '06 写单寄存器到 0x0010' },
    { id: 'cmd-sync', name: '心跳文本 SYNC', format: 'text', text: 'SYNC', desc: '文本心跳，按行尾配置追加 CRLF' },
  ]
}

function loadCommands(): CommCommandItem[] {
  try {
    const raw = localStorage.getItem(COMMANDS_KEY)
    if (!raw) return defaultCommands()
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr : defaultCommands()
  } catch {
    return defaultCommands()
  }
}

function beBytesOfFloat(v: number): number[] {
  const buf = new ArrayBuffer(4)
  new DataView(buf).setFloat32(0, v, false)
  return Array.from(new Uint8Array(buf))
}

export function createSessionState(profile: CommProfile): CommSessionState {
  const sendFormat: 'hex' | 'text' =
    profile.protocol === 'raw' && (profile.kind === 'tcp-server' || profile.kind === 'udp') ? 'text' : profile.kind === 'serial' && profile.protocol === 'raw' ? 'text' : 'hex'
  const defaultSend =
    profile.protocol === 'modbus-tcp'
      ? '03 00 00 00 04'
      : profile.protocol === 'modbus-rtu'
        ? '01 03 00 00 00 04'
        : sendFormat === 'text'
          ? 'SYNC'
          : 'AA 55 01 00 04'
  return {
    profileId: profile.id,
    epoch: 0,
    status: 'disconnected',
    connectedAt: null,
    rttMs: null,
    rttAvgMs: null,
    rttCount: 0,
    rttTimeouts: 0,
    recording: false,
    recordCount: 0,
    replayActive: false,
    replayPlaying: false,
    replaySpeed: 1,
    replayName: '',
    replayItems: [],
    replayCursor: 0,
    replayTotal: 0,
    rxBytes: 0,
    txBytes: 0,
    seq: 0,
    nextTxnId: 1,
    timeline: [],
    selectedId: null,
    autoScroll: true,
    showTimestamp: true,
    viewMode: profile.defaultView,
    modeTab: 'frame',
    encoding: profile.encoding,
    filterDir: 'all',
    filterQuery: '',
    onlyErrors: false,
    onlyCurrentTarget: false,
    showSysEvents: true,
    sendFormat,
    sendMode: 'auto',
    unitId: profile.unitId,
    sendText: defaultSend,
    timerOn: false,
    timerMs: profile.kind === 'tcp-server' ? 5000 : 1000,
    dtr: profile.dtr,
    rts: profile.rts,
    autoReconnect: profile.autoReconnect,
    clients: [],
    targetId: 'broadcast',
    toolOpen: false,
    termText: '',
    terminalLines: [],
    floatOrder: 'ABCD',
    scale: 1,
    offset: 0,
    floatUnit: 'MPa',
  }
}

export const useCommSessionsStore = defineStore('commSessions', () => {
  const profiles = ref<CommProfile[]>(loadCommProfiles())
  const openIds = ref<string[]>([])
  const activeId = ref<string | null>(null)
  const connectingIds = ref<string[]>([])
  const states = reactive<Record<string, CommSessionState>>({})
  const commands = ref<CommCommandItem[]>(loadCommands())
  const selectedProfileId = ref<string | null>(profiles.value[0]?.id ?? null)
  const pendingOpenId = ref<string | null>(null)
  const reconnectingIds = ref<string[]>([])

  watch(profiles, (list) => {
    persistCommProfiles(list)
    if (!IS_TAURI || !persistToSqlite) return
    if (profileSaveDebounce != null) window.clearTimeout(profileSaveDebounce)
    profileSaveDebounce = window.setTimeout(() => {
      profileSaveDebounce = null
      commApi.commSaveProfiles(list).catch((e) => console.warn('通信配置写入 SQLite 失败', e))
    }, 350)
  }, { deep: true })
  watch(commands, (list) => {
    try { localStorage.setItem(COMMANDS_KEY, JSON.stringify(list)) } catch { /* ignore */ }
    if (!IS_TAURI || !persistToSqlite) return
    if (cmdSaveDebounce != null) window.clearTimeout(cmdSaveDebounce)
    cmdSaveDebounce = window.setTimeout(() => {
      cmdSaveDebounce = null
      commApi.commSaveCommands(list).catch((e) => console.warn('指令库写入 SQLite 失败', e))
    }, 350)
  }, { deep: true })

  /** 云同步前立即把内存里尚未到防抖时间的修改写进 SQLite，避免合并读到旧数据 */
  async function flushPersistence() {
    if (!IS_TAURI || !persistToSqlite) return
    if (profileSaveDebounce != null) {
      window.clearTimeout(profileSaveDebounce)
      profileSaveDebounce = null
    }
    if (cmdSaveDebounce != null) {
      window.clearTimeout(cmdSaveDebounce)
      cmdSaveDebounce = null
    }
    await Promise.all([
      commApi.commSaveProfiles(profiles.value),
      commApi.commSaveCommands(commands.value),
    ])
  }

  /** 云同步合并写库后，从 SQLite 重新拉取配置与指令库覆盖前端状态（空列表也如实覆盖） */
  async function reloadFromSqlite() {
    if (!IS_TAURI) return
    if (profileSaveDebounce != null) {
      window.clearTimeout(profileSaveDebounce)
      profileSaveDebounce = null
    }
    if (cmdSaveDebounce != null) {
      window.clearTimeout(cmdSaveDebounce)
      cmdSaveDebounce = null
    }
    const dbProfiles = await commApi.commLoadProfiles()
    const nextProfiles = migrateDefaultViewToHex(
      dbProfiles
        .filter((x) => x && typeof x.id === 'string')
        .map((x) => normalizeCommProfile(x as Partial<CommProfile> & { id: string })),
    )
    // 合并结果中被删除的连接，其已打开的工作台标签一并关闭清理
    const alive = new Set(nextProfiles.map((p) => p.id))
    for (const id of [...openIds.value]) {
      if (!alive.has(id)) closeSession(id)
    }
    profiles.value = nextProfiles
    if (!nextProfiles.some((p) => p.id === selectedProfileId.value)) {
      selectedProfileId.value = nextProfiles[0]?.id ?? null
    }

    const dbCmds = await commApi.commLoadCommands()
    commands.value = dbCmds
      .filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.text === 'string')
      .map((x) => ({
        id: String(x.id),
        name: String(x.name),
        format: x.format === 'text' ? 'text' : 'hex',
        text: String(x.text),
        desc: typeof x.desc === 'string' ? x.desc : '',
      }))
    persistToSqlite = true
  }

  function getProfile(id: string | null | undefined): CommProfile | undefined {
    return id ? profiles.value.find((p) => p.id === id) : undefined
  }

  function saveProfile(profile: CommProfile) {
    const idx = profiles.value.findIndex((p) => p.id === profile.id)
    if (idx >= 0) profiles.value[idx] = { ...profile }
    else profiles.value.push({ ...profile })
    selectedProfileId.value = profile.id
    // 配置编辑保存只更新落盘，不自动连接；已打开的断开会话下次重连用新参数
  }

  function removeProfile(id: string) {
    closeSession(id)
    profiles.value = profiles.value.filter((p) => p.id !== id)
    if (selectedProfileId.value === id) selectedProfileId.value = profiles.value[0]?.id ?? null
  }

  function requestOpen(id: string) {
    pendingOpenId.value = id
  }

  function clearPendingOpen() {
    pendingOpenId.value = null
  }

  function statusOf(id: string): 'connecting' | 'connected' | 'disconnected' {
    if (connectingIds.value.includes(id) || reconnectingIds.value.includes(id)) return 'connecting'
    return states[id]?.status ?? 'disconnected'
  }

  function statusLabelOf(id: string): string {
    if (reconnectingIds.value.includes(id)) return '重连中'
    const st = statusOf(id)
    const p = getProfile(id)
    if (st === 'connecting') return '连接中'
    if (st === 'disconnected') return '未连接'
    if (p?.kind === 'tcp-server') return '监听中'
    if (p?.kind === 'udp') return '接收中'
    return '已连接'
  }

  function clearPendingRtt(id: string) {
    const list = rttPending.get(id) || []
    for (const p of list) window.clearTimeout(p.timer)
    rttPending.delete(id)
  }

  function resetRttStats(s: CommSessionState) {
    clearPendingRtt(s.profileId)
    rttSum.delete(s.profileId)
    s.rttMs = null
    s.rttAvgMs = null
    s.rttCount = 0
    s.rttTimeouts = 0
  }

  /** Modbus 请求-应答自动配对：RTU 按站号+基础功能码 FIFO，TCP 按事务号+站号；CRC 错帧不参与配对 */
  function trackPairing(
    s: CommSessionState,
    profile: CommProfile,
    dir: 'rx' | 'tx',
    item: CommFrameItem,
    mb?: ModbusFrameDetail,
  ) {
    if (seedingFrames) return
    if (profile.protocol !== 'modbus-rtu' && profile.protocol !== 'modbus-tcp') return
    if (!mb || mb.func === undefined) return
    if (profile.protocol === 'modbus-tcp' && profile.kind !== 'tcp-server' && s.status !== 'connected') return
    if (profile.protocol === 'modbus-rtu' && s.status !== 'connected') return
    if (mb.crcOk === false) return

    const id = s.profileId
    const baseFc = mb.func & 0x7f
    const isTcp = profile.protocol === 'modbus-tcp'
    const key = isTcp ? `${mb.unitId}:${mb.txnId}` : `${mb.unitId}:${baseFc}`

    if (dir === 'tx') {
      if (mb.func & 0x80) return // 本机作为从站发出的应答不是请求
      const timer = window.setTimeout(() => {
        const cur = states[id]
        const list = rttPending.get(id) || []
        const idx = list.findIndex((x) => x.timer === timer)
        if (idx >= 0) list.splice(idx, 1)
        if (cur && cur.status === 'connected') cur.rttTimeouts += 1
      }, RTT_TIMEOUT_MS)
      const entry: PendingRttItem = { key, baseFc, sentAt: item.time, timer, peerKey: profile.kind === 'tcp-server' && item.peerKey !== 'broadcast' ? item.peerKey : undefined }
      const list = rttPending.get(id) || []
      list.push(entry)
      rttPending.set(id, list)
      // 限制单会话最大未决数，防止异常洪峰泄漏计时器
      if (list.length > 200) {
        const old = list.shift()
        if (old) window.clearTimeout(old.timer)
      }
      return
    }

    const list = rttPending.get(id)
    if (!list || !list.length) return
    const idx = list.findIndex((req) => {
      if (req.key !== key || req.baseFc !== baseFc) return false
      if (req.peerKey && item.peerKey && req.peerKey !== item.peerKey) return false
      return item.time >= req.sentAt - 2
    })
    if (idx < 0) return
    const [matched] = list.splice(idx, 1)
    window.clearTimeout(matched.timer)
    const delta = Math.max(0, Math.round(item.time - matched.sentAt))
    s.rttMs = delta
    s.rttCount += 1
    const sum = (rttSum.get(id) || 0) + delta
    rttSum.set(id, sum)
    s.rttAvgMs = Math.round(sum / s.rttCount)
  }

  function pushSys(s: CommSessionState, text: string) {
    return pushItem(s, 'sys', [], text, 'sys')
  }

  function pushItem(
    s: CommSessionState,
    dir: 'rx' | 'tx' | 'sys',
    bytes: readonly number[],
    summary: string,
    level: 'ok' | 'err' | 'normal' | 'sys',
    extra?: Partial<CommFrameItem>,
  ): CommFrameItem {
    const seq = ++s.seq
    const item: CommFrameItem = {
      id: `${s.profileId}-${seq}`,
      seq,
      dir,
      bytesHex: bytesToHex(bytes),
      byteLength: bytes.length,
      time: Date.now(),
      summary,
      level,
      ...extra,
    }
    // 报文对象生成后内容固定（仅 push 后立即写一次 time），用 markRaw 避免深代理开销
    s.timeline.push(markRaw(item))
    if (s.timeline.length > MAX_TIMELINE) s.timeline.splice(0, s.timeline.length - MAX_TIMELINE)
    if (!s.selectedId && dir !== 'sys') s.selectedId = item.id
    if (dir === 'rx') s.rxBytes += item.byteLength
    else if (dir === 'tx') s.txBytes += item.byteLength
    if (s.recording) {
      const buf = recordBuffers.get(s.profileId)
      if (buf && buf.length < 20000) {
        buf.push({ ...item })
        s.recordCount = buf.length
      }
    }
    return item
  }

  function pushData(s: CommSessionState, profile: CommProfile, dir: 'rx' | 'tx', bytes: readonly number[], peer?: { label: string; key: string }, summaryOverride?: string, timeMs?: number) {
    const analysis = analyzeCommFrame(bytes, dir, profile.protocol, s.encoding)
    const item = pushItem(s, dir, bytes, summaryOverride || analysis.summary, analysis.level, {
      peerLabel: peer?.label,
      peerKey: peer?.key,
      crcOk: analysis.modbus?.crcOk,
      txnId: analysis.modbus?.txnId,
      ...(timeMs !== undefined ? { time: timeMs } : {}),
    })
    trackPairing(s, profile, dir, item, analysis.modbus)
    return item
  }

  /** 初始化一段真实计算过 CRC / MBAP 的演示报文流，打开即可查看帧解析效果 */
  function seedInitialFrames(s: CommSessionState, p: CommProfile) {
    seedingFrames = true
    try {
      seedInitialFramesInner(s, p)
    } finally {
      seedingFrames = false
    }
  }

  function seedInitialFramesInner(s: CommSessionState, p: CommProfile) {
    const now = Date.now()
    const addAt = (fn: () => CommFrameItem, offsetMs: number) => {
      const it = fn()
      it.time = now + offsetMs
    }
    if (p.protocol === 'modbus-tcp' && p.kind !== 'tcp-server') {
      const u = s.unitId
      const f1 = buildModbusTcpFrame([0x03, 0x00, 0x00, 0x00, 0x04], u, 1)
      addAt(() => pushData(s, p, 'tx', f1, undefined, `轮询 · 读保持寄存器 0x0000×4 · Unit ${u}`), -280)
      const r1 = buildModbusTcpFrame([0x03, 0x08, ...beBytesOfFloat(12.56), ...beBytesOfFloat(40.0)], u, 1)
      addAt(() => pushData(s, p, 'rx', r1), -250)
      const f2 = buildModbusTcpFrame([0x03, 0x00, 0x06, 0x00, 0x01], u, 2)
      addAt(() => pushData(s, p, 'tx', f2, undefined, `轮询 · 读保持寄存器 0x0006×1`), -180)
      const r2 = buildModbusTcpFrame([0x03, 0x02, 0x01, 0x90], u, 2)
      addAt(() => pushData(s, p, 'rx', r2, undefined, '返回寄存器 0x0006 = 400'), -150)
      const f3 = buildModbusTcpFrame([0x06, 0x00, 0x10, 0x1f, 0x40], u, 3)
      addAt(() => pushData(s, p, 'tx', f3, undefined, '手动下发 · 写寄存器 0x0010 = 8000'), -90)
      const e3 = buildModbusTcpFrame([0x86, 0x02], u, 3)
      addAt(() => pushData(s, p, 'rx', e3), -60)
      s.nextTxnId = 4
      pushSys(s, `已建立 ${commProtocolLabel(p)} 会话（当前为前端模拟通道，未占用真实硬件端口）`)
      // 选中第一条正常响应方便查看解析抽屉
      const firstRx = s.timeline.find((t) => t.dir === 'rx' && t.level === 'ok')
      if (firstRx) s.selectedId = firstRx.id
      return
    }

    if (p.protocol === 'modbus-rtu') {
      const u = s.unitId
      const req1 = appendModbusCrc([u, 0x03, 0x00, 0x00, 0x00, 0x04])
      addAt(() => pushData(s, p, 'tx', req1), -280)
      const rsp1 = appendModbusCrc([u, 0x03, 0x08, ...beBytesOfFloat(12.56), ...beBytesOfFloat(40.0)])
      addAt(() => pushData(s, p, 'rx', rsp1), -252)
      const req2 = appendModbusCrc([u, 0x03, 0x00, 0x06, 0x00, 0x01])
      addAt(() => pushData(s, p, 'tx', req2), -180)
      const rsp2 = appendModbusCrc([u, 0x03, 0x02, 0x01, 0x90])
      addAt(() => pushData(s, p, 'rx', rsp2), -150)
      addAt(() => pushData(s, p, 'rx', [0x01, 0x03, 0x02, 0x12, 0x34, 0x00, 0x00]), -100)
      addAt(() => pushData(s, p, 'tx', [0x52, 0x31, 0x3d, 0x31, 0x30, 0x0d, 0x0a], undefined, '文本指令：R1=10（CRLF）'), -70)
      addAt(() => pushData(s, p, 'rx', encodeTextInput('设备确认：参数已保存 OK', 'UTF-8', 'none'), undefined, 'UTF-8 文本解码（33 字节）'), -40)
      pushSys(s, `已打开 ${p.comPort || ''} ${p.baud} ${p.dataBits}${p.parity === 'odd' ? 'O' : p.parity === 'even' ? 'E' : 'N'}${p.stopBits}（前端模拟串口，未真实占用本机端口）`)
      const firstRx = s.timeline.find((t) => t.dir === 'rx' && t.level === 'ok')
      if (firstRx) s.selectedId = firstRx.id
      return
    }

    // raw 通道
    if (p.kind === 'tcp-server') {
      ensureMockClients(s)
      const c1 = s.clients[0]
      const c2 = s.clients[1]
      const c3 = s.clients[2]
      if (c1) pushData(s, p, 'rx', encodeTextInput('RTU=12.56', 'ASCII', 'none'), { label: c1.ip, key: c1.id })
      if (c2) pushData(s, p, 'rx', encodeTextInput('RTU=15.80', 'ASCII', 'crlf'), { label: c2.ip, key: c2.id })
      if (c3) pushData(s, p, 'rx', encodeTextInput('ACK OK', 'ASCII', 'none'), { label: c3.ip, key: c3.id })
      pushSys(s, `TCP 服务端已在 ${p.localHost}:${p.localPort} 进入模拟监听（3 台模拟客户端在线）`)
      const first = s.timeline.find((t) => t.dir === 'rx')
      if (first) s.selectedId = first.id
      return
    }
    if (p.kind === 'udp') {
      const peer = `${p.remoteHost}:${p.remotePort}`
      pushData(s, p, 'rx', [0xaa, 0x55, 0x02, 0x7e, 0x1c, 0x08], { label: peer, key: peer }, '收到 UDP 数据报 · 自定义帧头 AA55')
      pushSys(s, `UDP 本地端口 :${p.localPort} 模拟监听中，对端 ${peer}（未绑定真实网卡）`)
      const first = s.timeline.find((t) => t.dir === 'rx')
      if (first) s.selectedId = first.id
      return
    }

    pushData(s, p, 'tx', encodeTextInput('AT+STATUS?', 'UTF-8', 'crlf'), undefined, '文本指令：AT+STATUS?（CRLF）')
    pushData(s, p, 'rx', encodeTextInput('+STATUS: ONLINE, P=12.56', 'UTF-8', 'crlf'), undefined, 'AT 应答：设备在线，压力 12.56')
    pushSys(s, `已连接 ${p.remoteHost}:${p.remotePort}（前端模拟 TCP 通道）`)
    const first = s.timeline.find((t) => t.dir === 'rx')
    if (first) s.selectedId = first.id
  }

  function ensureMockClients(s: CommSessionState) {
    if (s.clients.length) return
    const now = Date.now()
    const baseList = [
      { ip: '192.168.1.101', port: 50012, note: '井下 RTU-01' },
      { ip: '192.168.1.102', port: 50015, note: '井下 RTU-02' },
      { ip: '192.168.1.108', port: 50102, note: 'ZLAN 串口服务器' },
    ]
    baseList.forEach((c, i) => {
      const remembered = peerNoteMap[c.ip]
      s.clients.push({
        id: `cli-${i + 1}`,
        ip: c.ip,
        port: c.port,
        note: remembered || c.note,
        connectedAt: now - (i + 2) * 60_000,
        rxBytes: 8000 + i * 2200,
        txBytes: 600 + i * 140,
      })
    })
  }

  async function ensureBackendListeners(): Promise<void> {
    if (!IS_TAURI) return
    if (backendInitPromise) return backendInitPromise
    backendInitPromise = (async () => {
      backendUnlisteners.push(await commApi.onCommFrames((batch) => {
        const s = states[batch.profileId]
        const p = getProfile(batch.profileId)
        if (!s || !p) return
        if (s.backendConnId && batch.connId !== s.backendConnId) return
        for (const item of batch.items) {
          const t = item.time || Date.now()
          if (item.dir === 'sys') {
            const it = pushSys(s, item.summaryOverride || '系统事件')
            it.time = t
            continue
          }
          const bytes = base64ToBytes(item.bytesBase64)
          if (!bytes.length) continue
          const dir = item.dir === 'tx' ? 'tx' : 'rx'
          let peer: { label: string; key: string } | undefined
          if (item.peerLabel) {
            let key = item.peerKey || item.peerLabel
            if (p.kind === 'udp' && item.peerLabel === `${p.remoteHost}:${p.remotePort}`) key = 'udp-target'
            peer = { label: item.peerLabel, key }
          }
          pushData(s, p, dir, bytes, peer, item.summaryOverride || undefined, t)
          if (s.modeTab === 'terminal' && dir === 'rx') {
            const text = decodeTextBytes(bytes, s.encoding).replace(/[\r\n]+/g, ' ').trimEnd()
            if (text) {
              s.terminalLines.push(text)
              if (s.terminalLines.length > 500) s.terminalLines.splice(0, s.terminalLines.length - 500)
            }
          }
        }
      }))
      backendUnlisteners.push(await commApi.onCommState((ev) => {
        const s = states[ev.profileId]
        if (!s) return
        if (s.backendConnId && ev.connId !== s.backendConnId) return
        s.backendConnId = ev.connId
        if (ev.status === 'connected') {
          realRunning.add(ev.profileId)
          s.status = 'connected'
          if (!s.connectedAt) s.connectedAt = Date.now()
          connectingIds.value = connectingIds.value.filter((x) => x !== ev.profileId)
          reconnectingIds.value = reconnectingIds.value.filter((x) => x !== ev.profileId)
          if (ev.message) pushSys(s, ev.message)
        } else if (ev.status === 'reconnecting') {
          realRunning.add(ev.profileId)
          s.status = 'disconnected'
          s.connectedAt = null
          connectingIds.value = connectingIds.value.filter((x) => x !== ev.profileId)
          if (!reconnectingIds.value.includes(ev.profileId)) reconnectingIds.value = [...reconnectingIds.value, ev.profileId]
          const last = s.timeline[s.timeline.length - 1]
          const msg = ev.message || '正在尝试自动重连…'
          if (!last || last.summary !== msg) pushSys(s, msg)
        } else {
          const wasDisconnected = s.status === 'disconnected' && !connectingIds.value.includes(ev.profileId) && !reconnectingIds.value.includes(ev.profileId)
          realRunning.delete(ev.profileId)
          s.status = 'disconnected'
          s.connectedAt = null
          s.clients = []
          s.timerOn = false
          connectingIds.value = connectingIds.value.filter((x) => x !== ev.profileId)
          reconnectingIds.value = reconnectingIds.value.filter((x) => x !== ev.profileId)
          if (wasDisconnected) return
          pushSys(s, ev.message || '连接已断开')
        }
      }))
      backendUnlisteners.push(await commApi.onCommClients((ev) => {
        const s = states[ev.profileId]
        if (!s) return
        if (s.backendConnId && ev.connId !== s.backendConnId) return
        const noteById = new Map(s.clients.map((c) => [c.id, c.note]))
        s.clients = ev.clients.map((c) => ({
          id: c.id,
          ip: c.ip,
          port: c.port,
          note: noteById.get(c.id) || peerNoteMap[c.ip] || c.note || '',
          connectedAt: c.connectedAt,
          rxBytes: c.rxBytes,
          txBytes: c.txBytes,
        }))
        if (s.targetId !== 'broadcast' && !s.clients.some((c) => c.id === s.targetId)) s.targetId = 'broadcast'
      }))

      // 持久化：首次启动把 localStorage 已有配置迁移进 SQLite；之后以 SQLite 为准
      persistToSqlite = true
      try {
        const dbProfiles = await commApi.commLoadProfiles()
        if (Array.isArray(dbProfiles) && dbProfiles.length > 0) {
          profiles.value = migrateDefaultViewToHex(dbProfiles
            .filter((x) => x && typeof x.id === 'string')
            .map((x) => normalizeCommProfile(x as Partial<CommProfile> & { id: string })))
        } else {
          await commApi.commSaveProfiles(profiles.value)
        }
      } catch (e) {
        console.warn('加载通信配置 SQLite 数据失败，使用本地缓存', e)
      }
      try {
        const dbCmds = await commApi.commLoadCommands()
        if (Array.isArray(dbCmds) && dbCmds.length > 0) {
          const valid = dbCmds.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.text === 'string')
          if (valid.length) {
            commands.value = valid.map((x) => ({
              id: String(x.id),
              name: String(x.name),
              format: x.format === 'text' ? 'text' : 'hex',
              text: String(x.text),
              desc: typeof x.desc === 'string' ? x.desc : '',
            }))
          }
        } else {
          await commApi.commSaveCommands(commands.value)
        }
      } catch (e) {
        console.warn('加载指令库 SQLite 数据失败，使用本地缓存', e)
      }
    })()
    return backendInitPromise
  }

  if (IS_TAURI) void ensureBackendListeners()

  /** 双击或点击连接：Tauri 环境走真实后端，纯浏览器预览走原模拟逻辑 */
  async function connectAndOpenSession(id: string): Promise<{ ok: boolean; error?: string }> {
    const p = getProfile(id)
    if (!p) return { ok: false, error: '连接配置不存在或已被删除' }
    if (states[id]?.status === 'connected' && openIds.value.includes(id) && !reconnectingIds.value.includes(id)) {
      activeId.value = id
      selectedProfileId.value = id
      return { ok: true }
    }
    if (connectingIds.value.includes(id)) return { ok: true }

    selectedProfileId.value = id
    const err = validateCommProfile(p)
    if (err) return { ok: false, error: err }

    connectingIds.value = [...connectingIds.value, id]
    reconnectingIds.value = reconnectingIds.value.filter((x) => x !== id)

    if (IS_TAURI) {
      try {
        await ensureBackendListeners()
        await commApi.commDisconnect(id).catch(() => undefined)
        stopSessionTimers(id)
        const prev = states[id]
        const s = createSessionState(p)
        s.epoch = (prev?.epoch || 0) + 1
        const epochOnStart = s.epoch
        s.sendText = prev?.sendText || s.sendText
        s.sendFormat = prev?.sendFormat || s.sendFormat
        s.sendMode = prev?.sendMode || s.sendMode
        s.viewMode = prev?.viewMode || s.viewMode
        s.encoding = prev?.encoding || s.encoding
        s.toolOpen = prev?.toolOpen ?? s.toolOpen
        s.timerMs = prev?.timerMs || s.timerMs
        s.dtr = prev?.dtr ?? s.dtr
        s.rts = prev?.rts ?? s.rts
        states[id] = s
        const resp = await commApi.commConnect({ ...p, dtr: s.dtr, rts: s.rts })
        if (s.epoch !== epochOnStart) {
          await commApi.commDisconnect(id).catch(() => undefined)
          return { ok: false, error: '已取消本次连接' }
        }
        s.backendConnId = resp.connId
        realRunning.add(id)
        if (!reconnectingIds.value.includes(id)) {
          s.status = 'connected'
          s.connectedAt = Date.now()
          const localInfo = resp.localAddress ? `（本地 ${resp.localAddress}）` : ''
          pushSys(s, `已建立真实通信会话：${commAddressLabel(p)}${localInfo}`)
        } else {
          s.status = 'disconnected'
          pushSys(s, `首次连接未成功，已进入自动重连（间隔 ${p.reconnectMs} ms，点击「重连」或断开可停止）`)
        }
        if (!openIds.value.includes(id)) openIds.value = [...openIds.value, id]
        activeId.value = id
        return { ok: true }
      } catch (e) {
        const s = states[id]
        if (s) pushSys(s, `连接失败：${String(e)}`)
        return { ok: false, error: String(e) }
      } finally {
        connectingIds.value = connectingIds.value.filter((x) => x !== id)
      }
    }

    await new Promise((r) => window.setTimeout(r, 360))

    // 前端模拟：明确保留的未插入串口 COM11 允许连入查看效果；仅拦截明显非法配置（例如 host 写成 0.0.0.0 作为客户端）
    if (p.kind === 'tcp-client' && (p.remoteHost === '0.0.0.0' || p.remoteHost === '255.255.255.255')) {
      connectingIds.value = connectingIds.value.filter((x) => x !== id)
      return { ok: false, error: `无法连接到 ${p.remoteHost}:${p.remotePort}：目标地址不可连接（模拟握手失败，未创建右侧标签）` }
    }

    connectingIds.value = connectingIds.value.filter((x) => x !== id)
    stopSessionTimers(id)
    const prev = states[id]
    const s = createSessionState(p)
    s.epoch = (prev?.epoch || 0) + 1
    s.status = 'connected'
    s.connectedAt = Date.now()
    s.selectedId = prev?.selectedId || null
    s.sendText = prev?.sendText || s.sendText
    s.toolOpen = prev?.toolOpen ?? s.toolOpen
    states[id] = s
    seedInitialFrames(s, p)
    if (!openIds.value.includes(id)) openIds.value = [...openIds.value, id]
    activeId.value = id
    startBackgroundSimulation(id)
    return { ok: true }
  }

  function startBackgroundSimulation(id: string) {
    stopBackgroundTimer(id)
    const s = states[id]
    const p = getProfile(id)
    if (!s || !p) return
    const epoch = s.epoch
    // 后台持续收数：即使切走标签也继续接收（进入缓冲区）
    const timer = window.setInterval(() => {
      const cur = states[id]
      if (!cur || cur.status !== 'connected' || cur.epoch !== epoch) {
        stopBackgroundTimer(id)
        return
      }
      pushTelemetry(cur, p)
    }, 6500)
    bgTimers.set(id, timer)
  }

  function pushTelemetry(s: CommSessionState, p: CommProfile) {
    const jitter = (Math.random() - 0.5) * 0.14
    const tJitter = (Math.random() - 0.5) * 0.3
    if (p.protocol === 'modbus-rtu') {
      const u = s.unitId
      const tx = appendModbusCrc([u, 0x03, 0x00, 0x00, 0x00, 0x04])
      pushData(s, p, 'tx', tx, undefined, `后台轮询 · 读保持寄存器（定时采集）`)
      const rx = appendModbusCrc([u, 0x03, 0x08, ...beBytesOfFloat(12.5 + jitter), ...beBytesOfFloat(40 + tJitter)])
      pushData(s, p, 'rx', rx)
      return
    }
    if (p.protocol === 'modbus-tcp' && p.kind !== 'tcp-server') {
      const tid = s.nextTxnId++ & 0xffff
      pushData(s, p, 'tx', buildModbusTcpFrame([0x03, 0x00, 0x00, 0x00, 0x04], s.unitId, tid))
      pushData(s, p, 'rx', buildModbusTcpFrame([0x03, 0x08, ...beBytesOfFloat(12.5 + jitter), ...beBytesOfFloat(40 + tJitter)], s.unitId, tid))
      return
    }
    if (p.kind === 'tcp-server') {
      if (!s.clients.length) return
      const c = s.clients[Math.floor(Math.random() * s.clients.length)]
      const val = (12.3 + Math.random() * 3.4).toFixed(2)
      const bytes = encodeTextInput(`RTU=${val}`, 'ASCII', 'crlf')
      c.rxBytes += bytes.length
      pushData(s, p, 'rx', bytes, { label: c.ip, key: c.id }, `遥测上报 · RTU=${val}`)
      return
    }
    if (p.kind === 'udp') {
      const peer = `${p.remoteHost}:${p.remotePort}`
      pushData(s, p, 'rx', [0xaa, 0x55, 0x02, Math.floor(Math.random() * 255), 0x1c, 0x08], { label: peer, key: peer }, 'UDP 周期数据报')
      return
    }
    pushData(s, p, 'rx', encodeTextInput('+DATA: 12.58, OK', 'ASCII', 'crlf'), undefined, '设备主动上报')
  }

  function stopBackgroundTimer(id: string) {
    const t = bgTimers.get(id)
    if (t != null) {
      window.clearInterval(t)
      bgTimers.delete(id)
    }
  }

  function stopPubTimer(id: string, s = states[id]) {
    const t = pubTimers.get(id)
    if (t != null) {
      window.clearInterval(t)
      pubTimers.delete(id)
    }
    if (s) s.timerOn = false
  }

  function stopSessionTimers(id: string) {
    stopBackgroundTimer(id)
    stopPubTimer(id)
    clearPendingRtt(id)
    const rt = reconnectTimers.get(id)
    if (rt != null) {
      window.clearTimeout(rt)
      reconnectTimers.delete(id)
    }
  }

  function disconnectOnly(id: string, reason = '已手动断开连接') {
    const s = states[id]
    stopSessionTimers(id)
    reconnectingIds.value = reconnectingIds.value.filter((x) => x !== id)
    connectingIds.value = connectingIds.value.filter((x) => x !== id)
    if (IS_TAURI) {
      realRunning.delete(id)
      void commApi.commDisconnect(id).catch(() => undefined)
    }
    if (!s) return
    s.epoch++
    s.status = 'disconnected'
    s.connectedAt = null
    s.clients = []
    s.timerOn = false
    pushSys(s, reason)
  }

  function closeSession(id: string) {
    stopReplayTimer(id)
    recordBuffers.delete(id)
    replaySources.delete(id)
    replayClock.delete(id)
    disconnectOnly(id, '关闭会话，连接已断开')
    openIds.value = openIds.value.filter((x) => x !== id)
    delete states[id]
    if (activeId.value === id) {
      activeId.value = openIds.value[openIds.value.length - 1] ?? null
    }
  }

  function setTimerOn(id: string, on: boolean) {
    const s = states[id]
    if (!s) return
    stopPubTimer(id, s)
    if (IS_TAURI && realRunning.has(id)) {
      if (!on) {
        s.timerOn = false
        void commApi.commSetTimer({ profileId: id, enabled: false, intervalMs: Math.max(50, s.timerMs), dataBase64: '' })
          .catch((e) => pushSys(s, `停止定时发送失败：${String(e)}`))
        return
      }
      if (s.status !== 'connected') return
      s.timerMs = Math.max(50, Number(s.timerMs) || 1000)
      const built = buildOutgoingFrame({
        input: s.sendText,
        format: s.sendFormat,
        sendMode: s.sendMode,
        profile: getProfile(id)!,
        txnId: s.nextTxnId,
        unitId: s.unitId,
      })
      if (built.error || !built.bytes.length) {
        s.timerOn = false
        pushSys(s, `定时发送未开启：${built.error || '内容为空'}`)
        return
      }
      if (getProfile(id)?.protocol === 'modbus-tcp' && s.sendMode !== 'raw') s.nextTxnId = (s.nextTxnId % 65535) + 1
      const targetClientId = getProfile(id)?.kind === 'tcp-server' && s.targetId !== 'broadcast' ? s.targetId : null
      s.timerOn = true
      commApi.commSetTimer({
        profileId: id,
        enabled: true,
        intervalMs: s.timerMs,
        dataBase64: bytesToBase64(built.bytes),
        targetClientId,
      }).catch((e) => {
        s.timerOn = false
        pushSys(s, `开启定时发送失败：${String(e)}`)
      })
      return
    }
    if (!on) return
    if (s.status !== 'connected') return
    s.timerMs = Math.max(50, Number(s.timerMs) || 1000)
    s.timerOn = true
    const epoch = s.epoch
    const timer = window.setInterval(() => {
      const cur = states[id]
      const p = getProfile(id)
      if (!cur || !p || cur.status !== 'connected' || cur.epoch !== epoch) {
        stopPubTimer(id, cur)
        return
      }
      const res = sendCurrentFrame(id, { silentError: true })
      if (res?.error) {
        pushSys(cur, `定时任务已自动停止：${res.error}`)
        stopPubTimer(id, cur)
      }
    }, s.timerMs)
    pubTimers.set(id, timer)
  }

  function currentTargetPeer(s: CommSessionState, p: CommProfile): { label: string; key: string; targetClient?: CommClientInfo; broadcast?: boolean } | undefined {
    if (p.kind === 'tcp-server') {
      if (s.targetId === 'broadcast' || !s.clients.find((c) => c.id === s.targetId)) {
        return { label: `广播×${s.clients.length}`, key: 'broadcast', broadcast: true }
      }
      const c = s.clients.find((x) => x.id === s.targetId)!
      return { label: c.ip, key: c.id, targetClient: c }
    }
    if (p.kind === 'udp') {
      return { label: `${p.remoteHost}:${p.remotePort}`, key: 'udp-target' }
    }
    return undefined
  }

  function previewOutgoing(id: string): { bytes: number[]; text: string; summary?: string; error?: string } {
    const s = states[id]
    const p = getProfile(id)
    if (!s || !p) return { bytes: [], text: '' }
    const nextBytes = buildOutgoingFrame({
      input: s.sendText,
      format: s.sendFormat,
      sendMode: s.sendMode,
      profile: p,
      txnId: s.nextTxnId,
      unitId: s.unitId,
    })
    if (nextBytes.error) return { bytes: [], text: '', error: nextBytes.error }
    return { bytes: nextBytes.bytes, text: bytesToHex(nextBytes.bytes), summary: nextBytes.summary }
  }

  function sendCurrentFrame(id: string, opts?: { silentError?: boolean }): { ok?: boolean; error?: string } {
    const s = states[id]
    const p = getProfile(id)
    if (!s || !p) return { error: '会话不存在' }
    if (s.status !== 'connected') return { error: '当前未连接，请先点击重连' }

    const built = buildOutgoingFrame({
      input: s.sendText,
      format: s.sendFormat,
      sendMode: s.sendMode,
      profile: p,
      txnId: s.nextTxnId,
      unitId: s.unitId,
    })
    if (built.error || !built.bytes.length) {
      if (!opts?.silentError) {
        pushSys(s, `发送被拦截：${built.error || '内容为空'}`)
      }
      return { error: built.error || '内容为空' }
    }

    const bytes = built.bytes
    const peer = currentTargetPeer(s, p)
    if (p.protocol === 'modbus-tcp' && s.sendMode !== 'raw') s.nextTxnId = (s.nextTxnId % 65535) + 1

    if (IS_TAURI) {
      const targetClientId = p.kind === 'tcp-server' && peer?.targetClient ? peer.targetClient.id : null
      commApi.commWrite({
        profileId: id,
        dataBase64: bytesToBase64(bytes),
        targetClientId,
        peerLabel: peer?.label ?? null,
        peerKey: peer?.key ?? null,
      }).catch((err) => {
        const cur = states[id]
        if (cur) pushSys(cur, `发送失败：${String(err)}`)
      })
      return { ok: true }
    }

    if (p.kind === 'tcp-server') {
      const label = peer?.broadcast ? `广播×${s.clients.length}` : peer?.label || '未选择客户端'
      pushData(s, p, 'tx', bytes, { label, key: peer?.key || 'broadcast' }, `发往 ${peer?.broadcast ? `全部 ${s.clients.length} 台` : label} · ${built.summary || ''}`)
      if (peer?.targetClient) {
        peer.targetClient.txBytes += bytes.length
      } else if (peer?.broadcast) {
        s.clients.forEach((c) => (c.txBytes += bytes.length))
      }
      scheduleReply(s, p, bytes, peer?.targetClient?.id)
    } else {
      pushData(s, p, 'tx', bytes, peer ? { label: peer.label, key: peer.key } : undefined)
      scheduleReply(s, p, bytes)
    }
    return { ok: true }
  }

  function scheduleReply(s: CommSessionState, p: CommProfile, sent: readonly number[], preferredClientId?: string) {
    const epoch = s.epoch
    const timeout = window.setTimeout(() => {
      replyTimeouts.delete(timeout)
      const cur = states[s.profileId]
      if (!cur || cur.status !== 'connected' || cur.epoch !== epoch) return
      simulateDeviceReply(cur, p, sent, preferredClientId)
    }, 28 + Math.floor(Math.random() * 35))
    replyTimeouts.add(timeout)
  }

  function simulateDeviceReply(s: CommSessionState, p: CommProfile, sent: readonly number[], preferredClientId?: string) {
    if (p.protocol === 'modbus-tcp') {
      const parsed = parseModbusTcpFrame(sent)
      if (!parsed) return
      const fc = parsed.pdu[0]
      if (fc & 0x80) return
      if (fc === 3 || fc === 4) {
        const data = [...beBytesOfFloat(12.56 + (Math.random() - 0.5) * 0.06), ...beBytesOfFloat(40 + (Math.random() - 0.5) * 0.2)]
        pushData(s, p, 'rx', buildModbusTcpFrame([fc, 8, ...data], parsed.unitId, parsed.txnId))
        return
      }
      if (fc === 6 || fc === 5) {
        pushData(s, p, 'rx', buildModbusTcpFrame(parsed.pdu.slice(0, 5), parsed.unitId, parsed.txnId))
        return
      }
      if (fc === 16) {
        pushData(s, p, 'rx', buildModbusTcpFrame(parsed.pdu.slice(0, 5), parsed.unitId, parsed.txnId))
        return
      }
      pushData(s, p, 'rx', buildModbusTcpFrame([fc | 0x80, 0x01], parsed.unitId, parsed.txnId))
      return
    }

    if (p.protocol === 'modbus-rtu') {
      // 模拟设备严格检查 CRC：CRC 不对直接丢弃不应答
      if (sent.length < 4 || (crc16Modbus(sent.slice(0, -2)) !== (sent[sent.length - 2] | (sent[sent.length - 1] << 8)))) {
        pushSys(s, '模拟设备校验 CRC 失败，丢弃该请求未应答')
        return
      }
      const unit = sent[0]
      const fc = sent[1]
      if (fc === 3 || fc === 4) {
        const data = [...beBytesOfFloat(12.56 + (Math.random() - 0.5) * 0.06), ...beBytesOfFloat(40 + (Math.random() - 0.5) * 0.2)]
        pushData(s, p, 'rx', appendModbusCrc([unit, fc, 8, ...data]))
        return
      }
      if (fc === 6 || fc === 5) {
        pushData(s, p, 'rx', appendModbusCrc(sent.slice(0, sent.length - 2)))
        return
      }
      pushData(s, p, 'rx', appendModbusCrc([unit, fc | 0x80, 0x01]))
      return
    }

    if (p.kind === 'tcp-server') {
      const candidates = preferredClientId ? s.clients.filter((c) => c.id === preferredClientId) : s.clients
      candidates.slice(0, preferredClientId ? 1 : Math.min(2, candidates.length)).forEach((c) => {
        const reply = encodeTextInput(`ACK ${c.note.split(' ')[0] || 'OK'}`, 'ASCII', 'none')
        c.rxBytes += reply.length
        pushData(s, p, 'rx', reply, { label: c.ip, key: c.id }, `模拟客户端 ${c.note} 应答`)
      })
      return
    }
    const text = decodeTextBytes(sent, s.encoding).trim()
    if (text) {
      pushData(s, p, 'rx', encodeTextInput('设备确认：参数已保存 OK', 'UTF-8', 'crlf'), undefined, '模拟设备文本应答')
    } else {
      pushData(s, p, 'rx', [0xaa, 0x55, 0x00, 0x5a], undefined, '模拟设备 ACK 帧')
    }
  }

  async function simulateScenario(id: string, scenario: 'drop' | 'crc-error' | 'mb-error' | 'fragment' | 'client-join'): Promise<ScenarioResult> {
    if (IS_TAURI) {
      const p = getProfile(id)
      if (!p) return { ok: false, message: '连接配置不存在' }
      try {
        await ensureBackendListeners()
        const r = await commApi.commSimulate(id, scenario, p.protocol, states[id]?.unitId ?? p.unitId)
        return r
      } catch (e) {
        return { ok: false, message: String(e) }
      }
    }
    return simulateScenarioMock(id, scenario)
  }

  function simulateScenarioMock(id: string, scenario: 'drop' | 'crc-error' | 'mb-error' | 'fragment' | 'client-join'): ScenarioResult {
    const s = states[id]
    const p = getProfile(id)
    if (!s || !p) return { ok: false, message: '请先打开会话标签' }
    if (scenario === 'drop') {
      disconnectOnly(id, p.kind === 'serial' ? '模拟 USB 串口拔线（对端断开）' : '模拟网络中断 / 对端 RST')
      if (p.kind === 'tcp-client' && s.autoReconnect) {
        const epoch = s.epoch
        pushSys(s, `已开启自动重连，${p.reconnectMs} ms 后尝试重连…`)
        const t = window.setTimeout(() => {
          reconnectTimers.delete(id)
          const cur = states[id]
          if (!cur || cur.epoch !== epoch || cur.status === 'connected') return
          cur.status = 'connected'
          cur.connectedAt = Date.now()
          pushSys(cur, '模拟自动重连成功，恢复后台接收')
          startBackgroundSimulation(id)
        }, Math.min(5000, Math.max(1500, p.reconnectMs)))
        reconnectTimers.set(id, t)
      }
      return { ok: true, message: p.kind === 'tcp-client' && s.autoReconnect ? '已模拟掉线，自动重连已触发' : '已模拟掉线，可点击「重连」恢复' }
    }
    if (s.status !== 'connected') return { ok: false, message: '当前处于断开状态，请先重连' }

    if (scenario === 'crc-error') {
      if (p.protocol === 'modbus-rtu') {
        pushData(s, p, 'rx', [s.unitId, 0x03, 0x02, 0x12, 0x34, 0x00, 0x00])
      } else {
        pushData(s, p, 'rx', [0x01, 0x03, 0x02, 0x12, 0x34, 0x00, 0x00], undefined, 'CRC 错误帧（当前非 RTU 协议，可在协议列查看原始字节）')
      }
      return { ok: true, message: '已注入一帧 CRC 错误数据' }
    }
    if (scenario === 'mb-error') {
      const bytes = p.protocol === 'modbus-tcp'
        ? buildModbusTcpFrame([0x83, 0x03], s.unitId, (s.nextTxnId + 20) & 0xffff)
        : appendModbusCrc([s.unitId, 0x83, 0x03])
      pushData(s, p, 'rx', bytes)
      return { ok: true, message: '已注入 Modbus 异常响应帧' }
    }
    if (scenario === 'fragment') {
      const t1 = s.nextTxnId++ & 0xffff
      const t2 = s.nextTxnId++ & 0xffff
      pushSys(s, '模拟 TCP 一次 read 到达两帧拼接字节，已按 MBAP 长度字段自动切分为 2 帧')
      pushData(s, p.protocol === 'modbus-tcp' ? p : { ...p, protocol: 'modbus-tcp' }, 'rx', buildModbusTcpFrame([0x03, 0x02, 0x00, 0x64], s.unitId, t1))
      pushData(s, p.protocol === 'modbus-tcp' ? p : { ...p, protocol: 'modbus-tcp' }, 'rx', buildModbusTcpFrame([0x03, 0x02, 0x01, 0xf4], s.unitId, t2))
      return { ok: true, message: '已模拟 TCP 粘包并按 MBAP 切帧' }
    }
    if (scenario === 'client-join') {
      if (p.kind !== 'tcp-server') return { ok: false, message: '仅 TCP 服务端支持客户端接入模拟' }
      const maxIp = s.clients.reduce((m, c) => Math.max(m, Number(c.ip.split('.').pop()) || 100), 108)
      const ip = `192.168.1.${Math.min(240, maxIp + 1)}`
      const client: CommClientInfo = {
        id: `cli-${Date.now()}`,
        ip,
        port: 52000 + Math.floor(Math.random() * 900),
        note: peerNoteMap[ip] || '',
        connectedAt: Date.now(),
        rxBytes: 0,
        txBytes: 0,
      }
      s.clients.push(client)
      pushSys(s, `新客户端接入：${client.ip}:${client.port}`)
      return { ok: true, message: `模拟客户端 ${client.ip} 已接入` }
    }
    return { ok: false, message: '未知模拟场景' }
  }

  function fillSendBox(id: string, text: string, format?: 'hex' | 'text', mode?: SendMode) {
    const s = states[id]
    if (!s) return
    s.sendText = text
    if (format) s.sendFormat = format
    if (mode) s.sendMode = mode
  }

  function disconnectClient(id: string, clientId: string) {
    const s = states[id]
    if (!s) return
    const c = s.clients.find((x) => x.id === clientId)
    if (IS_TAURI && realRunning.has(id)) {
      if (clientId.startsWith('mock-cli-')) {
        s.clients = s.clients.filter((x) => x.id !== clientId)
        if (c) pushSys(s, `模拟客户端已断开：${c.ip}:${c.port}`)
      }
      commApi.commDisconnectClient(id, clientId).catch((e) => pushSys(s, `断开客户端失败：${String(e)}`))
      if (s.targetId === clientId) s.targetId = 'broadcast'
      return
    }
    s.clients = s.clients.filter((x) => x.id !== clientId)
    if (s.targetId === clientId) s.targetId = 'broadcast'
    if (c) pushSys(s, `客户端已断开：${c.ip}:${c.port}（其关联的定时单发目标已切回广播）`)
  }

  function updateClientNote(id: string, clientId: string, note: string) {
    const s = states[id]
    const c = s?.clients.find((x) => x.id === clientId)
    if (!c) return
    c.note = note.trim()
    peerNoteMap[c.ip] = c.note
    try { localStorage.setItem(REMEMBER_NOTES_KEY, JSON.stringify(peerNoteMap)) } catch { /* ignore */ }
  }

  function setSerialLines(id: string, field: 'dtr' | 'rts', value?: boolean) {
    const s = states[id]
    const p = getProfile(id)
    if (!s || !p) return
    const next = value ?? !s[field]
    const prevDtr = s.dtr
    const prevRts = s.rts
    s[field] = next
    if (IS_TAURI && realRunning.has(id)) {
      commApi.commSetSerialLines(id, s.dtr, s.rts).catch((e) => {
        s.dtr = prevDtr
        s.rts = prevRts
        pushSys(s, `设置 ${field.toUpperCase()} 失败：${String(e)}`)
      })
    }
  }

  function sendTerminalLine(id: string) {
    const s = states[id]
    const p = getProfile(id)
    if (!s || !p || s.status !== 'connected') return
    const line = s.termText.trimEnd()
    if (!line) return
    const bytes = encodeTextInput(line, s.encoding, p.lineEnding)
    if (IS_TAURI) {
      const peer = currentTargetPeer(s, p)
      const targetClientId = p.kind === 'tcp-server' && peer?.targetClient ? peer.targetClient.id : null
      s.terminalLines.push(`> ${line}`)
      s.termText = ''
      commApi.commWrite({
        profileId: id,
        dataBase64: bytesToBase64(bytes),
        targetClientId,
        peerLabel: peer?.label ?? null,
        peerKey: peer?.key ?? null,
      }).catch((err) => pushSys(s, `终端发送失败：${String(err)}`))
      return
    }
    pushData(s, p, 'tx', bytes, undefined, `终端输入：${line}`.slice(0, 60))
    s.terminalLines.push(`> ${line}`)
    s.termText = ''
    scheduleReply(s, p, bytes)
  }

  function clearTimeline(id: string) {
    const s = states[id]
    if (!s) return
    s.timeline = []
    s.selectedId = null
    resetRttStats(s)
  }

  // ── 报文录制与离线回放 ─────────────────────────────────────
  const captures = ref<CommCaptureRecord[]>([])

  function startRecording(id: string) {
    const s = states[id]
    if (!s) return false
    recordBuffers.set(id, [])
    s.recording = true
    s.recordCount = 0
    return true
  }

  function stopRecording(id: string): CommCaptureRecord | null {
    const s = states[id]
    if (!s || !s.recording) return null
    s.recording = false
    const buf = recordBuffers.get(id) || []
    recordBuffers.delete(id)
    s.recordCount = 0
    if (!buf.length) return null
    const p = getProfile(id)
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const rec: CommCaptureRecord = {
      id: `cap-${Date.now()}`,
      profileId: id,
      profileName: p?.name || id,
      name: `${p?.name || '录制'}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`,
      createdAt: Date.now(),
      frames: buf,
    }
    captures.value = [rec, ...captures.value].slice(0, 20)
    return rec
  }

  function removeCapture(captureId: string) {
    captures.value = captures.value.filter((c) => c.id !== captureId)
  }

  function stopReplayTimer(id: string) {
    const t = replayTimers.get(id)
    if (t !== undefined) {
      window.clearInterval(t)
      replayTimers.delete(id)
    }
  }

  function runReplayLoop(id: string) {
    stopReplayTimer(id)
    const s = states[id]
    const src = replaySources.get(id)
    if (!s || !src || !src.length) return
    const startT = src[0].time
    if (!replayClock.has(id)) replayClock.set(id, 0)
    let lastReal = Date.now()

    const tick = () => {
      const cur = states[id]
      const arr = replaySources.get(id)
      if (!cur || !arr || !cur.replayActive) {
        stopReplayTimer(id)
        return
      }
      const now = Date.now()
      const elapsed = (now - lastReal) * cur.replaySpeed
      lastReal = now
      const clock = (replayClock.get(id) || 0) + elapsed
      replayClock.set(id, clock)

      let cursor = cur.replayCursor
      while (cursor < arr.length && arr[cursor].time - startT <= clock) cursor++
      if (cursor !== cur.replayCursor) {
        cur.replayCursor = cursor
        cur.replayItems = arr.slice(0, cursor)
        if (cur.autoScroll) {
          for (let i = cursor - 1; i >= 0; i--) {
            if (arr[i].dir !== 'sys') {
              cur.selectedId = arr[i].id
              break
            }
          }
        }
      }
      if (cur.replayCursor >= cur.replayTotal) {
        cur.replayPlaying = false
        stopReplayTimer(id)
      }
    }
    tick()
    const timer = window.setInterval(tick, 40)
    replayTimers.set(id, timer)
  }

  function startReplay(id: string, frames: readonly CommFrameItem[], name: string) {
    const s = states[id]
    if (!s || !frames.length) return false
    stopReplayTimer(id)
    const stamp = Date.now()
    const normalized: CommFrameItem[] = frames.map((f, i) => markRaw({
      ...f,
      id: `rp-${stamp}-${i}`,
      seq: i + 1,
    }))
    replaySources.set(id, normalized)
    replayClock.set(id, 0)
    s.replayActive = true
    s.replayPlaying = true
    s.replayName = name || '报文回放'
    s.replayItems = []
    s.replayCursor = 0
    s.replayTotal = normalized.length
    s.modeTab = 'frame'
    runReplayLoop(id)
    return true
  }

  function toggleReplayPlay(id: string) {
    const s = states[id]
    if (!s || !s.replayActive) return
    if (s.replayPlaying) {
      s.replayPlaying = false
      stopReplayTimer(id)
      return
    }
    if (s.replayCursor >= s.replayTotal) {
      replayClock.set(id, 0)
      s.replayCursor = 0
      s.replayItems = []
    }
    s.replayPlaying = true
    runReplayLoop(id)
  }

  function seekReplay(id: string, cursor: number) {
    const s = states[id]
    const arr = replaySources.get(id)
    if (!s || !arr) return
    const c = Math.max(0, Math.min(arr.length, Math.round(cursor)))
    s.replayPlaying = false
    stopReplayTimer(id)
    s.replayCursor = c
    s.replayItems = arr.slice(0, c)
    if (c > 0) {
      const startT = arr[0].time
      const targetTime = Math.max(0, arr[c - 1].time - startT)
      replayClock.set(id, targetTime)
    } else {
      replayClock.set(id, 0)
    }
  }

  function setReplaySpeed(id: string, speed: number) {
    const s = states[id]
    if (!s) return
    s.replaySpeed = speed
  }

  function exitReplay(id: string) {
    const s = states[id]
    stopReplayTimer(id)
    replaySources.delete(id)
    replayClock.delete(id)
    if (!s) return
    s.replayActive = false
    s.replayPlaying = false
    s.replayItems = []
    s.replayCursor = 0
    s.replayTotal = 0
    s.replayName = ''
    s.selectedId = s.timeline[s.timeline.length - 1]?.id || null
  }

  // ── 连接配置与指令库导入 ─────────────────────────────────
  let importSeq = 0
  function nextImportId() {
    importSeq += 1
    return `comm-imp-${Date.now().toString(36)}-${importSeq}`
  }

  function importProfiles(list: CommProfile[], mode: 'merge' | 'overwrite'): { added: number; updated: number } {
    const normalized: CommProfile[] = []
    const seen = new Set<string>()
    for (const raw of list) {
      const baseId = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : nextImportId()
      const id = seen.has(baseId) ? nextImportId() : baseId
      seen.add(id)
      normalized.push(normalizeCommProfile({ ...raw, id }))
    }
    let added = 0
    let updated = 0
    if (mode === 'overwrite') {
      const keep = new Set(normalized.map((p) => p.id))
      for (const old of [...profiles.value]) {
        if (!keep.has(old.id)) {
          if (openIds.value.includes(old.id)) closeSession(old.id)
          else profiles.value = profiles.value.filter((p) => p.id !== old.id)
        }
      }
      added = normalized.filter((n) => !profiles.value.some((o) => o.id === n.id)).length
      updated = normalized.length - added
      profiles.value = normalized
      selectedProfileId.value = normalized[0]?.id ?? null
    } else {
      for (const n of normalized) {
        const exists = profiles.value.some((o) => o.id === n.id)
        saveProfile(n)
        if (exists) updated++
        else added++
      }
      if (normalized[0]) selectedProfileId.value = normalized[0].id
    }
    return { added, updated }
  }

  function importCommands(list: CommCommandItem[]): number {
    let count = 0
    for (const c of list) {
      if (!c || !c.name || !c.text) continue
      const clean = { name: c.name, format: c.format === 'text' ? ('text' as const) : ('hex' as const), text: c.text, desc: c.desc || '' }
      if (commands.value.some((x) => x.id === c.id)) updateCommand(c.id, clean)
      else commands.value.push({ ...clean, id: c.id })
      count++
    }
    return count
  }

  function addCommand(cmd: Omit<CommCommandItem, 'id'>) {
    commands.value.unshift({ ...cmd, id: `cmd-${Date.now()}` })
  }

  function updateCommand(cmdId: string, patch: Omit<CommCommandItem, 'id'>) {
    const idx = commands.value.findIndex((c) => c.id === cmdId)
    if (idx >= 0) commands.value[idx] = { ...commands.value[idx], ...patch }
  }

  function removeCommand(cmdId: string) {
    commands.value = commands.value.filter((c) => c.id !== cmdId)
  }

  function buildAiContextText(profileId: string | null): string {
    const p = getProfile(profileId)
    const s = profileId ? states[profileId] : undefined
    if (!p) return '当前位于「通信调试」工作台（串口与网口 TCP/UDP 统一调试），尚未选择通信连接。'
    const head = `当前通信通道：${p.name}（类型：${p.kind}，协议封装：${commProtocolLabel(p)}，地址：${commAddressLabel(p)}）`
    if (!s) return `${head}\n状态：尚未打开工作台标签（未连接）。可以回答串口参数、Modbus RTU/TCP 帧格式、CRC16、字节序与排查建议。`
    const recent = s.timeline.filter((t) => t.dir !== 'sys').slice(-30)
      .map((t) => `[${new Date(t.time).toLocaleTimeString()}] ${t.dir.toUpperCase()} ${t.peerLabel ? `(${t.peerLabel}) ` : ''}${t.bytesHex || t.summary} | ${t.summary}`)
      .join('\n')
    const sysLogs = s.timeline.filter((t) => t.dir === 'sys').slice(-6).map((t) => t.summary).join('；')
    return [
      head,
      `状态：${s.status === 'connected' ? (p.kind === 'tcp-server' ? '监听中' : '已连接') : '已断开'}${IS_TAURI ? '' : '（当前为前端模拟通道）'}，累计 RX ${s.rxBytes} B / TX ${s.txBytes} B`,
      p.kind === 'serial' ? `串口参数：${p.comPort} · ${p.baud} · ${p.dataBits}${p.parity === 'even' ? 'E' : p.parity === 'odd' ? 'O' : 'N'}${p.stopBits}，当前 DTR=${s.dtr} RTS=${s.rts}` : '',
      p.kind === 'tcp-server' ? `在线客户端数：${s.clients.length}，当前发送目标：${s.targetId === 'broadcast' ? '广播全部' : s.clients.find((c) => c.id === s.targetId)?.ip || s.targetId}` : '',
      sysLogs ? `最近系统事件：${sysLogs}` : '',
      '最近 30 条收发记录（工业设备报文，注意说明字节序、倍率与 CRC/MBAP 差异）：',
      recent || '（暂无收发帧）',
    ].filter(Boolean).join('\n')
  }

  function clearAllTimers() {
    for (const id of Array.from(rttPending.keys())) clearPendingRtt(id)
    for (const id of Array.from(replayTimers.keys())) stopReplayTimer(id)
    for (const id of Array.from(bgTimers.keys())) stopBackgroundTimer(id)
    for (const id of Array.from(pubTimers.keys())) stopPubTimer(id)
    for (const id of Array.from(reconnectTimers.keys())) {
      window.clearTimeout(reconnectTimers.get(id))
      reconnectTimers.delete(id)
    }
    for (const t of Array.from(replyTimeouts)) {
      window.clearTimeout(t)
      replyTimeouts.delete(t)
    }
  }

  return {
    profiles,
    openIds,
    activeId,
    connectingIds,
    states,
    commands,
    selectedProfileId,
    pendingOpenId,
    getProfile,
    flushPersistence,
    reloadFromSqlite,
    saveProfile,
    removeProfile,
    requestOpen,
    clearPendingOpen,
    statusOf,
    statusLabelOf,
    connectAndOpenSession,
    disconnectOnly,
    closeSession,
    setTimerOn,
    previewOutgoing,
    sendCurrentFrame,
    simulateScenario,
    fillSendBox,
    disconnectClient,
    updateClientNote,
    setSerialLines,
    clearTimeline,
    addCommand,
    updateCommand,
    removeCommand,
    captures,
    startRecording,
    stopRecording,
    removeCapture,
    startReplay,
    toggleReplayPlay,
    seekReplay,
    setReplaySpeed,
    exitReplay,
    importProfiles,
    importCommands,
    buildAiContextText,
    sendTerminalLine,
    reconnectingIds,
    clearAllTimers,
    stopPubTimer,
  }
})

/** 供会话组件绑定的辅助导出，避免模板重复拼字节 */
export const commProtocolHelpers = {
  bytesToHex,
  bytesToAsciiView,
  decodeTextBytes,
  parseHex,
}
