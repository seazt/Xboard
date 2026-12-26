<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, toRaw, watch } from 'vue'
import {
  NButton,
  NCheckbox,
  NDropdown,
  NEmpty,
  NIcon,
  NInput,
  NInputNumber,
  NModal,
  NPopover,
  NPopconfirm,
  NSelect,
  NSlider,
  NSwitch,
  NTag,
  NTooltip,
  useMessage,
  type DropdownOption,
} from 'naive-ui'
import { CopyOutline, SparklesOutline } from '@vicons/ionicons5'
import RegValueView, { hexAddr4, type RegCellItem } from './RegValueView.vue'
import { useCommSessionsStore, type CommCaptureRecord, type CommFrameItem } from '@/stores/commSessions'
import {
  buildCommCaptureJsonl,
  buildFramesCsv,
  buildFramesHexText,
  buildFramesJsonl,
  downloadTextFile,
  parseCommCaptureText,
  timeFileStamp,
} from '@/utils/commExport'
import { useAiDrawerStore } from '@/stores/aiDrawer'
import {
  commAddressLabel,
  commProtocolLabel,
  type CommProfile,
} from '@/utils/commConfig'
import {
  analyzeCommFrame,
  appendModbusCrc,
  bytesToHex,
  decodeTextBytes,
  float32InOrder,
  formatFloat,
  intInOrder,
  parseHex,
  type FloatEndian,
} from '@/utils/commProtocol'

const props = defineProps<{
  profileId: string
}>()

const emit = defineEmits<{
  edit: [profile: CommProfile]
  reconnect: [profileId: string]
  disconnect: [profileId: string]
}>()

const comm = useCommSessionsStore()
const message = useMessage()
const aiDrawer = useAiDrawerStore()

const profile = computed(() => comm.getProfile(props.profileId))
const session = computed(() => comm.states[props.profileId])

const isTcpServer = computed(() => profile.value?.kind === 'tcp-server')
const isSerial = computed(() => profile.value?.kind === 'serial')
const isConnected = computed(() => session.value?.status === 'connected')
const isConnecting = computed(() => comm.statusOf(props.profileId) === 'connecting')

const statusLine = computed(() => {
  const p = profile.value
  if (!p) return ''
  return commAddressLabel(p).replace(/^监听\s*/, '')
})

const filteredTimeline = computed(() => {
  const s = session.value
  if (!s) return []
  const base = s.replayActive ? s.replayItems : s.timeline
  const q = s.filterQuery.trim().toLowerCase()
  const onlyErr = s.onlyErrors
  const dirF = s.filterDir
  const showSys = s.showSysEvents
  const tcpOnly = isTcpServer.value && s.onlyCurrentTarget && s.targetId !== 'broadcast'
  const targetId = s.targetId
  // 默认无筛选时直接返回原数组引用：避免每来一帧就复制 1500 元素新数组并触发下游无意义重算
  if (!q && !onlyErr && dirF === 'all' && showSys && !tcpOnly) return base
  // 显式读取 length 订阅数组长度变化，内部扫描走 toRaw 避免逐下标深订阅
  void base.length
  const src = toRaw(base)
  const out: CommFrameItem[] = []
  for (let i = 0; i < src.length; i++) {
    const it = src[i]
    if (!showSys && it.dir === 'sys') continue
    if (onlyErr && it.level !== 'err') continue
    if (dirF !== 'all' && it.dir !== dirF && it.dir !== 'sys') continue
    if (q && !getRowCache(it).hay.includes(q)) continue
    if (tcpOnly && it.peerKey && it.peerKey !== targetId) continue
    out.push(it)
  }
  return out
})

const selectedItem = computed(() => {
  const s = session.value
  if (!s) return null
  const base = s.replayActive ? s.replayItems : s.timeline
  void base.length
  const id = s.selectedId
  if (id) {
    const found = (toRaw(base) as CommFrameItem[]).find((t) => t.id === id)
    if (found) return found
  }
  const list = filteredTimeline.value
  return list[list.length - 1] || null
})

const preview = computed(() => comm.previewOutgoing(props.profileId))
const previewByteText = computed(() => preview.value.text || '')

const crcSwitchOn = computed(() => session.value?.sendMode !== 'raw')
const wrapSwitchLabel = computed(() => (profile.value?.protocol === 'modbus-tcp' ? '自动封装 MBAP' : '自动补 CRC16'))
const wrapSwitchTip = computed(() =>
  profile.value?.protocol === 'modbus-tcp'
    ? '开启后自动加 MBAP 头与站号：输入纯 PDU（如 03 00 00 00 04）或直接粘贴 RTU 指令（如 01 03 00 00 00 04）均可自动识别。关闭则原样透传字节'
    : '开启后自动补 Modbus CRC16（已带正确 CRC 的完整帧不重复追加）。关闭则原样透传字节',
)
const sendPlaceholder = computed(() => {
  if (session.value?.sendFormat !== 'hex') return '输入要发送的文本内容…'
  return profile.value?.protocol === 'modbus-tcp'
    ? '输入 PDU，如：03 00 00 00 04（粘贴 01 03… RTU 指令会自动去站号）'
    : '输入 HEX 字节，如：01 03 00 00 00 04'
})
function onCrcSwitch(on: boolean) {
  if (!session.value) return
  session.value.sendMode = on ? 'auto' : 'raw'
}

const viewOptions = [
  { label: 'HEX+ASCII', key: 'hex-ascii' },
  { label: 'HEX', key: 'hex' },
  { label: '文本', key: 'text' },
]
const modeTabOptions = [
  { label: '报文', key: 'frame' },
  { label: '日志', key: 'raw' },
  { label: '终端', key: 'terminal' },
]
const dirOptions = [
  { label: '全部方向', value: 'all' },
  { label: '仅 RX', value: 'rx' },
  { label: '仅 TX', value: 'tx' },
]

const cmdOptions = computed<DropdownOption[]>(() =>
  comm.commands.map((c) => ({ label: c.name, key: c.id })),
)
const detailTab = ref<'frame' | 'convert' | 'cmds'>('frame')

// 底部面板高度可调 + 一键收起（与 MQTT 侧栏拖拽同思路，记忆高度）
const MIN_DOCK_H = 168
const dockHeight = ref(Number(localStorage.getItem('xb-comm-dock-height')) || 300)
const dockCollapsed = ref(false)
const dockResizing = ref(false)
let dockMove: ((ev: MouseEvent) => void) | null = null
let dockUp: (() => void) | null = null

function stopDockResize() {
  if (dockMove) window.removeEventListener('mousemove', dockMove)
  if (dockUp) window.removeEventListener('mouseup', dockUp)
  dockMove = null
  dockUp = null
  dockResizing.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

function startDockResize(ev: MouseEvent) {
  ev.preventDefault()
  const startY = ev.clientY
  const startH = dockHeight.value
  dockResizing.value = true
  document.body.style.cursor = 'row-resize'
  document.body.style.userSelect = 'none'
  dockMove = (e: MouseEvent) => {
    const maxH = Math.max(MIN_DOCK_H, Math.round(window.innerHeight * 0.62))
    dockHeight.value = Math.max(MIN_DOCK_H, Math.min(maxH, startH + (startY - e.clientY)))
  }
  dockUp = () => {
    localStorage.setItem('xb-comm-dock-height', String(dockHeight.value))
    stopDockResize()
  }
  window.addEventListener('mousemove', dockMove)
  window.addEventListener('mouseup', dockUp)
}

function toggleDock() {
  dockCollapsed.value = !dockCollapsed.value
}

// 底部左右面板宽度占比拖拽（双击分割线恢复默认 38:62）
const bottomDockRef = ref<HTMLElement | null>(null)
const sendPct = ref(Number(localStorage.getItem('xb-comm-send-pct')) || 38)
const vSplitting = ref(false)
let vMove: ((ev: MouseEvent) => void) | null = null
let vUp: (() => void) | null = null

function stopVSplit() {
  if (vMove) window.removeEventListener('mousemove', vMove)
  if (vUp) window.removeEventListener('mouseup', vUp)
  vMove = null
  vUp = null
  vSplitting.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

function startVSplit(ev: MouseEvent) {
  ev.preventDefault()
  const dock = bottomDockRef.value
  if (!dock) return
  const startX = ev.clientX
  const startPct = sendPct.value
  const dockW = dock.getBoundingClientRect().width || 1
  vSplitting.value = true
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  vMove = (e: MouseEvent) => {
    const minPct = Math.max(20, (300 / dockW) * 100)
    const maxPct = Math.min(65, 100 - (400 / dockW) * 100)
    const next = startPct + ((e.clientX - startX) / dockW) * 100
    sendPct.value = Math.round(Math.max(minPct, Math.min(maxPct, next)) * 10) / 10
  }
  vUp = () => {
    localStorage.setItem('xb-comm-send-pct', String(sendPct.value))
    stopVSplit()
  }
  window.addEventListener('mousemove', vMove)
  window.addEventListener('mouseup', vUp)
}

function resetVSplit() {
  sendPct.value = 38
  localStorage.setItem('xb-comm-send-pct', '38')
}

onBeforeUnmount(() => {
  stopDockResize()
  stopVSplit()
})

const cmdDropdownOptions = computed<DropdownOption[]>(() => [
  ...cmdOptions.value,
  { type: 'divider', key: '__div' },
  { label: '管理指令库…', key: '__manage__' },
])

function onPickCmd(key: string) {
  if (key === '__manage__') {
    detailTab.value = 'cmds'
    return
  }
  const c = comm.commands.find((x) => x.id === key)
  if (!c || !session.value) return
  comm.fillSendBox(props.profileId, c.text, c.format, c.format === 'hex' ? 'auto' : 'raw')
  message.success(`已把「${c.name}」填入发送框`)
}

const simulateOptions: DropdownOption[] = [
  { label: '模拟断连重连', key: 'drop' },
  { label: '模拟 CRC 错误帧', key: 'crc-error' },
  { label: '模拟 Modbus 异常帧', key: 'mb-error' },
  { label: '模拟半包/粘包（演示）', key: 'fragment' },
  { label: '模拟虚拟客户端接入', key: 'client-join' },
]
async function onSimulate(key: string) {
  const r = await comm.simulateScenario(props.profileId, key as 'drop' | 'crc-error' | 'mb-error' | 'fragment' | 'client-join')
  if (r?.message) message.info(r.message)
  else message.success('已注入模拟场景')
}

// ── 报文导出 ──
const exportOptions: DropdownOption[] = [
  { label: '导出当前显示为 CSV', key: 'csv' },
  { label: '导出当前显示为 JSONL', key: 'jsonl' },
  { label: '导出当前显示为 HEX 文本', key: 'hex' },
]
function onExport(key: string) {
  const list = filteredTimeline.value
  if (!list.length) {
    message.info('当前筛选下没有可导出的报文')
    return
  }
  const base = `comm-${timeFileStamp()}`
  let ok = false
  if (key === 'csv') ok = downloadTextFile(`${base}.csv`, buildFramesCsv(list), 'text/csv;charset=utf-8')
  else if (key === 'jsonl') ok = downloadTextFile(`${base}.jsonl`, buildFramesJsonl(list), 'application/x-ndjson;charset=utf-8')
  else ok = downloadTextFile(`${base}.txt`, buildFramesHexText(list), 'text/plain;charset=utf-8')
  if (ok) message.success(`已导出 ${list.length} 条记录`)
  else message.error('导出失败')
}

// ── 录制与回放 ──
const showReplayModal = ref(false)
const replayFileInput = ref<HTMLInputElement | null>(null)

const recordMenuOptions = computed<DropdownOption[]>(() => {
  const s = session.value
  const opts: DropdownOption[] = s?.recording
    ? [{ label: `停止并保存录制（已录 ${s.recordCount} 帧）`, key: 'stop' }]
    : [{ label: '开始录制报文流', key: 'start' }]
  opts.push({ type: 'divider', key: '__div_rec' })
  opts.push({ label: `回放最近录制${comm.captures.length ? `（${comm.captures.length} 条）` : ''}…`, key: 'replay-list' })
  opts.push({ label: '导入录制文件并回放…', key: 'import-replay' })
  return opts
})

function onRecordMenu(key: string) {
  const id = props.profileId
  if (key === 'start') {
    comm.startRecording(id)
    message.success('已开始录制报文流，点「录制 ▾ → 停止并保存」结束')
  } else if (key === 'stop') {
    const rec = comm.stopRecording(id)
    if (!rec) {
      message.info('录制已结束，期间没有捕获到报文')
      return
    }
    downloadCapture(rec)
    message.success(`录制完成（${rec.frames.length} 帧）：已下载 JSONL 并加入回放列表`)
  } else if (key === 'replay-list') {
    showReplayModal.value = true
  } else if (key === 'import-replay') {
    triggerReplayFilePick()
  }
}

function downloadCapture(rec: CommCaptureRecord) {
  const text = buildCommCaptureJsonl(rec.frames, { name: rec.name, profileName: rec.profileName, createdAt: rec.createdAt })
  downloadTextFile(`capture-${rec.name}-${timeFileStamp(new Date(rec.createdAt))}.jsonl`, text, 'application/x-ndjson;charset=utf-8')
}

function startCaptureReplay(rec: CommCaptureRecord) {
  showReplayModal.value = false
  if (comm.startReplay(props.profileId, rec.frames, rec.name)) {
    message.success(`正在回放「${rec.name}」（共 ${rec.frames.length} 帧）`)
  }
}

function triggerReplayFilePick() {
  replayFileInput.value?.click()
}

async function onReplayFileChange(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const text = await file.text()
    const parsed = parseCommCaptureText(text, {
      protocol: profile.value?.protocol,
      encoding: session.value?.encoding,
      fallbackName: file.name.replace(/\.(jsonl|json|txt)$/i, ''),
    })
    if (comm.startReplay(props.profileId, parsed.frames, parsed.name)) {
      showReplayModal.value = false
      message.success(`已导入并回放「${parsed.name}」（${parsed.frames.length} 帧）`)
    }
  } catch (err) {
    message.error(err instanceof Error ? err.message : '回放文件解析失败')
  }
}

function cycleReplaySpeed() {
  const s = session.value
  if (!s) return
  const speeds = [1, 2, 5, 10]
  const next = speeds[(speeds.indexOf(s.replaySpeed) + 1) % speeds.length] || 1
  comm.setReplaySpeed(props.profileId, next)
}

function doSend() {
  const r = comm.sendCurrentFrame(props.profileId)
  if (r.error) message.warning(r.error)
}

function selectRow(it: CommFrameItem) {
  if (!session.value) return
  session.value.selectedId = it.id
}
function focusFrameDetail(it?: CommFrameItem) {
  if (it && session.value) session.value.selectedId = it.id
  detailTab.value = 'frame'
}

async function copyHex(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    message.success('已复制 HEX')
  } catch {
    message.error('复制失败')
  }
}

function openAi() {
  const it = selectedItem.value
  const p = profile.value
  if (it && it.dir !== 'sys' && p) {
    aiDrawer.requestPrompt('comm', `请分析这条${commProtocolLabel(p)}报文：方向 ${it.dir.toUpperCase()}，HEX：${it.bytesHex}，当前摘要：${it.summary}`)
  } else {
    aiDrawer.show()
  }
}

// 底部报文字节 dump（非寄存器应答帧兜底展示，16 字节一行，比彩色标签块信息密度高）
const hexDumpText = computed(() => {
  const it = selectedItem.value
  if (!it || it.dir === 'sys') return ''
  const bytes = parseHex(it.bytesHex).bytes
  const lines: string[] = []
  const max = Math.min(bytes.length, 1024)
  for (let i = 0; i < max; i += 16) {
    const off = i.toString(16).toUpperCase().padStart(4, '0')
    const seg = Array.from(bytes.slice(i, i + 16))
      .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
      .join(' ')
    lines.push(`${off}  ${seg}`)
  }
  if (bytes.length > max) lines.push(`… 共 ${bytes.length} B，仅预览前 1024 B`)
  return lines.join('\n')
})

const selectedAnalysis = computed(() => analyzeItem(selectedItem.value))

const decodeRows = computed(() => {
  const it = selectedItem.value
  if (!it || it.dir === 'sys') return []
  const bytes = parseHex(it.bytesHex).bytes
  const p = profile.value
  const an = p ? analyzeCommFrame(bytes, it.dir === 'tx' ? 'tx' : 'rx', p.protocol, session.value?.encoding) : null
  const md = an?.modbus?.data || []
  const rows: { label: string; value: string; mono?: boolean }[] = []
  if (an?.modbus) {
    if (an.modbus.regStart !== undefined) rows.push({ label: '起始地址', value: '0x' + an.modbus.regStart.toString(16).toUpperCase().padStart(4, '0'), mono: true })
    if (an.modbus.regCount !== undefined) rows.push({ label: '寄存器数', value: String(an.modbus.regCount) })
    if (an.modbus.regValue !== undefined) rows.push({ label: '写入值', value: String(an.modbus.regValue) })
  }
  if (an?.modbus?.byteCount !== undefined && md.length >= 2) {
    const regs: number[] = []
    for (let i = 0; i + 1 < md.length; i += 2) regs.push((md[i] << 8) | md[i + 1])
    const listText = regs.map((v, i) => `[${i}]=${v}`).join('  ')
    rows.push({ label: `寄存器值（共 ${regs.length} 个）`, value: listText.length > 96 ? listText.slice(0, 96) + '…' : listText, mono: true })
  }
  if (md.length >= 4) {
    const f = float32InOrder(md, 'ABCD')
    rows.push({ label: '前4字节 float32 (ABCD)', value: formatFloat(f, 4), mono: true })
  }
  if (md.length >= 2) {
    rows.push({ label: 'uint16 大端', value: String(intInOrder(md, 'uint16', false)), mono: true })
    rows.push({ label: 'int16 大端', value: String(intInOrder(md, 'int16', false)), mono: true })
  }
  if (!rows.length) {
    const txt = decodeTextBytes(bytes, session.value?.encoding || 'UTF-8').replace(/\r/g, '\\r').replace(/\n/g, '\\n').trim()
    if (txt) rows.push({ label: '文本解码', value: txt.length > 72 ? txt.slice(0, 72) + '…' : txt, mono: true })
    else rows.push({ label: '原始字节', value: `${bytes.length} B · 无双倍校验/寄存器结构`, mono: true })
  }
  return rows
})

// ── 帧解析缓存（避免起始地址配对/上一帧对比反复解码同一条报文） ──
const analysisCache = new WeakMap<CommFrameItem, ReturnType<typeof analyzeCommFrame>>()
function analyzeItem(it: CommFrameItem | null | undefined) {
  const p = profile.value
  if (!it || it.dir === 'sys' || !p) return null
  const cached = analysisCache.get(it)
  if (cached) return cached
  const a = analyzeCommFrame(parseHex(it.bytesHex).bytes, it.dir === 'tx' ? 'tx' : 'rx', p.protocol, session.value?.encoding)
  analysisCache.set(it, a)
  return a
}

function currentListItems(): CommFrameItem[] {
  const s = session.value
  if (!s) return []
  // 原始数组做向后扫描：避免配对/上帧对比订阅整个 timeline，导致每收一帧都重算寄存器网格
  return toRaw(s.replayActive ? s.replayItems : s.timeline)
}

/** 从某条 RX 读寄存器应答向前找对应请求帧，取真实起始寄存器地址（MBAP 按 txnId，RTU 按站号+功能码） */
function findPairedRequest(rxItem: CommFrameItem): { start: number; count?: number } | null {
  const p = profile.value
  if (!p || (p.protocol !== 'modbus-tcp' && p.protocol !== 'modbus-rtu')) return null
  const rxMb = analyzeItem(rxItem)?.modbus
  if (!rxMb) return null
  const items = currentListItems()
  let idx = -1
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].id === rxItem.id) { idx = i; break }
  }
  if (idx < 0) idx = items.length
  const baseFc = rxMb.func & 0x7f
  let fallback: { start: number; count?: number } | null = null
  let scanned = 0
  for (let i = idx - 1; i >= 0 && scanned < 600; i--, scanned++) {
    const t = items[i]
    if (t.dir !== 'tx') continue
    const mb = analyzeItem(t)?.modbus
    if (!mb || (mb.func & 0x7f) !== baseFc || mb.unitId !== rxMb.unitId) continue
    const res = mb.regStart !== undefined ? { start: mb.regStart, count: mb.regCount } : null
    if (profile.value?.protocol === 'modbus-tcp') {
      if (mb.txnId !== undefined && mb.txnId === rxMb.txnId) return res
      if (!fallback) fallback = res
    } else {
      return res
    }
  }
  return fallback
}

/** 找上一条同站号、同功能码、有效 CRC 的读寄存器应答（用于变化对比） */
function findPrevRxRegisters(rxItem: CommFrameItem, unitId: number, func: number) {
  const items = currentListItems()
  let idx = items.length
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].id === rxItem.id) { idx = i; break }
  }
  for (let i = idx - 1; i >= 0; i--) {
    const t = items[i]
    if (t.dir !== 'rx') continue
    const mb = analyzeItem(t)?.modbus
    if (!mb || mb.func !== func || mb.unitId !== unitId || mb.crcOk === false) continue
    if (mb.byteCount === undefined || mb.data.length < 2) continue
    const words: number[] = []
    for (let k = 0; k + 1 < mb.data.length; k += 2) words.push((mb.data[k] << 8) | mb.data[k + 1])
    const start = findPairedRequest(t)?.start ?? 0
    return { words, start }
  }
  return null
}

/** 统一数字输入规则：0x 开头按十六进制解析，不写 0x 一律按十进制解析 */
function parseDecOrHex(text: string): number | null {
  const s = (text || '').trim().replace(/\s+/g, '')
  if (!s) return null
  if (/^0x/i.test(s)) {
    const h = s.slice(2)
    return /^[0-9a-f]+$/i.test(h) ? parseInt(h, 16) : null
  }
  return /^\d+$/.test(s) ? Number(s) : null
}

type RegFormatKey = 'uint16' | 'int16' | 'hex' | 'f32-ABCD' | 'f32-CDAB' | 'f32-BADC' | 'f32-DCBA'

const regView = ref<'grid' | 'list'>('grid')
const regFormat = ref<RegFormatKey>('uint16')
const regFormatOptions = [
  { label: 'uint16', value: 'uint16' },
  { label: 'int16', value: 'int16' },
  { label: 'float32 ABCD', value: 'f32-ABCD' },
  { label: 'float32 CDAB', value: 'f32-CDAB' },
  { label: 'float32 BADC', value: 'f32-BADC' },
  { label: 'float32 DCBA', value: 'f32-DCBA' },
  { label: 'HEX 字节', value: 'hex' },
]
const gridCols = ref(8)
const gridColOptions = [
  { label: '8 列', value: 8 },
  { label: '16 列', value: 16 },
  { label: '32 列', value: 32 },
]
const regScale = ref(1)
const regOffset = ref(0)
const regHighlightOn = ref(true)
const regOnlyChanged = ref(false)
const regStartManual = ref<number | null>(null)
const regStartInput = ref('0')
const regJumpText = ref('')
const pickedRegAddr = ref<number | null>(null)
const showRegModal = ref(false)
const detailPanelRef = ref<HTMLElement | null>(null)

const regModel = computed(() => {
  const it = selectedItem.value
  const an = analyzeItem(it)
  const mb = an?.modbus
  if (!it || it.dir !== 'rx' || !mb || (mb.func !== 3 && mb.func !== 4)) return null
  if (mb.byteCount === undefined || mb.data.length < 2) return null

  const paired = findPairedRequest(it)
  const autoStart = paired?.start ?? 0
  const start = regStartManual.value ?? autoStart
  const data = mb.data
  const words: number[] = []
  for (let i = 0; i + 1 < data.length; i += 2) words.push((data[i] << 8) | data[i + 1])

  const fmt = regFormat.value
  const step = fmt.startsWith('f32') ? 2 : 1
  const scale = regScale.value ?? 1
  const offset = regOffset.value ?? 0
  const prev = findPrevRxRegisters(it, mb.unitId, mb.func)
  const prevMap = new Map<number, number>()
  if (prev) {
    for (let k = 0; k < prev.words.length; k++) prevMap.set(prev.start + k, prev.words[k])
  }

  const cells: RegCellItem[] = []
  const cellCount = Math.floor(words.length / step)
  for (let idx = 0; idx < cellCount; idx++) {
    const off = idx * step
    const addr = (start + off) & 0xffff
    const sliceBytes = data.slice(off * 2, (off + step) * 2)
    let rawText = ''
    let rawNum = NaN
    let changed = false
    if (fmt === 'uint16') {
      rawNum = words[off]
      rawText = String(rawNum)
      changed = prevMap.has(addr) && prevMap.get(addr) !== words[off]
    } else if (fmt === 'int16') {
      const w = words[off]
      rawNum = w >= 0x8000 ? w - 0x10000 : w
      rawText = String(rawNum)
      changed = prevMap.has(addr) && prevMap.get(addr) !== words[off]
    } else if (fmt === 'hex') {
      rawText = bytesToHex(sliceBytes)
    } else {
      const order = fmt.slice(4) as FloatEndian
      rawNum = float32InOrder(sliceBytes, order)
      rawText = formatFloat(rawNum, 4)
      changed =
        prevMap.has(addr) &&
        prevMap.has(addr + 1) &&
        (prevMap.get(addr) !== words[off] || prevMap.get(addr + 1) !== words[off + 1])
    }
    let dispText = rawText
    if (fmt !== 'hex' && (scale !== 1 || offset !== 0) && Number.isFinite(rawNum)) {
      dispText = formatFloat(rawNum * scale + offset, 4)
    }
    cells.push({
      slotIndex: idx,
      address: addr,
      rawWords: words.slice(off, off + step),
      hexText: bytesToHex(sliceBytes),
      rawText,
      dispText,
      changed,
    })
  }

  const perRow = Math.max(1, Math.floor(gridCols.value / step))
  const colLabels = Array.from({ length: perRow }, (_, c) => '+' + (c * step))
  const changeCount = cells.reduce((acc, c) => acc + (c.changed ? 1 : 0), 0)
  return {
    autoStart,
    start,
    regCount: words.length,
    totalBytes: data.length,
    step,
    perRow,
    colLabels,
    cells,
    prevFound: !!prev,
    changeCount,
    fc: mb.func as 3 | 4,
    pairedQty: paired?.count,
  }
})

const listDisplayCells = computed(() => {
  const m = regModel.value
  if (!m) return []
  return regOnlyChanged.value ? m.cells.filter((c) => c.changed) : m.cells
})

const changedAddrPreview = computed(() => {
  const m = regModel.value
  if (!m || !m.changeCount) return ''
  const base = m.fc === 4 ? 30000 : 40000
  const addrs = m.cells.filter((c) => c.changed).map((c) => String(base + c.address + 1))
  return addrs.slice(0, 10).join('、') + (addrs.length > 10 ? ` 等 ${addrs.length} 处` : '')
})

watch(
  () => selectedItem.value?.id,
  () => {
    regStartManual.value = null
    pickedRegAddr.value = null
    regOnlyChanged.value = false
    const m = regModel.value
    if (m) {
      regStartInput.value = String(m.autoStart)
      qbAddr.value = String(m.autoStart)
      if (m.pairedQty) qbQty.value = String(m.pairedQty)
      if (qbFc.value !== '6') qbFc.value = String(m.fc) as '3' | '4'
    }
  },
)
watch(
  () => regModel.value?.autoStart,
  (v) => {
    if (v !== undefined && regStartManual.value === null) regStartInput.value = String(v)
  },
)
watch(showRegModal, (on) => {
  if (on && regModel.value) regStartInput.value = String(regModel.value.start)
})

function applyRegStartInput() {
  const cur = regModel.value
  if (!cur) return
  const v = parseDecOrHex(regStartInput.value)
  if (v === null || v < 0 || v > 65535) {
    message.warning('起始地址需为 0–65535（十进制如 256，或 0x 开头十六进制如 0x100）')
    regStartInput.value = String(cur.start)
    return
  }
  regStartManual.value = v
  regStartInput.value = String(v)
}

function jumpToRegAddress() {
  const txt = regJumpText.value.trim()
  if (!txt || regView.value !== 'list') return
  const addr = parseDecOrHex(txt)
  if (addr === null || addr < 0 || addr > 65535) {
    return message.warning('跳转地址格式不正确（十进制如 80，或 0x0050）')
  }
  regJumpText.value = String(addr)
  regOnlyChanged.value = false
  nextTick(() => {
    const root = showRegModal.value ? document.querySelector('.reg-modal-card') : detailPanelRef.value
    const row = root?.querySelector(`[data-addr="${addr}"]`)
    row?.scrollIntoView({ block: 'center' })
  })
}

function onRegCellPick(c: RegCellItem) {
  pickedRegAddr.value = c.address
  qbAddr.value = String(c.address)
  qbVal.value = String(c.rawWords[0] ?? 0)
}

// ── 快速组包（底部常驻小条；输入支持十进制或 0x 开头十六进制） ──
const qbFc = ref<'3' | '4' | '6'>('3')
const qbFcOptions = [
  { label: '03 读保持', value: '3' },
  { label: '04 读输入', value: '4' },
  { label: '06 写寄存器', value: '6' },
]
const qbAddr = ref('0')
const qbQty = ref('4')
const qbVal = ref('0')

// 只在点击「填入发送框」时解析成正确 PDU，不自动改写用户在输入框里写的 0x 文本
function applyQuickBuild() {
  const addr = parseDecOrHex(qbAddr.value)
  if (addr === null || addr > 0xffff) {
    return message.warning('地址请填十进制（如 256）或 0x 开头十六进制（如 0x100）')
  }
  const fc = Number(qbFc.value)
  const pdu: number[] = [fc, (addr >> 8) & 0xff, addr & 0xff]
  let desc = ''
  if (fc === 6) {
    const val = parseDecOrHex(qbVal.value)
    if (val === null || val > 0xffff) {
      return message.warning('数值请填十进制（如 50）或 0x 开头十六进制（如 0x32）')
    }
    pdu.push((val >> 8) & 0xff, val & 0xff)
    desc = `写寄存器 ${addr} = ${val}`
  } else {
    const qty = parseDecOrHex(qbQty.value)
    if (qty === null || qty < 1 || qty > 125) {
      return message.warning('读取数量需为十进制 1–125（或 0x 开头十六进制如 0x64 = 100）')
    }
    pdu.push((qty >> 8) & 0xff, qty & 0xff)
    desc = `${fc === 3 ? '读保持' : '读输入'}寄存器 ${addr}×${qty}`
  }

  const proto = profile.value?.protocol
  const pduHex = bytesToHex(pdu)
  if (proto === 'modbus-tcp') {
    comm.fillSendBox(props.profileId, pduHex, 'hex', 'auto')
    message.success(`已填入发送框：${desc}（自动封装 MBAP，Unit ${session.value?.unitId ?? 1}）`)
  } else if (proto === 'modbus-rtu') {
    const unit = session.value?.unitId ?? 1
    const unitHex = unit.toString(16).padStart(2, '0').toUpperCase()
    comm.fillSendBox(props.profileId, `${unitHex} ${pduHex}`, 'hex', 'auto')
    message.success(`已填入发送框：${desc}（站号 ${unit}，自动补 CRC16）`)
  } else {
    comm.fillSendBox(props.profileId, pduHex, 'hex', 'raw')
    message.success(`已填入发送框：${desc}（原样字节模式）`)
  }
}

async function copyAllRegValues() {
  const m = regModel.value
  if (!m) return
  const per = Math.max(1, m.perRow)
  const rows: string[] = []
  for (let i = 0; i < m.cells.length; i += per) {
    rows.push(m.cells.slice(i, i + per).map((c) => c.dispText).join('\t'))
  }
  try {
    await navigator.clipboard.writeText(rows.join('\n'))
    message.success(`已复制 ${m.cells.length} 个数值（制表符分隔，可直接粘贴 Excel）`)
  } catch {
    message.error('复制失败')
  }
}

function exportRegCsv() {
  const m = regModel.value
  if (!m) return
  const base = m.fc === 4 ? 30000 : 40000
  const lines = ['寄存器编号(PLC),协议地址(十进制),协议地址(HEX),HEX字节,原始值,显示值']
  for (const c of m.cells) {
    lines.push(`${base + c.address + 1},${c.address},${hexAddr4(c.address)},${c.hexText},${c.rawText},${c.dispText}`)
  }
  const ok = downloadTextFile(`registers-${timeFileStamp()}.csv`, lines.join('\r\n'), 'text/csv;charset=utf-8')
  if (ok) message.success(`已导出 ${m.cells.length} 个寄存器`)
  else message.error('导出失败')
}

const metaInfo = computed(() => {
  const mb = selectedAnalysis.value?.modbus
  const it = selectedItem.value
  if (!it) return { summary: '', crcText: '', crcOk: true, isErr: false }
  const crcText = mb?.crcCalcHex ? `CRC 算 ${mb.crcCalcHex} / 收 ${mb.crcRecvHex}` : ''
  return {
    summary: cleanSummary(it),
    crcText,
    crcOk: mb?.crcOk !== false,
    isErr: it.level === 'err',
  }
})

// ── 字节与浮点换算工具 ──
const convertHex = ref('41 48 F5 C3')
const convertBytes = computed(() => parseHex(convertHex.value).bytes)
const convertErr = computed(() => parseHex(convertHex.value).error || '')

const FLOAT_ORDERS: { key: FloatEndian; label: string; sub: string }[] = [
  { key: 'ABCD', label: 'ABCD', sub: '大端' },
  { key: 'BADC', label: 'BADC', sub: '字节交换' },
  { key: 'CDAB', label: 'CDAB', sub: '字交换' },
  { key: 'DCBA', label: 'DCBA', sub: '全反转' },
]
const groupOffset = ref(0)
const floatWindow = computed(() => convertBytes.value.slice(groupOffset.value, groupOffset.value + 4))
const finalValue = computed(() => {
  const raw = floatWindow.value.length >= 4 ? float32InOrder(floatWindow.value, session.value?.floatOrder || 'ABCD') : NaN
  return Number.isFinite(raw) ? raw * (session.value?.scale ?? 1) + (session.value?.offset ?? 0) : NaN
})

function useSelectedForConvert() {
  const it = selectedItem.value
  if (!it || it.dir === 'sys') return message.info('请先选中一条数据帧')
  const md = selectedAnalysis.value?.modbus?.data
  convertHex.value = md && md.length >= 4 ? bytesToHex(md.slice(0, 4)) : it.bytesHex
  groupOffset.value = 0
  message.success('已带入选中帧数据')
}

function genWriteFrame() {
  if (convertBytes.value.length < 2) return
  const b = convertBytes.value
  const b0 = b[0].toString(16).padStart(2, '0').toUpperCase()
  const b1 = b[1].toString(16).padStart(2, '0').toUpperCase()
  const isTcp = profile.value?.protocol === 'modbus-tcp'
  const pduHex = `06 00 00 ${b0} ${b1}`
  const hex = isTcp
    ? pduHex
    : `${(session.value?.unitId ?? 1).toString(16).padStart(2, '0').toUpperCase()} ${pduHex}`
  comm.fillSendBox(props.profileId, hex, 'hex', 'auto')
  message.success(isTcp
    ? '已生成「写寄存器 0x0000」PDU 并填入发送框（自动封装 MBAP，站号取当前站号）'
    : '已生成「写寄存器 0x0000」指令并填入左侧发送框（自动补 CRC16）')
}

// ── CRC16 快速补全工具 ──
const crcInput = ref('01 03 00 00 00 04')
const crcResult = computed(() => {
  const p = parseHex(crcInput.value)
  if (p.error || p.bytes.length < 2) return { error: p.error || '请输入至少 2 字节数据', crcHex: '', fullHex: '' }
  const full = appendModbusCrc(p.bytes)
  return { error: '', crcHex: bytesToHex(full.slice(-2)), fullHex: bytesToHex(full) }
})
function fillCrcToSend() {
  const p = parseHex(crcInput.value)
  if (!p.bytes.length || crcResult.value.error) return
  if (profile.value?.protocol === 'modbus-tcp') {
    const pdu = p.bytes.length >= 3 ? p.bytes.slice(1) : p.bytes
    comm.fillSendBox(props.profileId, bytesToHex(pdu), 'hex', 'auto')
    message.success('已填入发送框：TCP 模式按 PDU 自动封装 MBAP（不加 CRC16）')
    return
  }
  comm.fillSendBox(props.profileId, bytesToHex(p.bytes), 'hex', 'auto')
  message.success('已填入左侧发送框，发送时将自动附加 CRC16')
}
function useSelectedForCrc() {
  const it = selectedItem.value
  if (!it || it.dir === 'sys') return
  const b = parseHex(it.bytesHex).bytes
  crcInput.value = bytesToHex(b.length >= 4 ? b.slice(0, -2) : b)
}

// ── 指令库管理 ──
const showNewCmd = ref(false)
const editingCmdId = ref<string | null>(null)
const editingCmdName = computed(() => comm.commands.find((c) => c.id === editingCmdId.value)?.name || '')
const newCmd = ref({ name: '', format: 'hex' as 'hex' | 'text', text: '', desc: '' })
const cmdFormatOptions = [
  { label: 'HEX', value: 'hex' },
  { label: '文本', value: 'text' },
]
function resetCmdForm() {
  newCmd.value = { name: '', format: 'hex', text: '', desc: '' }
  editingCmdId.value = null
  showNewCmd.value = false
}
function onCmdHeaderBtn() {
  if (showNewCmd.value && !editingCmdId.value) {
    resetCmdForm()
    return
  }
  editingCmdId.value = null
  newCmd.value = { name: '', format: 'hex', text: '', desc: '' }
  showNewCmd.value = true
}
function openEditCmd(id: string) {
  const c = comm.commands.find((x) => x.id === id)
  if (!c) return
  editingCmdId.value = c.id
  newCmd.value = { name: c.name, format: c.format, text: c.text, desc: c.desc }
  showNewCmd.value = true
}
function saveCmd() {
  if (!newCmd.value.name.trim() || !newCmd.value.text.trim()) return message.warning('请填写指令名称和内容')
  if (newCmd.value.format === 'hex' && parseHex(newCmd.value.text).error) {
    return message.warning(parseHex(newCmd.value.text).error || 'HEX 格式有误')
  }
  if (editingCmdId.value) {
    comm.updateCommand(editingCmdId.value, { ...newCmd.value })
    message.success('指令已更新')
  } else {
    comm.addCommand({ ...newCmd.value })
    message.success('已加入指令库')
  }
  resetCmdForm()
}
function applyCmd(id: string) {
  const c = comm.commands.find((x) => x.id === id)
  if (!c) return
  comm.fillSendBox(props.profileId, c.text, c.format, c.format === 'hex' ? 'auto' : 'raw')
  message.success(`已把「${c.name}」填入左侧发送框`)
}

function isCrcFrame(it: CommFrameItem): boolean {
  return it.dir !== 'sys' && it.crcOk !== undefined && it.summary.startsWith('CRC')
}

interface RowCacheEntry {
  bytesHex: string
  summary: string
  crcOk: boolean | undefined
  time: number
  part: { main: string; crc: string }
  ascii: string
  asciiSegs: { text: string; sep: boolean }[]
  clean: string
  hay: string
}
const rowFormatCache = new WeakMap<CommFrameItem, RowCacheEntry>()

function getRowCache(it: CommFrameItem): RowCacheEntry {
  const c = rowFormatCache.get(it)
  if (c && c.bytesHex === it.bytesHex && c.summary === it.summary && c.crcOk === it.crcOk && c.time === it.time) {
    return c
  }
  const crcFrame = isCrcFrame(it)
  const bytes = parseHex(it.bytesHex).bytes
  const hasCrc = crcFrame && bytes.length >= 4
  const mainBytes = hasCrc ? bytes.slice(0, -2) : bytes
  const part = hasCrc
    ? { main: bytesToHex(mainBytes), crc: bytesToHex(bytes.slice(-2)) }
    : { main: it.bytesHex, crc: '' }
  const ascii = mainBytes.map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.')).join('')
  // ASCII 列紧凑显示：行首不可打印头省略，中间连续不可打印字节合并为一个浅灰间隔点，纯二进制帧显示 —
  // 完整逐字节 ASCII 保留在悬停 title 中，帧详情十六进制视图仍逐字节对齐
  const asciiSegs: { text: string; sep: boolean }[] = []
  let inPrintable = false
  for (const b of mainBytes) {
    const p = b >= 0x20 && b <= 0x7e
    if (p !== inPrintable) {
      asciiSegs.push({ text: p ? String.fromCharCode(b) : '·', sep: !p })
      inPrintable = p
    } else if (p && asciiSegs.length) {
      asciiSegs[asciiSegs.length - 1].text += String.fromCharCode(b)
    }
  }
  if (!asciiSegs.some((s) => !s.sep && s.text.trim().length > 0)) asciiSegs.length = 0
  const entry: RowCacheEntry = {
    bytesHex: it.bytesHex,
    summary: it.summary,
    crcOk: it.crcOk,
    time: it.time,
    part,
    ascii,
    asciiSegs,
    clean: crcFrame && it.crcOk === true ? it.summary.replace(/^CRC ✓\s*/, '') : it.summary,
    hay: `${it.bytesHex} ${it.summary} ${it.time}`.toLowerCase(),
  }
  rowFormatCache.set(it, entry)
  return entry
}

function cleanSummary(it: CommFrameItem): string {
  return getRowCache(it).clean
}

function hexPart(it: CommFrameItem): { main: string; crc: string } {
  return getRowCache(it).part
}

function asciiText(it: CommFrameItem): string {
  return getRowCache(it).ascii
}

function asciiSegs(it: CommFrameItem): { text: string; sep: boolean }[] {
  return getRowCache(it).asciiSegs
}

const textCellCache = new WeakMap<CommFrameItem, { bytesHex: string; enc: string; text: string }>()
function textCell(it: CommFrameItem): string {
  const enc = session.value?.encoding || 'UTF-8'
  const c = textCellCache.get(it)
  if (c && c.bytesHex === it.bytesHex && c.enc === enc) return c.text
  const text = decodeTextBytes(parseHex(it.bytesHex).bytes, enc)
  textCellCache.set(it, { bytesHex: it.bytesHex, enc, text })
  return text
}

function fmtTime(ts: number): string {
  const d = new Date(ts)
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  return `${(n / 1024).toFixed(1)} KB`
}

// 终端输入
function onTermKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter') {
    e.preventDefault()
    comm.sendTerminalLine(props.profileId)
  }
}

// 自动滚到底部
const streamBody = ref<HTMLElement | null>(null)
watch(
  () => session.value?.timeline.length,
  async () => {
    if (!session.value?.autoScroll) return
    await nextTick()
    if (streamBody.value) streamBody.value.scrollTop = streamBody.value.scrollHeight
  },
)

const clientOptions = computed(() => {
  const s = session.value
  if (!s) return []
  return [
    { label: '广播全部', value: 'broadcast' },
    ...s.clients.map((c) => ({ label: c.note ? `${c.note} · ${c.ip}:${c.port}` : `${c.ip}:${c.port}`, value: c.id })),
  ]
})

const showClients = ref(false)

function onDisconnectClient(clientId: string) {
  comm.disconnectClient(props.profileId, clientId)
}
</script>

<template>
  <div v-if="profile && session" class="cw" :class="{ 'tool-open': session.toolOpen }">
    <!-- 1. 顶部状态条 -->
    <div class="statusbar">
      <div class="sb-left">
        <span class="st-dot" :class="{ on: isConnected }" />
        <span class="st-label">{{ comm.statusLabelOf(profileId) }}</span>
        <span class="sb-sep" />
        <span class="mono-addr" :title="statusLine">{{ statusLine }}</span>
        <span class="proto-tag">{{ commProtocolLabel(profile) }}</span>
        <NTooltip
          v-if="isConnected && profile.kind !== 'tcp-server' && (!isSerial || profile.protocol !== 'raw')"
          trigger="hover"
          placement="bottom"
          to="body"
        >
          <template #trigger>
            <span class="rtt mono">RTT {{ session.rttMs != null ? `${session.rttMs}ms` : '—' }}</span>
          </template>
          <div>Modbus 请求-应答自动配对（异常应答也计入，CRC 错帧不计）</div>
          <div>平均 RTT：{{ session.rttAvgMs != null ? session.rttAvgMs + ' ms' : '—' }} · 已配对 {{ session.rttCount }} 次</div>
          <div>超时未应答：{{ session.rttTimeouts }} 次（阈值 2000ms，清空报文可重置统计）</div>
        </NTooltip>
        <span v-if="isConnected && session.rttTimeouts > 0" class="rtt-timeout" title="超时未配对的请求数，点「清空」重置">超时 {{ session.rttTimeouts }}</span>
      </div>
      <div class="sb-right">
        <span class="stat mono">RX <b>{{ fmtBytes(session.rxBytes) }}</b></span>
        <span class="stat mono">TX <b>{{ fmtBytes(session.txBytes) }}</b></span>
        <template v-if="isSerial">
          <button class="sig-pill" :class="{ on: session.dtr }" title="切换串口 DTR 信号" @click="comm.setSerialLines(profileId, 'dtr')">DTR</button>
          <button class="sig-pill" :class="{ on: session.rts }" title="切换串口 RTS 信号" @click="comm.setSerialLines(profileId, 'rts')">RTS</button>
        </template>
        <NButton size="tiny" quaternary @click="emit('edit', profile)">参数</NButton>
        <NButton
          size="tiny"
          quaternary
          :type="isConnected ? 'error' : 'primary'"
          :loading="isConnecting"
          :disabled="isConnecting"
          @click="isConnected ? emit('disconnect', profileId) : emit('reconnect', profileId)"
        >
          {{ isConnecting ? '连接中' : isConnected ? '断开连接' : '连接' }}
        </NButton>
      </div>
    </div>

    <!-- 2. 单行工具栏 -->
    <div class="toolbar">
      <div class="seg-group">
        <button
          v-for="o in viewOptions"
          :key="o.key"
          class="seg-btn"
          :class="{ on: session.viewMode === o.key }"
          @click="session.viewMode = o.key as typeof session.viewMode"
        >{{ o.label }}</button>
      </div>
      <NSelect v-model:value="session.filterDir" size="small" class="dir-select" :options="dirOptions" :consistent-menu-width="false" />
      <NInput v-model:value="session.filterQuery" size="small" clearable placeholder="过滤 HEX / 摘要" class="search-input" />
      <NPopover trigger="click" placement="bottom-start">
        <template #trigger>
          <NButton size="small" quaternary>筛选 ▾</NButton>
        </template>
        <div class="filter-pop">
          <NCheckbox :checked="session.onlyErrors" size="small" @update:checked="(v: boolean) => (session.onlyErrors = v)">仅显示异常帧</NCheckbox>
          <NCheckbox :checked="session.showSysEvents" size="small" @update:checked="(v: boolean) => (session.showSysEvents = v)">显示系统事件行</NCheckbox>
          <NCheckbox v-if="isTcpServer" :checked="session.onlyCurrentTarget" size="small" @update:checked="(v: boolean) => (session.onlyCurrentTarget = v)">仅当前目标客户端</NCheckbox>
        </div>
      </NPopover>

      <div class="tb-spacer" />

      <span class="frame-count">{{ filteredTimeline.length }} 帧</span>
      <NCheckbox :checked="session.autoScroll" size="small" class="auto-scroll-cb" @update:checked="(v: boolean) => (session.autoScroll = v)">自动滚动</NCheckbox>
      <NDropdown trigger="click" :options="simulateOptions" @select="onSimulate">
        <NButton size="small" quaternary title="注入模拟测试场景">模拟 ▾</NButton>
      </NDropdown>
      <NDropdown trigger="click" :options="exportOptions" @select="onExport">
        <NButton size="small" quaternary title="导出当前筛选出的报文">导出 ▾</NButton>
      </NDropdown>
      <NDropdown trigger="click" :options="recordMenuOptions" @select="onRecordMenu">
        <NButton size="small" quaternary :type="session.recording ? 'error' : 'default'" title="录制或离线回放报文流">录制 ▾</NButton>
      </NDropdown>
      <span v-if="session.recording" class="rec-pill mono">● {{ session.recordCount }}</span>
      <NButton size="small" quaternary @click="comm.clearTimeline(profileId)">清空</NButton>
      <div class="seg-group seg-modes">        <button
          v-for="o in modeTabOptions"
          :key="o.key"
          class="seg-btn"
          :class="{ on: session.modeTab === o.key }"
          @click="session.modeTab = o.key as typeof session.modeTab"
        >{{ o.label }}</button>
      </div>
      <NButton v-if="isTcpServer" size="small" secondary @click="showClients = true">
        客户端 {{ session.clients.length }}
      </NButton>
    </div>

    <!-- 3. 中部：帧表 / 日志 / 终端（始终全宽，不再弹工具抽屉遮挡） -->
    <div class="center-wrap">
      <div class="center-main">
        <!-- 报文帧表 -->
        <template v-if="session.modeTab === 'frame'">
          <div v-if="session.replayActive" class="replay-bar">
            <NTag size="tiny" type="primary" :bordered="false">回放中</NTag>
            <span class="rp-name" :title="session.replayName">{{ session.replayName }}</span>
            <NButton size="tiny" secondary @click="comm.toggleReplayPlay(profileId)">{{ session.replayPlaying ? '暂停' : '播放' }}</NButton>
            <NSlider
              size="small"
              :value="session.replayCursor"
              :max="Math.max(1, session.replayTotal)"
              :min="0"
              :tooltip="false"
              class="rp-slider"
              @update:value="(v: number) => comm.seekReplay(profileId, v)"
            />
            <span class="rp-progress mono">{{ session.replayCursor }}/{{ session.replayTotal }}</span>
            <NButton size="tiny" quaternary title="切换回放倍速" @click="cycleReplaySpeed">{{ session.replaySpeed }}x</NButton>
            <NButton size="tiny" quaternary @click="comm.exitReplay(profileId)">退出回放</NButton>
          </div>
          <div class="table-head table-grid" :class="{ 'has-ascii': session.viewMode === 'hex-ascii', 'is-text': session.viewMode === 'text' }">
            <div class="c-seq">#</div>
            <div class="c-time">时间</div>
            <div class="c-dir">方向</div>
            <div class="c-hex">HEX 报文</div>
            <div v-if="session.viewMode === 'hex-ascii'" class="c-ascii">ASCII</div>
            <div class="c-sum">协议解析</div>
            <div class="c-crc">校验</div>
            <div class="c-len">长度</div>
          </div>
          <div ref="streamBody" class="table-body">
            <div v-if="!filteredTimeline.length" class="empty-box">
              <NEmpty description="暂无报文，可点击右上「模拟 ▾」注入测试流量" :native-button="false" />
            </div>
            <div
              v-for="it in filteredTimeline"
              :key="it.id"
              class="stream-row table-grid"
              :class="{ selected: selectedItem?.id === it.id, sys: it.dir === 'sys', err: it.level === 'err', 'has-ascii': session.viewMode === 'hex-ascii', 'is-text': session.viewMode === 'text' }"
              v-memo="[it.id, it.seq, it.time, it.dir, it.bytesHex, it.summary, it.level, it.crcOk, it.byteLength, selectedItem?.id === it.id, session.viewMode, session.encoding]"
              @click="selectRow(it)"
              @dblclick.stop="focusFrameDetail(it)"
            >
              <div class="c-seq mono">{{ it.seq }}</div>
              <div class="c-time mono">{{ fmtTime(it.time) }}</div>
              <div class="c-dir">
                <span v-if="it.dir === 'rx'" class="dir-pill rx">RX</span>
                <span v-else-if="it.dir === 'tx'" class="dir-pill tx">TX</span>
                <span v-else class="dir-pill sys">事件</span>
              </div>
              <div class="c-hex" :title="it.bytesHex">
                <template v-if="it.dir !== 'sys'">
                  <span v-if="session.viewMode === 'text'" class="text-cell">{{ textCell(it) }}</span>
                  <template v-else>
                    <span class="hex-main">{{ hexPart(it).main }}</span><span v-if="hexPart(it).crc" class="crc-pill" :class="{ bad: it.crcOk === false }">{{ hexPart(it).crc }}</span>
                  </template>
                </template>
                <span v-else class="sys-dash">── 系统消息 ──</span>
              </div>
              <div v-if="session.viewMode === 'hex-ascii'" class="c-ascii" :title="it.dir !== 'sys' ? asciiText(it) : ''">
                <template v-if="it.dir !== 'sys'">
                  <template v-if="asciiSegs(it).length">
                    <span v-for="(seg, si) in asciiSegs(it)" :key="si" :class="seg.sep ? 'ascii-sep' : 'ascii-print'">{{ seg.text }}</span>
                  </template>
                  <span v-else class="ascii-none">—</span>
                </template>
                <span v-else class="ascii-none">—</span>
              </div>
              <div class="c-sum" :title="it.summary">
                <span class="sum-text">{{ cleanSummary(it) }}</span>
              </div>
              <div class="c-crc">
                <span v-if="isCrcFrame(it) && it.crcOk === true" class="crc-ok">CRC ✓</span>
                <span v-else-if="isCrcFrame(it) && it.crcOk === false" class="crc-err">CRC 错误</span>
                <span v-else class="crc-none">—</span>
              </div>
              <div class="c-len mono">{{ it.byteLength }} B</div>
            </div>
          </div>
        </template>

        <!-- 原始日志 -->
        <div v-else-if="session.modeTab === 'raw'" class="raw-log mono">
          <div v-for="it in filteredTimeline" :key="it.id" class="raw-line" :class="{ err: it.level === 'err' }" v-memo="[it.id, it.time, it.dir, it.bytesHex, it.summary, it.level]">
            <span class="raw-time">{{ fmtTime(it.time) }}</span>
            <span class="raw-dir">{{ it.dir.toUpperCase() }}</span>
            <span>{{ it.bytesHex }}  <span class="raw-sum">// {{ it.summary }}</span></span>
          </div>
        </div>

        <!-- 串口/网络终端 -->
        <div v-else class="term-pane mono">
          <div class="term-lines">
            <div v-for="(l, i) in session.terminalLines" :key="i" class="term-line">{{ l }}</div>
            <div v-if="!session.terminalLines.length" class="term-line muted">终端已就绪，输入内容后按 Enter 发送</div>
          </div>
          <div class="term-input-row">
            <span class="term-prompt">›</span>
            <input v-model="session.termText" class="term-native-input mono" placeholder="输入指令，Enter 发送" @keydown="onTermKeydown" />
          </div>
        </div>
      </div>

    </div>

    <input ref="replayFileInput" type="file" accept=".jsonl,.json,.txt" style="display: none" @change="onReplayFileChange" />

    <NModal v-model:show="showReplayModal" preset="card" title="回放最近录制" style="width: 620px" :bordered="false">
      <div class="rp-tip">回放仅在本页报文视图中离线播放，不会向串口或网络真实发送数据，也不会打断后台实时收发。</div>
      <div v-if="!comm.captures.length" class="rp-empty">本次运行还没有录制记录。可点击「录制 ▾ → 开始录制报文流」录一段，或直接导入 JSONL 录制文件。</div>
      <div v-else class="rp-cap-list">
        <div v-for="rec in comm.captures" :key="rec.id" class="rp-cap-row">
          <div class="rp-cap-meta">
            <div class="rp-cap-name" :title="rec.name">{{ rec.name }}</div>
            <div class="rp-cap-sub">{{ rec.profileName }} · {{ rec.frames.length }} 帧</div>
          </div>
          <NButton size="tiny" type="primary" secondary @click="startCaptureReplay(rec)">回放</NButton>
          <NButton size="tiny" quaternary @click="downloadCapture(rec)">下载</NButton>
          <NPopconfirm to="body" @positive-click="comm.removeCapture(rec.id)">
            <template #trigger><NButton size="tiny" quaternary type="error">删</NButton></template>
            从回放列表移除这条录制？（已下载的文件不受影响）
          </NPopconfirm>
        </div>
      </div>
      <template #footer>
        <div class="rp-modal-footer">
          <NButton size="small" @click="triggerReplayFilePick">导入录制文件 (.jsonl) 回放</NButton>
          <NButton size="small" quaternary @click="showReplayModal = false">关闭</NButton>
        </div>
      </template>
    </NModal>

    <NModal v-model:show="showClients" preset="card" title="TCP 服务端 · 已连接客户端" style="width: 600px" :bordered="false">
      <div v-if="!session.clients.length" class="client-empty">当前暂无客户端接入，可点击工具栏「模拟 ▾ → 模拟虚拟客户端接入」注入测试客户端（虚拟客户端不可真实收发，发来的数据会被忽略）。</div>
      <div v-else class="client-list">
        <div v-for="c in session.clients" :key="c.id" class="client-row">
          <div class="cr-addr mono">{{ c.ip }}:{{ c.port }}</div>
          <NInput
            size="small"
            class="cr-note"
            placeholder="备注名称"
            :value="c.note"
            @update:value="(v: string) => comm.updateClientNote(profileId, c.id, v)"
          />
          <span class="cr-bytes mono">RX {{ fmtBytes(c.rxBytes) }} · TX {{ fmtBytes(c.txBytes) }}</span>
          <NPopconfirm to="body" @positive-click="onDisconnectClient(c.id)">
            <template #trigger>
              <NButton size="small" quaternary type="error">断开</NButton>
            </template>
            确定断开该客户端连接？
          </NPopconfirm>
        </div>
      </div>
    </NModal>

    <!-- 4. 底部可拖拽双面板：左「数据发送」 + 右分析工作台 -->
    <div class="dock-splitter" :class="{ active: dockResizing, collapsed: dockCollapsed }" title="上下拖动调整底部面板高度，双击收起/展开" @mousedown.prevent="startDockResize" @dblclick.stop="toggleDock">
      <button type="button" class="splitter-btn" :title="dockCollapsed ? '展开底部面板' : '收起底部面板（看报文更宽敞）'" @mousedown.stop @click.stop="toggleDock">
        <NIcon :size="12" :class="{ flip: dockCollapsed }">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6" /></svg>
        </NIcon>
      </button>
    </div>
    <div v-show="!dockCollapsed" ref="bottomDockRef" class="bottom-dock" :style="{ height: `${dockHeight}px` }">
      <!-- 左：数据发送 -->
      <div class="dock-panel send-panel" :style="{ width: `${sendPct}%` }">
        <div class="panel-head">
          <div class="ph-left">
            <span class="panel-title">数据发送</span>
            <div class="seg-group seg-mini">
              <button class="seg-btn" :class="{ on: session.sendFormat === 'hex' }" @click="session.sendFormat = 'hex'">HEX</button>
              <button class="seg-btn" :class="{ on: session.sendFormat === 'text' }" @click="session.sendFormat = 'text'">文本</button>
            </div>
          </div>
          <div class="ph-right">
            <NTooltip v-if="profile.protocol !== 'raw'" trigger="hover" placement="top" to="body">
              <template #trigger>
                <span class="crc-switch-label"><NSwitch :value="crcSwitchOn" size="small" @update:value="onCrcSwitch" /> {{ wrapSwitchLabel }}</span>
              </template>
              {{ wrapSwitchTip }}
            </NTooltip>
            <span v-if="profile.protocol !== 'raw'" class="unit-wrap">{{ profile.protocol === 'modbus-tcp' ? 'Unit' : '站号' }} <NInputNumber v-model:value="session.unitId" size="tiny" :show-button="false" :min="0" :max="247" class="unit-input" /></span>
          </div>
        </div>

        <div class="send-body">
          <NInput
            v-model:value="session.sendText"
            type="textarea"
            size="small"
            resize="none"
            :rows="3"
            class="send-editor mono"
            :placeholder="sendPlaceholder"
            @keydown.ctrl.enter.prevent="doSend"
          />
          <div class="preview-line mono" :title="preview.summary || previewByteText">
            <template v-if="preview.error">
              <span class="preview-err">格式错误：{{ preview.error }}</span>
            </template>
            <template v-else>
              <span class="pv-label">实际发送</span>
              <span class="pv-hex">{{ previewByteText || '—' }}</span>
              <span v-if="preview.bytes.length" class="pv-count">{{ preview.bytes.length }} B</span>
            </template>
          </div>
        </div>

        <div class="send-foot">
          <div class="sf-left">
            <span class="timer-label"><NSwitch :value="session.timerOn" size="small" @update:value="(on: boolean) => comm.setTimerOn(profileId, on)" /> 定时</span>
            <NInputNumber v-model:value="session.timerMs" size="tiny" :show-button="false" :min="50" :step="100" class="ms-input" /> <span class="ms-unit">ms</span>
            <NSelect v-if="isTcpServer" v-model:value="session.targetId" size="tiny" class="target-select" :options="clientOptions" />
          </div>
          <div class="sf-right">
            <NDropdown trigger="click" :options="cmdDropdownOptions" @select="onPickCmd">
              <NButton size="small" secondary>常用指令 ▾</NButton>
            </NDropdown>
            <NTooltip trigger="hover" placement="top" to="body">
              <template #trigger>
                <NButton size="small" type="primary" class="send-btn" @click="doSend">发送</NButton>
              </template>
              发送当前帧（快捷键 Ctrl+Enter）
            </NTooltip>
          </div>
        </div>
      </div>

      <!-- 左右宽度拖拽分割条（双击恢复默认比例） -->
      <div
        class="v-splitter"
        :class="{ active: vSplitting }"
        title="左右拖动调整「数据发送」与「解析」面板宽度占比，双击恢复默认比例"
        @mousedown.prevent="startVSplit"
        @dblclick.stop="resetVSplit"
      ></div>

      <!-- 右：解析与组包 / 指令库 / 换算与 CRC -->
      <div ref="detailPanelRef" class="dock-panel detail-panel">
        <div class="panel-head">
          <div class="ph-left">
            <div class="seg-group seg-mini">
              <button class="seg-btn" :class="{ on: detailTab === 'frame' }" @click="detailTab = 'frame'">解析与组包</button>
              <button class="seg-btn" :class="{ on: detailTab === 'cmds' }" @click="detailTab = 'cmds'">指令库</button>
              <button class="seg-btn" :class="{ on: detailTab === 'convert' }" @click="detailTab = 'convert'">换算与 CRC</button>
            </div>
          </div>

          <div v-if="detailTab === 'frame' && regModel" class="ph-right">
            <div class="seg-group seg-mini">
              <button class="seg-btn" :class="{ on: regView === 'grid' }" @click="regView = 'grid'">网格</button>
              <button class="seg-btn" :class="{ on: regView === 'list' }" @click="regView = 'list'">列表</button>
            </div>
            <NButton size="tiny" secondary title="弹出全宽寄存器分析窗" @click="showRegModal = true">⛶ 放大</NButton>
            <NButton size="tiny" quaternary title="复制该帧完整 HEX 报文" @click="selectedItem && copyHex(selectedItem.bytesHex)">复制 HEX</NButton>
            <NButton size="tiny" quaternary title="AI 解读当前报文" @click="openAi">
              <template #icon><NIcon><SparklesOutline /></NIcon></template>
              AI 解读
            </NButton>
          </div>
          <div v-else-if="detailTab === 'frame' && selectedItem && selectedItem.dir !== 'sys'" class="ph-right">
            <NButton size="tiny" quaternary @click="copyHex(selectedItem.bytesHex)">
              <template #icon><NIcon><CopyOutline /></NIcon></template>
              复制 HEX
            </NButton>
            <NButton size="tiny" quaternary @click="openAi">
              <template #icon><NIcon><SparklesOutline /></NIcon></template>
              AI 解读
            </NButton>
          </div>
          <div v-else-if="detailTab === 'cmds'" class="ph-right">
            <NButton size="tiny" secondary type="primary" @click="onCmdHeaderBtn">{{ showNewCmd && !editingCmdId ? '收起' : '＋ 新增指令' }}</NButton>
          </div>
        </div>

        <!-- 页签 1：解析与组包（Modbus 寄存器矩阵/列表 + 变化对比 + 快速组包） -->
        <template v-if="detailTab === 'frame'">
          <template v-if="regModel">
            <div class="reg-toolbar">
              <div class="rt-left">
                <span class="rt-lbl">起始</span>
                <NInput
                  :value="regStartInput"
                  size="tiny"
                  class="mono-input rt-addr"
                  title="起始地址（十进制显示）：支持十进制如 256，或 0x 开头十六进制如 0x100。默认取配对请求帧的起始地址"
                  @update:value="(v: string) => (regStartInput = v)"
                  @blur="applyRegStartInput"
                  @keydown.enter="applyRegStartInput"
                />
                <span class="rt-lbl">格式</span>
                <NSelect v-model:value="regFormat" size="tiny" :options="regFormatOptions" class="rt-fmt" />
                <template v-if="regView === 'grid'">
                  <span class="rt-lbl">列数</span>
                  <NSelect v-model:value="gridCols" size="tiny" :options="gridColOptions" class="rt-cols" title="每行占用的寄存器列宽（float32 每格占 2 寄存器自动减半）" />
                </template>
                <template v-else>
                  <span class="rt-lbl">跳地址</span>
                  <NInput
                    v-model:value="regJumpText"
                    size="tiny"
                    placeholder="如 256"
                    class="mono-input rt-addr"
                    title="输入十进制地址或 0x 开头十六进制，回车跳转"
                    @keydown.enter="jumpToRegAddress"
                    @blur="jumpToRegAddress"
                  />
                </template>
                <span class="rt-lbl">倍率</span>
                <NInputNumber v-model:value="regScale" size="tiny" :show-button="false" :step="0.1" class="rt-scale" />
              </div>
              <div class="rt-right">
                <NCheckbox v-if="regView === 'list'" v-model:checked="regOnlyChanged" size="small">仅看变化</NCheckbox>
                <button
                  type="button"
                  class="chg-toggle"
                  :class="{ off: !regHighlightOn }"
                  title="点击开关「与上一帧对比高亮」"
                  @click="regHighlightOn = !regHighlightOn"
                >
                  <span class="chg-dot"></span>
                  <span>{{ regModel.prevFound ? `较上帧变化 ${regModel.changeCount} 处` : '暂无上帧对比' }}</span>
                </button>
              </div>
            </div>

            <div class="reg-body" :class="{ 'reg-body-list': regView === 'list' }">
              <RegValueView
                :view="regView"
                :cells="regView === 'list' ? listDisplayCells : regModel.cells"
                :start-addr="regModel.start"
                :step="regModel.step"
                :per-row="regModel.perRow"
                :col-labels="regModel.colLabels"
                :highlight="regHighlightOn"
                :picked-address="pickedRegAddr"
                :addr-base="regModel.fc === 4 ? 30000 : 40000"
                @pick="onRegCellPick"
              />
            </div>

            <div class="build-bar" title="地址 / 数量 / 数值均支持十进制或 0x 开头的十六进制（例如：100 或 0x64）；你写的 0x 文本会原样保留，只在点填入时解析">
              <span class="qb-title">快速组包</span>
              <NSelect v-model:value="qbFc" size="tiny" :options="qbFcOptions" class="qb-fc" />
              <span class="rt-lbl">地址</span>
              <NInput
                v-model:value="qbAddr"
                size="tiny"
                class="mono-input qb-hex"
                title="协议地址（十进制如 256，或 0x 开头十六进制如 0x100）"
              />
              <template v-if="qbFc !== '6'">
                <span class="rt-lbl">数量</span>
                <NInput
                  v-model:value="qbQty"
                  size="tiny"
                  class="mono-input qb-num"
                  title="读取数量 1–125（十进制如 100，或 0x 开头十六进制如 0x64）"
                />
              </template>
              <template v-else>
                <span class="rt-lbl">数值</span>
                <NInput
                  v-model:value="qbVal"
                  size="tiny"
                  class="mono-input qb-num"
                  title="写入数值（十进制如 50，或 0x 开头十六进制如 0x32）"
                />
              </template>
              <NButton size="tiny" type="primary" class="qb-btn" title="按当前协议自动封装 MBAP 或补 CRC16 填入左侧发送框" @click="applyQuickBuild">填入发送框</NButton>
            </div>
          </template>

          <!-- 非 03/04 应答帧：精简摘要 + 解码行 + 16 字节 dump -->
          <div v-else-if="selectedItem && selectedItem.dir !== 'sys'" class="plain-detail">
            <div v-if="metaInfo.summary || metaInfo.crcText" class="meta-line">
              <span class="meta-summary" :class="{ err: metaInfo.isErr }" :title="metaInfo.summary">{{ metaInfo.summary }}</span>
              <span v-if="metaInfo.crcText" class="meta-crc mono" :class="{ bad: !metaInfo.crcOk }">{{ metaInfo.crcText }}</span>
            </div>
            <div class="decode-card">
              <div v-for="(r, ri) in decodeRows" :key="ri" class="decode-row">
                <span class="dr-label">{{ r.label }}</span>
                <span class="dr-value mono" :title="r.value">{{ r.value }}</span>
              </div>
            </div>
            <pre v-if="hexDumpText" class="hex-dump mono">{{ hexDumpText }}</pre>
          </div>
          <div v-else class="hv-empty">选中上方 03/04 读寄存器应答帧，这里以矩阵网格展示全部寄存器值并高亮变化项；其他帧显示精简解码与字节视图。</div>
        </template>

        <!-- 页签 2：换算与 CRC -->
        <div v-else-if="detailTab === 'convert'" class="tool-cols">
          <div class="tool-col">
            <div class="tc-head">
              <span class="tc-title">字节与浮点换算</span>
              <NButton text size="tiny" type="primary" @click="useSelectedForConvert">用选中帧</NButton>
            </div>
            <NInput v-model:value="convertHex" size="small" class="mono-input" placeholder="如 41 48 F5 C3" />
            <div v-if="convertErr" class="tool-err">{{ convertErr }}</div>
            <template v-else>
              <div class="endian-grid">
                <button
                  v-for="o in FLOAT_ORDERS"
                  :key="o.key"
                  type="button"
                  class="endian-card"
                  :class="{ on: session.floatOrder === o.key }"
                  @click="session.floatOrder = o.key"
                  :title="o.sub"
                >
                  <div class="el">{{ o.label }}</div>
                  <div class="ev mono" :title="floatWindow.length >= 4 ? String(float32InOrder(floatWindow, o.key)) : ''">{{ floatWindow.length >= 4 ? formatFloat(float32InOrder(floatWindow, o.key), 2) : '—' }}</div>
                </button>
              </div>
              <div class="scale-row">
                <span>倍率</span><NInputNumber v-model:value="session.scale" :step="0.1" size="tiny" :show-button="false" class="sr-input" />
                <span>偏移</span><NInputNumber v-model:value="session.offset" :step="0.1" size="tiny" :show-button="false" class="sr-input" />
                <span class="result">结果 <b class="mono">{{ Number.isFinite(finalValue) ? formatFloat(finalValue, 3) : '—' }}</b></span>
              </div>
              <div class="scale-row">
                <span>单位</span><NInput v-model:value="session.floatUnit" size="tiny" style="width: 62px" placeholder="MPa" />
                <NButton size="tiny" secondary style="margin-left: auto" :disabled="convertBytes.length < 2" @click="genWriteFrame">生成写寄存器帧</NButton>
              </div>
            </template>
          </div>

          <div class="tool-col">
            <div class="tc-head">
              <span class="tc-title">CRC16 快速补全</span>
              <NButton text size="tiny" type="primary" @click="useSelectedForCrc">取选中帧</NButton>
            </div>
            <NInput v-model:value="crcInput" size="small" class="mono-input" placeholder="输入 HEX（不含 CRC）" />
            <div v-if="crcResult.error" class="tool-err">{{ crcResult.error }}</div>
            <div v-else class="crc-box">
              <div class="crc-box-top">
                <span class="muted-text">CRC16</span>
                <b class="mono crc-big">{{ crcResult.crcHex }}</b>
                <NButton size="tiny" type="primary" secondary style="margin-left: auto" @click="fillCrcToSend">填入</NButton>
              </div>
              <div class="crc-full mono" :title="crcResult.fullHex">完整帧：{{ crcResult.fullHex }}</div>
            </div>
          </div>
        </div>

        <!-- 页签 3：指令库 -->
        <div v-else class="cmd-body-wrap">
          <div v-if="showNewCmd" class="cmd-add-form">
            <div v-if="editingCmdId" class="caf-edit-bar">
              <span class="caf-edit-label" :title="editingCmdName">正在编辑：{{ editingCmdName }}</span>
              <NButton text size="tiny" @click="resetCmdForm">取消编辑</NButton>
            </div>
            <div class="caf-row">
              <NInput v-model:value="newCmd.name" size="tiny" placeholder="指令名称，如：读取压力" style="width: 150px" />
              <NSelect v-model:value="newCmd.format" :options="cmdFormatOptions" size="tiny" style="width: 72px" />
              <NInput v-model:value="newCmd.text" size="tiny" :placeholder="newCmd.format === 'hex' ? '01 03 00 00 00 04' : 'AT+TEST'" class="mono-input" style="flex: 1; min-width: 0" />
            </div>
            <div class="caf-row">
              <NInput v-model:value="newCmd.desc" size="tiny" placeholder="备注说明（可选）" style="flex: 1; min-width: 0" />
              <NButton size="tiny" type="primary" style="flex-shrink: 0" @click="saveCmd">{{ editingCmdId ? '更新' : '保存' }}</NButton>
            </div>
          </div>
          <div class="cmd-list">
            <div v-for="c in comm.commands" :key="c.id" class="cmd-row" :class="{ editing: showNewCmd && editingCmdId === c.id }">
              <span class="cmd-name" :title="c.desc || c.name">{{ c.name }}</span>
              <NTag size="tiny" :bordered="false">{{ c.format === 'hex' ? 'HEX' : '文本' }}</NTag>
              <span class="cmd-text mono" :title="c.text">{{ c.text }}</span>
              <NButton size="tiny" secondary type="primary" @click="applyCmd(c.id)">填入</NButton>
              <NButton size="tiny" quaternary @click="openEditCmd(c.id)">编辑</NButton>
              <NPopconfirm to="body" @positive-click="comm.removeCommand(c.id)">
                <template #trigger>
                  <NButton size="tiny" quaternary type="error">删</NButton>
                </template>
                从指令库删除这条指令？
              </NPopconfirm>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 寄存器放大分析弹窗：不受底部高度限制 -->
    <NModal v-model:show="showRegModal" preset="card" class="reg-modal-card" style="width: min(1480px, 96vw)" :mask-closable="true">
      <template #header>
        <div style="display: flex; align-items: center; gap: 10px; font-size: 13px">
          <span>寄存器完整分析</span>
          <span v-if="regModel" style="font-weight: 400; font-size: 11.5px; color: var(--xb-text-secondary)">
            {{ selectedItem?.dir === 'rx' ? 'RX' : '' }} · 数据区 {{ regModel.totalBytes }} B · 共 {{ regModel.cells.length }} 组数值
          </span>
        </div>
      </template>
      <div v-if="regModel" class="mw-body">
        <div class="mw-tools">
          <div class="seg-group seg-mini">
            <button class="seg-btn" :class="{ on: regView === 'grid' }" @click="regView = 'grid'">矩阵网格</button>
            <button class="seg-btn" :class="{ on: regView === 'list' }" @click="regView = 'list'">明细列表</button>
          </div>
          <span class="rt-lbl">起始</span>
          <NInput
            :value="regStartInput"
            size="tiny"
            class="mono-input rt-addr"
            title="十进制或 0x 开头十六进制"
            @update:value="(v: string) => (regStartInput = v)"
            @blur="applyRegStartInput"
            @keydown.enter="applyRegStartInput"
          />
          <span class="rt-lbl">格式</span>
          <NSelect v-model:value="regFormat" size="tiny" :options="regFormatOptions" class="rt-fmt" />
          <span v-if="regView === 'grid'" class="rt-lbl">列数</span>
          <NSelect v-if="regView === 'grid'" v-model:value="gridCols" size="tiny" :options="gridColOptions" class="rt-cols" />
          <NCheckbox v-if="regView === 'list'" v-model:checked="regOnlyChanged" size="small">仅看变化</NCheckbox>
          <span class="rt-lbl">倍率</span>
          <NInputNumber v-model:value="regScale" size="tiny" :show-button="false" :step="0.1" class="rt-scale" />
          <span class="rt-lbl">偏移</span>
          <NInputNumber v-model:value="regOffset" size="tiny" :show-button="false" :step="0.1" class="rt-scale" />
          <NCheckbox v-model:checked="regHighlightOn" size="small" style="margin-left: 6px">标出变化</NCheckbox>
          <div style="margin-left: auto; display: flex; gap: 8px">
            <NButton size="tiny" secondary @click="copyAllRegValues">复制全部</NButton>
            <NButton size="tiny" type="primary" @click="exportRegCsv">导出 CSV</NButton>
          </div>
        </div>
        <div class="mw-grid-scroll" :class="{ 'reg-body-list': regView === 'list' }">
          <RegValueView
            :view="regView"
            :cells="regView === 'list' ? listDisplayCells : regModel.cells"
            :start-addr="regModel.start"
            :step="regModel.step"
            :per-row="regModel.perRow"
            :col-labels="regModel.colLabels"
            :highlight="regHighlightOn"
            :picked-address="pickedRegAddr"
            :addr-base="regModel.fc === 4 ? 30000 : 40000"
            @pick="onRegCellPick"
          />
        </div>
        <div class="mw-foot">
          <span v-if="changedAddrPreview">变化地址：<b class="mono">{{ changedAddrPreview }}</b>（点击任意格可同步地址与数值到底部「快速组包」）</span>
          <span v-else>点击任意格可同步地址与数值到底部「快速组包」</span>
          <span>Esc 关闭</span>
        </div>
      </div>
    </NModal>
  </div>
</template>

<style scoped>
/* 全局黑白灰原生主题变量，兼容深色模式与用户主题色 */
.cw {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  background: var(--xb-surface);
  color: var(--xb-text);
  font-family: var(--xb-font);
}
.mono {
  font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
}

/* 1. 顶部状态条 */
.statusbar {
  height: 34px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  border-bottom: 1px solid var(--xb-border);
  background: var(--xb-surface);
  font-size: 12px;
}
.sb-left, .sb-right { display: flex; align-items: center; gap: 9px; min-width: 0; }
.st-dot { width: 7px; height: 7px; border-radius: 50%; background: #d1d5db; flex-shrink: 0; }
.st-dot.on { background: #10b981; box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.14); }
.st-label { font-weight: 600; color: var(--xb-text); font-size: 12px; }
.sb-sep { width: 1px; height: 12px; background: var(--xb-border); }
.mono-addr { font-family: ui-monospace, Consolas, monospace; font-size: 12px; color: var(--xb-text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 320px; }
.proto-tag {
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 6px;
  background: var(--xb-surface-inset);
  border: 1px solid var(--xb-border);
  color: var(--xb-text-secondary);
  white-space: nowrap;
}
.rtt { font-size: 11px; color: var(--xb-text-muted); cursor: default; }
.rtt-timeout { font-size: 10.5px; color: #d03050; background: rgba(208, 48, 80, 0.08); border-radius: 4px; padding: 1px 5px; }
.rec-pill { font-size: 11px; color: #d03050; padding: 0 2px; flex-shrink: 0; }
.replay-bar { display: flex; align-items: center; gap: 8px; padding: 4px 10px; border-bottom: 1px solid var(--xb-border); background: var(--xb-surface-inset); flex-shrink: 0; }
.rp-name { font-size: 11.5px; font-weight: 600; color: var(--xb-text); max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rp-slider { flex: 1 1 0; min-width: 60px; max-width: 360px; margin: 0 4px; }
.rp-progress { font-size: 11px; color: var(--xb-text-secondary); flex-shrink: 0; }
.rp-tip { font-size: 12px; color: var(--xb-text-secondary); line-height: 1.6; margin-bottom: 10px; }
.rp-empty { font-size: 12px; color: var(--xb-text-muted); padding: 20px 6px; text-align: center; }
.rp-cap-list { display: flex; flex-direction: column; gap: 6px; max-height: 360px; overflow-y: auto; }
.rp-cap-row { display: flex; align-items: center; gap: 8px; padding: 7px 10px; border: 1px solid var(--xb-border); border-radius: 8px; }
.rp-cap-meta { flex: 1; min-width: 0; }
.rp-cap-name { font-size: 12.5px; font-weight: 600; color: var(--xb-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rp-cap-sub { font-size: 11px; color: var(--xb-text-muted); margin-top: 2px; }
.rp-modal-footer { display: flex; align-items: center; justify-content: space-between; }
.stat { font-size: 11px; color: var(--xb-text-muted); }
.stat b { font-weight: 600; color: var(--xb-text-secondary); margin-left: 2px; }
.sig-pill {
  height: 20px;
  padding: 0 6px;
  border-radius: 5px;
  border: 1px solid var(--xb-border);
  background: var(--xb-surface);
  font-size: 10px;
  font-family: ui-monospace, Consolas, monospace;
  color: var(--xb-text-muted);
  cursor: pointer;
}
.sig-pill.on { color: var(--xb-text); background: var(--xb-surface-inset); border-color: var(--xb-border); font-weight: 600; }

/* 2. 工具栏（单行 40px） */
.toolbar {
  height: 40px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border-bottom: 1px solid var(--xb-border);
  background: var(--xb-surface);
  overflow-x: auto;
  scrollbar-width: none;
}
.toolbar::-webkit-scrollbar { display: none; }
.filter-pop { display: flex; flex-direction: column; gap: 10px; padding: 4px 2px; }
.tb-spacer { flex: 1; }
.seg-group {
  display: inline-flex;
  align-items: center;
  background: var(--xb-surface-inset);
  border: 1px solid var(--xb-border);
  border-radius: 8px;
  padding: 2px;
  gap: 2px;
  flex-shrink: 0;
}
.seg-btn {
  border: none;
  background: transparent;
  height: 22px;
  padding: 0 8px;
  border-radius: 5px;
  font-size: 11.5px;
  color: var(--xb-text-secondary);
  cursor: pointer;
  white-space: nowrap;
  font-family: inherit;
  transition: all 0.12s;
}
.seg-btn:hover { color: var(--xb-text); }
.seg-btn.on { background: var(--xb-surface-raised); color: var(--xb-text); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08); }
.dir-select { width: 94px; flex-shrink: 0; }
.search-input { width: 138px; flex-shrink: 0; }
.seg-modes .seg-btn { padding: 0 7px; }

/* 3. 帧表（定宽 HEX 紧邻解析列） */
.center-wrap { flex: 1 1 0; min-height: 100px; position: relative; display: flex; overflow: hidden; }
.center-main { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; overflow: hidden; }
.table-grid {
  display: grid;
  grid-template-columns: 42px 104px 60px 300px minmax(160px, 1fr) 76px 58px;
  align-items: center;
  column-gap: 0;
}
.table-head {
  height: 30px;
  flex-shrink: 0;
  padding: 0 12px 0 14px;
  background: var(--xb-surface-inset);
  border-bottom: 1px solid var(--xb-border);
  font-size: 11px;
  color: var(--xb-text-secondary);
  font-weight: 500;
}
.table-body { flex: 1 1 0; min-height: 0; overflow-y: auto; overflow-x: auto; }
.table-grid.has-ascii { grid-template-columns: 42px 104px 60px minmax(300px, 1.8fr) minmax(110px, 0.7fr) minmax(150px, 1fr) 76px 58px; }
.table-grid.has-ascii.stream-row { min-width: 980px; }
.table-grid.is-text { grid-template-columns: 42px 104px 60px minmax(380px, 2.2fr) minmax(160px, 1fr) 76px 58px; }
.empty-box { padding: 28px 0; }
.stream-row {
  min-height: 31px;
  padding: 0 12px 0 14px;
  border-bottom: 1px solid var(--xb-border-soft);
  font-size: 11.5px;
  cursor: default;
  user-select: none;
  min-width: 790px;
  background: var(--xb-surface);
  transition: background 0.1s;
}
.stream-row:hover { background: var(--xb-surface-inset); }
.stream-row.selected {
  background: var(--xb-primary-soft);
  box-shadow: inset 2.5px 0 0 var(--xb-text);
}
.stream-row.sys { background: var(--xb-surface-inset); color: var(--xb-text-muted); min-height: 26px; }
.stream-row.sys:hover { background: var(--xb-primary-soft); }
.c-seq { color: var(--xb-text-muted); font-size: 11px; }
.c-time { color: var(--xb-text-secondary); font-size: 11px; }
.c-hex {
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-right: 14px;
}
.hex-main { color: var(--xb-text); font-weight: 600; letter-spacing: 0.3px; }
.crc-pill {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(16, 185, 129, 0.1);
  color: #059669;
  font-weight: 600;
}
.crc-pill.bad { background: rgba(208, 48, 80, 0.1); color: #d03050; }
.stream-row.sys .c-hex { color: var(--xb-text-muted); font-size: 10px; }
.text-cell { font-family: inherit; color: var(--xb-text); }
.c-ascii {
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11.5px;
  color: var(--xb-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-right: 12px;
  letter-spacing: 0.4px;
}
.ascii-print { color: var(--xb-text); }
.ascii-sep { color: var(--xb-text-muted); opacity: 0.65; }
.ascii-none { color: var(--xb-text-muted); opacity: 0.55; }
.c-sum { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-right: 8px; }
.sum-text { color: var(--xb-text-secondary); }
.stream-row.err .sum-text { color: #d03050; }
.stream-row.sys .sum-text { color: var(--xb-text-muted); font-size: 11px; }
.ascii-inline { color: var(--xb-text-muted); font-family: ui-monospace, Consolas, monospace; font-size: 10.5px; margin-left: 8px; }
.dir-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 26px;
  height: 18px;
  padding: 0 5px;
  border-radius: 5px;
  font-size: 10px;
  font-weight: 700;
  font-family: ui-monospace, Consolas, monospace;
}
.dir-pill.rx { color: #059669; background: rgba(16, 185, 129, 0.1); }
.dir-pill.tx { color: var(--xb-text); background: var(--xb-primary-soft); }
.dir-pill.sys { color: var(--xb-text-muted); background: transparent; font-weight: 500; }
.crc-ok { font-size: 11px; color: #059669; }
.crc-err { font-size: 11px; color: #d03050; }
.crc-none { font-size: 11px; color: var(--xb-text-muted); }
.c-len { text-align: right; font-size: 11px; color: var(--xb-text-secondary); }

.cw.dock-resizing { user-select: none; }
.dock-splitter {
  height: 10px;
  flex-shrink: 0;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--xb-surface);
  cursor: row-resize;
  z-index: 6;
}
.dock-splitter::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 4px;
  height: 1px;
  background: var(--xb-border);
}
.dock-splitter:hover::before,
.dock-splitter.active::before {
  background: var(--xb-primary-border);
}
.splitter-btn {
  position: relative;
  z-index: 1;
  width: 30px;
  height: 16px;
  border-radius: 8px;
  border: 1px solid var(--xb-border);
  background: var(--xb-surface);
  color: var(--xb-text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  transition: all 0.12s;
}
.splitter-btn:hover {
  border-color: var(--xb-primary-border);
  color: var(--xb-text);
  background: var(--xb-surface-inset);
}
.splitter-btn .n-icon { transition: transform 0.15s ease; }
.splitter-btn .n-icon.flip { transform: rotate(180deg); }
.frame-count { font-size: 11px; color: var(--xb-text-muted); white-space: nowrap; }
.auto-scroll-cb { flex-shrink: 0; white-space: nowrap; }

.raw-log { flex: 1; overflow: auto; padding: 8px 14px; font-size: 11.5px; background: var(--xb-surface); }
.raw-line { padding: 3px 0; white-space: nowrap; border-bottom: 1px solid var(--xb-border-soft); color: var(--xb-text); }
.raw-line.err { color: #d03050; }
.raw-time { color: var(--xb-text-muted); margin-right: 10px; }
.raw-dir { color: var(--xb-text-secondary); margin-right: 12px; font-weight: 600; }
.raw-sum { color: var(--xb-text-muted); }

.term-pane { flex: 1; display: flex; flex-direction: column; overflow: hidden; background: var(--xb-surface); }
.term-lines { flex: 1; overflow: auto; padding: 10px 14px; font-size: 12px; }
.term-line { white-space: pre-wrap; padding: 2px 0; }
.term-line.muted { color: var(--xb-text-muted); }
.term-input-row { display: flex; align-items: center; gap: 8px; padding: 8px 14px; border-top: 1px solid var(--xb-border); }
.term-prompt { font-weight: 700; color: var(--xb-text); }
.term-native-input { flex: 1; border: none; outline: none; background: transparent; font-size: 12px; color: var(--xb-text); }

.drawer-panel {
  width: 360px;
  flex-shrink: 0;
  border-left: 1px solid var(--xb-border);
  background: var(--xb-surface);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.tcp-clients-note { display: none; }
.slide-enter-active, .slide-leave-active { transition: width 0.2s ease, opacity 0.2s ease; }
.slide-enter-from, .slide-leave-to { opacity: 0; }

/* 4. 底部双面板 */
.bottom-dock {
  flex-shrink: 0;
  display: flex;
  background: var(--xb-surface);
  min-height: 0;
}
.dock-panel { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.send-panel { flex-shrink: 0; min-width: 0; border-right: none; }
.detail-panel { flex: 1 1 0; }
.v-splitter {
  width: 5px;
  flex-shrink: 0;
  cursor: col-resize;
  background: var(--xb-border);
  transition: background 0.15s;
}
.v-splitter:hover,
.v-splitter.active { background: var(--xb-primary); }

/* 解析与组包：寄存器分析 + 快速组包 */
.reg-toolbar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
  flex-wrap: wrap;
  padding: 4px 12px 3px;
  font-size: 11px;
  min-width: 0;
}
.rt-left, .rt-right { display: flex; align-items: center; gap: 5px; min-width: 0; flex-wrap: wrap; row-gap: 3px; }
.rt-lbl { font-size: 10.5px; color: var(--xb-text-muted); white-space: nowrap; flex-shrink: 0; }
.rt-addr { width: 66px; flex-shrink: 0; }
.rt-fmt { width: 128px; flex-shrink: 0; }
.rt-cols { width: 78px; flex-shrink: 0; }
.rt-scale { width: 52px; flex-shrink: 0; }
.reg-toolbar .rt-scale { width: 48px; }
.reg-body {
  flex: 1 1 0;
  min-height: 0;
  overflow-y: auto;
  overflow-x: auto;
  padding: 2px 12px 6px;
  display: flex;
  flex-direction: column;
}
.reg-body-list { overflow: hidden; }

.chg-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: var(--xb-text-secondary);
  background: transparent;
  border: none;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 4px;
  white-space: nowrap;
  font-family: inherit;
}
.chg-toggle:hover { background: var(--xb-surface-inset); }
.chg-toggle.off { opacity: 0.5; }
.chg-dot { display: inline-block; width: 6px; height: 6px; border-radius: 2px; background: #16a34a; flex-shrink: 0; }

.build-bar {
  flex-shrink: 0;
  height: 34px;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0 12px;
  border-top: 1px solid var(--xb-border);
  background: var(--xb-surface);
}
.qb-title { font-size: 11px; font-weight: 600; color: var(--xb-text); margin-right: 3px; white-space: nowrap; }
.qb-fc { width: 116px; flex-shrink: 0; }
.qb-hex { width: 62px; flex-shrink: 0; }
.qb-num { width: 52px; flex-shrink: 0; }
.qb-btn { margin-left: auto; flex-shrink: 0; }

.plain-detail { flex: 1 1 0; display: flex; flex-direction: column; gap: 6px; padding: 8px 12px; min-height: 0; overflow: hidden; }
.hex-dump {
  flex: 1 1 0;
  min-height: 0;
  overflow: auto;
  margin: 0;
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--xb-surface-inset);
  border: 1px solid var(--xb-border-soft);
  font-size: 11px;
  line-height: 1.55;
  color: var(--xb-text-secondary);
  white-space: pre;
}

.mw-body { display: flex; flex-direction: column; gap: 10px; }
.mw-tools { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: 11.5px; }
.mw-grid-scroll {
  max-height: 60vh;
  min-height: 120px;
  overflow: auto;
  display: flex;
  flex-direction: column;
}
.mw-grid-scroll.reg-body-list { height: min(60vh, 560px); overflow: hidden; }
/* 放大窗内格子再放大一档，方便细看 */
.mw-grid-scroll :deep(.rv-cell),
.mw-grid-scroll :deep(.rv-row-lab) { height: 32px; }
.mw-grid-scroll :deep(.rv-cell) { font-size: 14px; font-weight: 600; }
.mw-grid-scroll :deep(.rv-row-lab) { font-size: 13px; }
.mw-grid-scroll :deep(.rv-hcol),
.mw-grid-scroll :deep(.rv-corner) { height: 26px; font-size: 12px; }
.mw-foot { display: flex; justify-content: space-between; gap: 12px; font-size: 11px; color: var(--xb-text-muted); }
.mw-foot b { font-weight: 600; color: var(--xb-text); }

.panel-head {
  height: 32px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  background: var(--xb-surface-inset);
  border-bottom: 1px solid var(--xb-border);
}
.ph-left, .ph-right { display: flex; align-items: center; gap: 8px; min-width: 0; }
.panel-title { font-size: 12px; font-weight: 600; color: var(--xb-text); }
.detail-meta { font-size: 11px; color: var(--xb-text-secondary); white-space: nowrap; }
.seg-mini .seg-btn { height: 18px; font-size: 10.5px; padding: 0 6px; }
.crc-switch-label { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: var(--xb-text-secondary); cursor: pointer; white-space: nowrap; }
.unit-wrap { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; color: var(--xb-text-secondary); white-space: nowrap; }
.unit-input { width: 44px; }

.send-body { flex: 1 1 0; display: flex; flex-direction: column; padding: 6px 12px 0; min-height: 0; }
.send-editor { font-family: ui-monospace, Consolas, monospace !important; font-size: 12px !important; flex: 1; }
.send-editor :deep(.n-input__textarea-el) { font-family: ui-monospace, Consolas, monospace; font-size: 12px; line-height: 1.5; }
.preview-line {
  height: 23px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pv-label { color: var(--xb-text-muted); font-family: var(--xb-font); flex-shrink: 0; }
.pv-hex { color: #059669; font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
.pv-count { color: var(--xb-text-muted); margin-left: auto; flex-shrink: 0; }
.preview-err { color: #d03050; }

.send-foot {
  height: 40px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  gap: 8px;
}
.sf-left, .sf-right { display: flex; align-items: center; gap: 5px; min-width: 0; }
.timer-label { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--xb-text-secondary); white-space: nowrap; }
.ms-input { width: 66px; }
.ms-unit { font-size: 11px; color: var(--xb-text-muted); }
.target-select { width: 104px; flex-shrink: 0; }
.send-btn { font-weight: 600; }

/* HexViewer */
.hv-body { flex: 1 1 0; display: flex; flex-direction: column; gap: 6px; padding: 8px 12px; min-height: 0; overflow-y: auto; overflow-x: hidden; }
.hv-groups { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px 12px; width: 100%; flex-shrink: 0; }
.hv-group { display: flex; flex-direction: column; gap: 4px; }
.hv-glabel {
  font-size: 10.5px;
  color: var(--xb-text-secondary);
  text-align: center;
  white-space: nowrap;
}
.hv-glabel.crc { color: #059669; font-weight: 600; }
.hv-gcells { display: flex; gap: 3px; }
.hv-cell {
  width: 23px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  border: 1px solid var(--xb-border);
  background: var(--xb-surface-inset);
  font-size: 11px;
  font-weight: 600;
  color: var(--xb-text);
}
.hv-cell.data { background: var(--xb-surface); }
.hv-cell.crc { background: rgba(16, 185, 129, 0.1); border-color: rgba(16, 185, 129, 0.28); color: #059669; }
.hv-cell.crc-bad { background: rgba(208, 48, 80, 0.08); border-color: rgba(208, 48, 80, 0.3); color: #d03050; }
.ascii-group { flex: 1 1 120px; min-width: 0; }
.hv-ascii {
  height: 22px;
  display: flex;
  align-items: center;
  padding: 0 8px;
  border-radius: 4px;
  border: 1px dashed var(--xb-border);
  background: var(--xb-surface-inset);
  font-size: 10.5px;
  letter-spacing: 1px;
  color: var(--xb-text-secondary);
  white-space: pre;
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.decode-card {
  flex-shrink: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 14px;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--xb-surface-inset);
  border: 1px solid var(--xb-border-soft);
  overflow: hidden;
}
.decode-row { display: flex; align-items: center; gap: 6px; min-width: 0; max-width: 100%; font-size: 11px; }
.dr-label { color: var(--xb-text-muted); white-space: nowrap; flex-shrink: 0; }
.dr-value { color: var(--xb-text); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 280px; }
.hv-empty { flex: 1; display: flex; align-items: center; justify-content: center; padding: 12px 24px; font-size: 11.5px; color: var(--xb-text-muted); text-align: center; line-height: 1.6; }
.client-empty { padding: 20px 0; text-align: center; font-size: 12px; color: var(--xb-text-muted); }
.client-list { display: flex; flex-direction: column; gap: 8px; }
.client-row { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--xb-border); background: var(--xb-surface-inset); }
.cr-addr { font-size: 12px; font-weight: 600; min-width: 132px; }
.cr-note { width: 130px; }
.cr-bytes { flex: 1; font-size: 11px; color: var(--xb-text-muted); text-align: right; }

.meta-line {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 20px;
  font-size: 11px;
  padding: 0 2px;
}
.meta-summary { color: var(--xb-text); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.meta-summary.err { color: #d03050; }
.meta-crc { font-size: 10.5px; color: #059669; white-space: nowrap; flex-shrink: 0; }
.meta-crc.bad { color: #d03050; }

.tool-cols { flex: 1 1 0; min-height: 0; display: grid; grid-template-columns: 1.12fr 1fr; overflow: hidden; }
.tool-col { display: flex; flex-direction: column; gap: 7px; padding: 9px 12px; min-width: 0; overflow-y: auto; }
.tool-col:first-child { border-right: 1px solid var(--xb-border-soft); }
.tc-head { display: flex; align-items: center; justify-content: space-between; font-size: 11.5px; }
.tc-title { font-weight: 600; color: var(--xb-text); }
.mono-input { font-family: ui-monospace, Consolas, monospace; }
.mono-input :deep(.n-input__input-el) { font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; }
.tool-err { font-size: 11px; color: #d03050; }
.muted-text { font-size: 11px; color: var(--xb-text-muted); }

.endian-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
.endian-card {
  display: flex; flex-direction: row; align-items: center; justify-content: space-between; gap: 4px;
  padding: 4px 8px; border-radius: 6px; border: 1px solid var(--xb-border);
  background: var(--xb-surface-inset); cursor: pointer; font-family: inherit; transition: all 0.12s;
  min-width: 0;
}
.endian-card .el { font-size: 10px; color: var(--xb-text-muted); font-weight: 600; flex-shrink: 0; }
.endian-card .ev { font-size: 11px; font-weight: 600; color: var(--xb-text-secondary); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.endian-card.on { border-color: var(--xb-primary-border); background: var(--xb-primary-soft); }
.endian-card.on .el { color: var(--xb-text); }
.endian-card.on .ev { color: var(--xb-text); }

.scale-row { display: flex; align-items: center; gap: 5px; font-size: 11px; color: var(--xb-text-secondary); flex-wrap: wrap; }
.sr-input { width: 50px; }
.result { font-size: 11px; color: var(--xb-text-secondary); margin-left: auto; }
.result b { color: var(--xb-text); font-size: 12px; margin-left: 2px; }

.crc-box { display: flex; flex-direction: column; gap: 7px; padding: 9px 10px; border-radius: 8px; background: var(--xb-surface-inset); border: 1px solid var(--xb-border-soft); }
.crc-box-top { display: flex; align-items: center; gap: 10px; }
.crc-big { font-size: 16px; color: var(--xb-text); letter-spacing: 0.5px; white-space: nowrap; flex-shrink: 0; }
.crc-full { font-size: 10.5px; color: var(--xb-text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.cmd-body-wrap { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.cmd-add-form { display: flex; flex-direction: column; gap: 6px; padding: 8px 12px; background: var(--xb-surface-inset); border-bottom: 1px solid var(--xb-border); flex-shrink: 0; }
.caf-row { display: flex; align-items: center; gap: 6px; }
.caf-edit-bar { display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: var(--xb-text-secondary); }
.caf-edit-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cmd-list { flex: 1 1 0; overflow-y: auto; padding: 6px 10px; display: flex; flex-direction: column; gap: 4px; }
.cmd-row { display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 6px; border: 1px solid var(--xb-border-soft); background: var(--xb-surface); }
.cmd-row.editing { border-color: var(--xb-border-strong, rgba(0, 0, 0, 0.28)); background: var(--xb-surface-inset); }
.cmd-name { font-size: 11.5px; font-weight: 600; color: var(--xb-text); white-space: nowrap; max-width: 110px; overflow: hidden; text-overflow: ellipsis; flex-shrink: 0; }
.cmd-text { flex: 1; min-width: 0; font-size: 11px; color: var(--xb-text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
