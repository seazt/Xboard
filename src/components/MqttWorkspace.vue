<script setup lang="ts">
import {
  computed, nextTick, onMounted, onUnmounted, reactive, ref, watch,
  onBeforeUnmount,
} from 'vue'
import {
  NButton,
  NCheckbox,
  NDropdown,
  NEmpty,
  NIcon,
  NInput,
  NInputNumber,
  NModal,
  NPopconfirm,
  NRadioButton,
  NRadioGroup,
  NScrollbar,
  NSelect,
  NSwitch,
  NTag,
  NTooltip,
  NVirtualList,
  useMessage,
} from 'naive-ui'
import {
  AddOutline,
  ArrowDownOutline,
  AlertCircleOutline,
  CheckmarkCircleOutline,
  ChevronBackOutline,
  ChevronDownOutline,
  ChevronForwardOutline,
  ChevronUpOutline,
  CloseOutline,
  CopyOutline,
  EllipsisHorizontalOutline,
  HelpCircleOutline,
  PauseOutline,
  PlayOutline,
  SearchOutline,
  TrashOutline,

} from '@vicons/ionicons5'
import NewConnectionWizard from '@/components/NewConnectionWizard.vue'
import AiSparklesIcon from '@/components/icons/AiSparklesIcon.vue'
import { useSessionsStore, isQuotaLimitError } from '@/stores/sessions'
import { useMqttSessionsStore, type MqttSessionState, type MqttTimelineItem } from '@/stores/mqttSessions'
import { useAiDrawerStore } from '@/stores/aiDrawer'
import { defaultMqttExtras, defaultMqttPort, mqttAddressLabel, type MqttProfile } from '@/utils/mqttConfig'
import { buildMqttExplainPrompt } from '@/utils/mqttAiContext'
import {
  encodePublishPayload,
  formatByteSize,
  base64ByteLength,
  hexToBase64,
  formatClockTime,
  renderPayloadB64,
  base64PrefixPrettyHex,
  base64PrefixBytes,
  bytesToHex,
  type MqttQos,
} from '@/utils/mqttProtocol'
import type { ConnDraft } from '@/utils/connectionKinds'

const props = withDefaults(
  defineProps<{
    profileId: string
    embedded?: boolean
    active?: boolean
  }>(),
  { embedded: false, active: true },
)

const emit = defineEmits<{
  openFullscreen: [profileId: string]
}>()

const sessions = useSessionsStore()
const mqtt = useMqttSessionsStore()
const aiDrawer = useAiDrawerStore()
const message = useMessage()

const showWizard = ref(false)
const wizardEditing = ref<ConnDraft | null>(null)

const subModalError = ref('')
const subSearch = ref('')

const SUB_COLLAPSE_KEY = 'xb-mqtt-sub-collapsed'
const SUB_WIDTH_KEY = 'xb-mqtt-sub-width'
const PUB_EXPAND_KEY = 'xb-mqtt-pub-expanded'
const subCollapsed = ref(localStorage.getItem(SUB_COLLAPSE_KEY) === '1')
const pubExpanded = ref(localStorage.getItem(PUB_EXPAND_KEY) === '1')

function toggleSubCollapsed() {
  subCollapsed.value = !subCollapsed.value
  localStorage.setItem(SUB_COLLAPSE_KEY, subCollapsed.value ? '1' : '0')
}

const storedSubWidth = Number(localStorage.getItem(SUB_WIDTH_KEY))
const subWidth = ref(Number.isFinite(storedSubWidth) && storedSubWidth >= 160 && storedSubWidth <= 480 ? storedSubWidth : 200)
const subResizing = ref(false)
let subMove: ((ev: MouseEvent) => void) | null = null
let subUp: (() => void) | null = null

function stopSubResize() {
  if (!subResizing.value) return
  if (subMove) window.removeEventListener('mousemove', subMove)
  if (subUp) window.removeEventListener('mouseup', subUp)
  subMove = null
  subUp = null
  localStorage.setItem(SUB_WIDTH_KEY, String(subWidth.value))
  subResizing.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

function startSubResize(e: MouseEvent) {
  e.preventDefault()
  e.stopPropagation()
  const startX = e.clientX
  const startW = subWidth.value
  subResizing.value = true
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  subMove = (ev: MouseEvent) => {
    subWidth.value = Math.min(480, Math.max(160, startW + (ev.clientX - startX)))
  }
  subUp = () => stopSubResize()
  window.addEventListener('mousemove', subMove)
  window.addEventListener('mouseup', subUp)
}

onUnmounted(() => stopSubResize())

function togglePubExpanded() {
  pubExpanded.value = !pubExpanded.value
  localStorage.setItem(PUB_EXPAND_KEY, pubExpanded.value ? '1' : '0')
}

const showSubManage = ref(false)
const manageSubTopic = ref('')
const manageSubQos = ref<MqttQos>(0)

const hexFlag = reactive<Record<string, boolean>>({})
const expandedMsgs = reactive<Record<string, boolean>>({})
const viewMode = ref<'card' | 'compact'>(localStorage.getItem('xb-mqtt-view-mode') === 'compact' ? 'compact' : 'card')
const expandedCompact = reactive<Record<string, boolean>>({})
const compactListRef = ref<InstanceType<typeof NVirtualList> | null>(null)
const cardListRef = ref<InstanceType<typeof NVirtualList> | null>(null)
const stickBottom = ref(true)
const hasNewBelow = ref(false)


const activeProfile = computed<MqttProfile | undefined>(() => sessions.getMqttProfile(props.profileId))
const activeSession = computed<MqttSessionState | null>(() => mqtt.states[props.profileId] || null)

const nowTick = ref(Date.now())
let durationTimer: number | null = null

function durationLabel(connectedAt: number | null): string {
  if (!connectedAt) return ''
  const secs = Math.max(0, Math.floor((nowTick.value - connectedAt) / 1000))
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(secs / 3600))}:${pad(Math.floor((secs % 3600) / 60))}:${pad(secs % 60)}`
}

const qosOptions = [
  { label: 'QoS 0', value: 0 },
  { label: 'QoS 1', value: 1 },
  { label: 'QoS 2', value: 2 },
]

const subModalQosOptions = [
  { label: 'QoS 0 · 最多一次', value: 0 },
  { label: 'QoS 1 · 至少一次', value: 1 },
  { label: 'QoS 2 · 恰好一次', value: 2 },
]

interface RenderInfo {
  text: string
  label: string
  isJson: boolean
  previewText: string
  compactPreview: string
  isLong: boolean
  sizeText: string
  hexPreview: string
}
const renderCache = new Map<string, RenderInfo>()
const HEX_PREVIEW_BYTES = 256
const TEXT_PREVIEW_BYTES = 4096

function modeKeyFor(item: MqttTimelineItem) {
  return hexFlag[item.id] ? 'hex' : activeSession.value?.displayMode || 'auto'
}

// 兼容热更新保留的旧时间线对象（旧版只有 hex，没有 b64/size），就地补齐避免 NaN KB / 空预览
function ensureItemShape(item: MqttTimelineItem) {
  const raw = item as unknown as { b64?: string; size?: number; hex?: string }
  if (typeof raw.b64 !== "string") {
    raw.b64 = typeof raw.hex === "string" && raw.hex ? hexToBase64(raw.hex) : ""
  }
  const realSize = raw.b64 ? base64ByteLength(raw.b64) : 0
  if (raw.size !== realSize) raw.size = realSize
}

// 轻量预览：只为折叠态展示解码前 4KB，超大报文不触发全量解码
function renderInfoOf(item: MqttTimelineItem): RenderInfo {
  ensureItemShape(item)
  const mode = modeKeyFor(item)
  const key = `${item.id}:${item.b64.length}:${item.size}:${mode}`
  let hit = renderCache.get(key)
  if (hit) return hit
  const isHex = mode === 'hex'
  let previewText = ''
  if (item.size > 0) {
    if (isHex) {
      previewText = base64PrefixPrettyHex(item.b64, HEX_PREVIEW_BYTES)
    } else {
      previewText = new TextDecoder('utf-8', { fatal: false }).decode(base64PrefixBytes(item.b64, TEXT_PREVIEW_BYTES)).replace(/\s+/g, ' ').trim()
    }
  }
  const fullSmall = item.size <= 2048 ? renderPayloadB64(item.b64, mode, item.size) : null
  const hexPreview = isHex && item.size > HEX_PREVIEW_BYTES ? base64PrefixPrettyHex(item.b64, HEX_PREVIEW_BYTES) : ''
  const isLong = item.size > 2048 ? true : fullSmall ? (fullSmall.text.length > 1200 || fullSmall.text.split('\n').length > 6) : false
  const flatFull = fullSmall ? fullSmall.text.replace(/\s+/g, ' ').trim() : ''
  let cp = ''
  if (item.size > 0) {
    if (mode === 'base64') cp = item.b64.length > 220 ? item.b64.slice(0, 220) + '…' : item.b64
    else if (isHex) cp = previewText.slice(0, 220)
    else {
      const src = fullSmall ? flatFull : previewText
      cp = src.length > 220 ? src.slice(0, 220) + '…' : src
    }
  }
  hit = {
    text: fullSmall ? fullSmall.text : previewText,
    label: fullSmall ? fullSmall.label : isHex ? 'Hex' : mode === 'base64' ? 'Base64' : mode === 'json' ? 'JSON' : '文本',
    isJson: fullSmall ? fullSmall.isJson : false,
    previewText,
    compactPreview: cp,
    isLong,
    sizeText: formatByteSize(item.size),
    hexPreview,
  }
  if (renderCache.size >= 6000) {
    // 先进先出淘汰一半，避免整表 clear 后下一帧集体重算
    let n = 0
    for (const k of renderCache.keys()) {
      renderCache.delete(k)
      if (++n >= 3000) break
    }
  }
  renderCache.set(key, hit)
  return hit
}

// 完整内容（展开 / 复制 / 搜索时使用，带缓存）
function renderedOf(item: MqttTimelineItem) {
  ensureItemShape(item)
  const mode = modeKeyFor(item)
  const key = `full:${item.id}:${item.b64.length}:${item.size}:${mode}`
  let full = renderCache.get(key) as (RenderInfo | undefined)
  if (!full) {
    const r = renderPayloadB64(item.b64, mode, item.size)
    full = {
      ...r,
      previewText: r.text,
      compactPreview: '',
      isLong: true,
      sizeText: formatByteSize(item.size),
      hexPreview: '',
    }
    renderCache.set(key, full)
  }
  return full
}

function isLongMsg(item: MqttTimelineItem) {
  return renderInfoOf(item).isLong
}

function bodyTextOf(item: MqttTimelineItem) {
  ensureItemShape(item)
  if (expandedMsgs[item.id]) return renderedOf(item).text
  const mode = modeKeyFor(item)
  const info = renderInfoOf(item)
  if (mode === 'base64') {
    const t = item.b64 || ''
    return t.length > 1200 ? `${t.slice(0, 1200)} …` : t
  }
  if (mode === 'hex') {
    if (item.size <= HEX_PREVIEW_BYTES) return info.text
    return `${info.hexPreview}\n…（仅预览前 ${HEX_PREVIEW_BYTES} B，共 ${info.sizeText}）`
  }
  // 小报文直接用完整格式化文本交给 CSS 6 行折叠；大报文只展示 4KB 预览片段
  if (item.size <= 2048) return info.text
  const rawSlice = new TextDecoder('utf-8', { fatal: false }).decode(base64PrefixBytes(item.b64, 1500))
  return `${rawSlice} …\n（仅预览片段，共 ${info.sizeText}，点击「展开」查看完整报文）`
}

function toggleExpandMsg(item: MqttTimelineItem) {
  expandedMsgs[item.id] = !expandedMsgs[item.id]
}

const compactListItems = computed<Record<string, any>[]>(() => displayedTimeline.value as unknown as Record<string, any>[])

function compactPreviewOf(item: MqttTimelineItem) {
  ensureItemShape(item)
  if (!item.b64) return item.kind === 'sys' ? item.text || '' : '(空负载)'
  return renderInfoOf(item).compactPreview
}

function compactDetailText(item: MqttTimelineItem) {
  return renderedOf(item).text
}

function payloadLabelOf(item: MqttTimelineItem) {
  return renderInfoOf(item).label
}

function toggleCompactExpand(item: MqttTimelineItem) {
  expandedCompact[item.id] = !expandedCompact[item.id]
}

watch(viewMode, (m) => {
  localStorage.setItem('xb-mqtt-view-mode', m)
  stickBottom.value = true
  hasNewBelow.value = false
  backToBottom()
})

function matchedChildTopics(s: MqttSessionState, subFilter: string) {
  const all = mqtt.childTopicsOf(s, subFilter)
  const q = subSearch.value.trim().toLowerCase()
  if (!q) return all
  return all.filter((c) => c.topic.toLowerCase().includes(q) || subFilter.toLowerCase().includes(q))
}

function childPreviewRows(s: MqttSessionState, subFilter: string) {
  const limit = subSearch.value.trim() ? 50 : 20
  return matchedChildTopics(s, subFilter).slice(0, limit)
}

function childHiddenCount(s: MqttSessionState, subFilter: string) {
  return Math.max(0, matchedChildTopics(s, subFilter).length - childPreviewRows(s, subFilter).length)
}

function isSubExpanded(s: MqttSessionState, topic: string) {
  return Boolean(s.expandedSubs[topic]) || Boolean(subSearch.value.trim())
}

function shortChildLabel(subFilter: string, childTopic: string): string {
  // 去掉订阅过滤器的固定 # 前缀，只展示相对新增的路径部分
  const base = subFilter.endsWith('#') ? subFilter.slice(0, -1).replace(/\/+$/, '') : ''
  if (base && (childTopic === base || childTopic.startsWith(base + '/'))) {
    const suffix = childTopic.slice(base.length).replace(/^\/+/, '')
    if (suffix) return suffix
  }
  // 其他情况去掉公共前缀层级，保留不同部分
  const baseParts = subFilter.split('/').filter(Boolean)
  const childParts = childTopic.split('/').filter(Boolean)
  let i = 0
  while (i < baseParts.length && i < childParts.length - 1 && baseParts[i] === childParts[i]) i++
  const tail = childParts.slice(i).join('/')
  return tail || childTopic
}

function visibleSubsFor(s: MqttSessionState) {
  const q = subSearch.value.trim().toLowerCase()
  return s.subs.filter((sub) => {
    if (!q) return true
    if (sub.topic.toLowerCase().includes(q)) return true
    return mqtt.childTopicsOf(s, sub.topic).some((c) => c.topic.toLowerCase().includes(q))
  })
}

const visibleTimeline = computed(() => {
  const s = activeSession.value
  if (!s) return []
  const q = s.streamQuery.trim().toLowerCase()
  const upperSeq = s.paused ? s.pausedMaxSeq : Number.MAX_SAFE_INTEGER
  const pred = mqtt.sessionByProfileFilter(s)
  const source = q ? s.timeline : s.timeline.filter((item) => item.kind === 'sys' || pred(item))
  if (!q) return source.filter((item) => item.seq <= upperSeq)
  return s.timeline.filter((item) => {
    if (item.seq > upperSeq) return false
    if (item.kind === 'sys') {
      return (item.text || '').toLowerCase().includes(q)
    }
    if (!pred(item)) return false
    return item.topic.toLowerCase().includes(q) || renderedOf(item).text.toLowerCase().includes(q)
  })
})

// 非激活标签冻结消息流 DOM 刷新，切回时一次性同步，后台消息照常累计
const displayedTimeline = ref<MqttTimelineItem[]>([])
watch(
  [visibleTimeline, () => props.active, () => activeSession.value?.displayMode],
  () => {
    if (props.active) displayedTimeline.value = visibleTimeline.value
  },
  { immediate: true },
)

const displayCountLabel = computed(() => {
  const total = activeSession.value?.timeline.length || 0
  const shown = displayedTimeline.value.length
  return shown === total ? `共 ${total} 条` : `显示 ${shown} / 共 ${total} 条`
})

const recvSentTotal = computed(() => {
  const s = activeSession.value
  if (!s) return 0
  return s.timeline.filter((i) => i.kind !== 'sys').length
})

function selectSub(s: MqttSessionState, topic: string) {
  if (s.filterKey === `sub:${topic}`) {
    s.filterKey = 'all'
  } else {
    s.filterKey = `sub:${topic}`
  }
  s.expandedSubs[topic] = true
}

function selectExactTopic(s: MqttSessionState, parentSub: string, topic: string) {
  if (s.filterKey === `exact:${topic}`) {
    s.filterKey = `sub:${parentSub}`
  } else {
    s.filterKey = `exact:${topic}`
  }
}

function toggleExpand(s: MqttSessionState, topic: string) {
  s.expandedSubs[topic] = !s.expandedSubs[topic]
}

function openSubscribeModal(prefill?: string) {
  if (!activeSession.value) return
  if (prefill !== undefined) manageSubTopic.value = prefill
  subModalError.value = ''
  showSubManage.value = true
}

function openAddInManage() {
  if (!activeSession.value) return
  const topic = manageSubTopic.value.trim()
  if (!topic) {
    subModalError.value = '请输入主题过滤器'
    return
  }
  const err = mqtt.subscribeTopic(activeSession.value.profileId, topic, manageSubQos.value)
  if (err) {
    subModalError.value = err
    return
  }
  manageSubTopic.value = ''
  subModalError.value = ''
  message.success('已添加订阅')
}

function openEditProfile(p: MqttProfile) {
  wizardEditing.value = {
    id: p.id,
    engine: 'mysql',
    kindId: 'mqtt',
    group: 'protocol',
    name: p.name,
    host: p.host,
    port: p.port,
    username: p.username,
    password: p.password,
    savePassword: true,
    mqtt: { ...p.mqtt },
  }
  showWizard.value = true
}

const moreMenuOptions = computed(() => {
  const list = [{ label: '编辑连接配置', key: 'edit' }]
  if (props.embedded) list.push({ label: '在 MQTT 页面打开', key: 'fullscreen' })
  return list
})

function onMoreSelect(key: string | number) {
  if (!activeProfile.value) return
  if (key === 'edit') openEditProfile(activeProfile.value)
  else if (key === 'fullscreen') emit('openFullscreen', activeProfile.value.id)
}

async function onWizardSave(draft: ConnDraft) {
  try {
    const mqttCfg = draft.mqtt || defaultMqttExtras()
    await sessions.saveMqttProfileFromView({
      id: draft.id,
      name: draft.name,
      host: draft.host,
      port: draft.port || defaultMqttPort(mqttCfg.protocol),
      username: draft.username || '',
      password: draft.password || '',
      mqtt: mqttCfg,
    })
    showWizard.value = false
    wizardEditing.value = null
    message.success('已保存 MQTT 连接修改')
  } catch (e) {
    if (isQuotaLimitError(e)) return
    message.error(String(e))
  }
}

function doPublish() {
  const s = activeSession.value
  if (!s) return
  const err = mqtt.publishMessage(s.profileId)
  if (err) message.warning(err)
}

function formatJsonEditor() {
  const s = activeSession.value
  if (!s) return
  try {
    const parsed = JSON.parse(s.pubText)
    s.pubText = JSON.stringify(parsed, null, 2)
    s.pubFormat = 'json'
    message.success('JSON 已格式化')
  } catch {
    message.warning('当前内容不是合法的 JSON，无法格式化')
  }
}

const payloadBytesPreview = computed(() => {
  const s = activeSession.value
  if (!s) return 0
  const enc = encodePublishPayload(s.pubText, s.pubFormat)
  if (!enc.ok) return 0
  return enc.hex.length / 2
})

const payloadValidation = computed<{ ok: boolean; text: string } | null>(() => {
  const s = activeSession.value
  if (!s) return null
  if (s.pubFormat === 'text') return null
  const enc = encodePublishPayload(s.pubText, s.pubFormat)
  if (enc.ok) {
    if (s.pubFormat === 'json') return { ok: true, text: 'JSON 格式校验通过 ✓' }
    return { ok: true, text: `${s.pubFormat.toUpperCase()} 格式有效 · ${formatByteSize(payloadBytesPreview.value)}` }
  }
  return { ok: false, text: enc.error }
})

function onTimerSwitch(on: boolean) {
  const s = activeSession.value
  if (!s) return
  mqtt.setPublishTimer(s.profileId, on, s.pubIntervalMs)
  if (on) message.success(`定时发布已开启（每 ${s.pubIntervalMs} ms 发送一次，再次切换即可关闭）`, { duration: 2600 })
}

function onIntervalChange(val: number | null) {
  const s = activeSession.value
  if (!s || val == null) return
  if (s.pubTimerOn) mqtt.setPublishTimer(s.profileId, true, val)
}

const historyMenuOptions = computed(() => {
  const s = activeSession.value
  if (!s) return []
  return s.pubHistory.map((h, idx) => ({
    key: String(idx),
    label: `${h.topic}  |  ${h.text.replace(/\s+/g, ' ').slice(0, 44)}`,
  }))
})

function onHistorySelect(key: string | number) {
  const s = activeSession.value
  if (!s) return
  const h = s.pubHistory[Number(key)]
  if (!h) return
  s.pubTopic = h.topic
  s.pubText = h.text
  s.pubFormat = h.format
  s.pubQos = h.qos
  s.pubRetain = h.retain
  message.success('已载入历史发布内容')
}

async function copyMsg(item: MqttTimelineItem) {
  const text = renderedOf(item).text
  try {
    await navigator.clipboard.writeText(text)
    message.success('已复制消息内容')
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    document.body.removeChild(ta)
    message.success('已复制消息内容')
  }
}

function toggleHexView(item: MqttTimelineItem) {
  hexFlag[item.id] = !hexFlag[item.id]
}

function askAiExplain(item: MqttTimelineItem) {
  if (!item.topic && !item.b64 && !item.text) {
    message.info('系统事件没有可解读的报文内容')
    return
  }
  aiDrawer.requestPrompt('mqtt', buildMqttExplainPrompt(item), true)
}

function republish(item: MqttTimelineItem) {
  const s = activeSession.value
  if (!s || !item.topic) return
  const hexStr = bytesToHex(base64PrefixBytes(item.b64, Math.max(0, item.size)))
  const err = mqtt.publishMessage(s.profileId, {
    topic: item.topic,
    text: hexStr,
    format: 'hex',
    qos: item.qos,
    retain: item.retain,
  })
  if (err) message.warning(err)
  else message.success('已重发该消息')
}

function publishTopicOptions() {
  const s = activeSession.value
  if (!s) return []
  const set = new Set<string>([s.pubTopic])
  for (const sub of s.subs) {
    if (!/[+#]/.test(sub.topic)) set.add(sub.topic)
    for (const c of mqtt.childTopicsOf(s, sub.topic)) set.add(c.topic)
  }
  for (const h of s.pubHistory) set.add(h.topic)
  return [...set].filter(Boolean).map((t) => ({ label: t, value: t }))
}

function scrollStreamToBottom() {
  nextTick(() => {
    try {
      const listRef = viewMode.value === 'compact' ? compactListRef.value : cardListRef.value
      listRef?.scrollTo({ position: 'bottom' })
    } catch {
      // scrollbar may not be ready
    }
  })
}

function onStreamScroll(e: Event) {
  const el = e.target as HTMLElement | null
  if (!el || typeof el.scrollHeight !== 'number') return
  const dist = el.scrollHeight - el.scrollTop - el.clientHeight
  const near = dist < 80
  if (near && !stickBottom.value) hasNewBelow.value = false
  stickBottom.value = near
}

function backToBottom() {
  stickBottom.value = true
  hasNewBelow.value = false
  scrollStreamToBottom()
}

watch(
  () => activeSession.value?.timeline[activeSession.value.timeline.length - 1]?.seq,
  () => {
    const s = activeSession.value
    if (!props.active || !s || s.paused) return
    if (stickBottom.value) {
      nextTick(() => {
        if (!props.active || s.status !== 'connected' || s.paused || !stickBottom.value) return
        try {
          const listRef = viewMode.value === 'compact' ? compactListRef.value : cardListRef.value
          listRef?.scrollTo({ position: 'bottom' })
        } catch {
          // scrollbar may not be ready
        }
      })
    } else {
      hasNewBelow.value = true
    }
  },
)

watch(
  () => [activeSession.value?.profileId, activeSession.value?.filterKey],
  () => {
    stickBottom.value = true
    hasNewBelow.value = false
    backToBottom()
  },
)

// 搜索输入 200ms 防抖，避免每敲一个字全量过滤正文
const streamQueryInput = ref(activeSession.value?.streamQuery || '')
let streamQueryTimer: number | null = null
watch(
  () => activeSession.value?.profileId,
  () => {
    if (streamQueryTimer != null) window.clearTimeout(streamQueryTimer)
    streamQueryInput.value = activeSession.value?.streamQuery || ''
  },
)
watch(streamQueryInput, (v) => {
  if (streamQueryTimer != null) window.clearTimeout(streamQueryTimer)
  streamQueryTimer = window.setTimeout(() => {
    const s = activeSession.value
    if (s && s.streamQuery !== v) s.streamQuery = v
  }, 200)
})
onBeforeUnmount(() => {
  if (streamQueryTimer != null) window.clearTimeout(streamQueryTimer)
})

onMounted(() => {
  mqtt.ensureSession(props.profileId)
  durationTimer = window.setInterval(() => {
    nowTick.value = Date.now()
  }, 1000)
})

onUnmounted(() => {
  if (durationTimer != null) window.clearInterval(durationTimer)
})
</script>

<template>
  <div class="mqtt-workspace" :class="{ embedded }">
    <template v-if="activeProfile && activeSession">
      <!-- 连接信息工具栏（紧凑单行） -->
      <div class="mqtt-conn-bar">
        <div class="conn-bar-left">
          <span class="status-dot-inline lg" :class="activeSession.status" />
          <strong class="conn-title-name">{{ activeProfile.name }}</strong>
          <span class="addr-text">{{ mqttAddressLabel(activeProfile) }}</span>
          <NTag size="tiny" :bordered="false" class="ver-tag">MQTT {{ activeProfile.mqtt.version }}</NTag>
          <NTag
            v-if="activeSession.status !== 'connected'"
            size="tiny"
            :bordered="false"
            :type="activeSession.status === 'connecting' ? 'warning' : 'default'"
          >
            {{ activeSession.status === 'connecting' ? '连接中…' : '未连接' }}
          </NTag>
          <span v-else class="conn-duration">已连接 {{ durationLabel(activeSession.connectedAt) }}</span>
        </div>
        <div class="conn-bar-right">
          <NButton size="small" secondary @click="showSubManage = true">订阅管理</NButton>
          <NDropdown
            trigger="click"
            placement="bottom-end"
            to="body"
            :options="moreMenuOptions"
            @select="onMoreSelect"
          >
            <NButton size="small" quaternary title="更多操作">
              <template #icon><NIcon><EllipsisHorizontalOutline /></NIcon></template>
            </NButton>
          </NDropdown>
          <NButton
            v-if="activeSession.status === 'disconnected'"
            size="small"
            type="primary"
            @click="mqtt.connectSession(activeProfile.id)"
          >
            连接
          </NButton>
          <NButton v-else size="small" type="error" ghost @click="mqtt.closeSession(activeProfile.id)">
            {{ activeSession.status === 'connecting' ? '取消连接' : '断开连接' }}
          </NButton>
        </div>
      </div>

      <!-- 主体：订阅树 + 消息流与发布 -->
      <div class="mqtt-body">
        <aside
        class="sub-side"
        :class="{ collapsed: subCollapsed, dragging: subResizing }"
        :style="subCollapsed ? undefined : { width: `${subWidth}px` }"
      >
          <div v-if="subCollapsed" class="sub-rail">
            <NTooltip trigger="hover" placement="right" to="body">
              <template #trigger>
                <NButton size="tiny" quaternary @click="toggleSubCollapsed">
                  <template #icon><NIcon><ChevronForwardOutline /></NIcon></template>
                </NButton>
              </template>
              展开主题订阅栏
            </NTooltip>
            <NTooltip trigger="hover" placement="right" to="body">
              <template #trigger>
                <NButton size="tiny" quaternary type="primary" @click="openSubscribeModal()">
                  <template #icon><NIcon><AddOutline /></NIcon></template>
                </NButton>
              </template>
              新增订阅主题
            </NTooltip>
            <span class="rail-count">{{ activeSession.subs.length }}</span>
          </div>
          <template v-else>
          <div class="sub-side-head">
            <div class="sub-title">
              主题订阅 <span class="sub-count-muted">{{ activeSession.subs.length }}</span>
              <NTooltip trigger="hover" placement="bottom-start" to="body" :delay="150">
                <template #trigger>
                  <NIcon class="sub-help-icon" :size="14"><HelpCircleOutline /></NIcon>
                </template>
                <div class="sub-tip-pop">
                  <div>点击主题只看对应消息，再次点击取消过滤</div>
                  <div>通配符 <code>+</code> 匹配单层，如 <code>device/+/temp</code></div>
                  <div>通配符 <code>#</code> 匹配多层，如 <code>device/#</code></div>
                </div>
              </NTooltip>
            </div>
            <div class="sub-head-actions">
              <NButton size="tiny" type="primary" @click="openSubscribeModal()">
                <template #icon><NIcon><AddOutline /></NIcon></template>
                订阅
              </NButton>
              <NButton size="tiny" quaternary title="收起订阅栏" @click="toggleSubCollapsed">
                <template #icon><NIcon><ChevronBackOutline /></NIcon></template>
              </NButton>
            </div>
          </div>
          <div v-if="activeSession.subs.length > 1" class="sub-search-wrap">
            <NInput v-model:value="subSearch" size="small" placeholder="搜索主题…" clearable>
              <template #prefix><NIcon><SearchOutline /></NIcon></template>
            </NInput>
          </div>

          <NScrollbar class="sub-tree-scroll">
            <div class="sub-tree-inner">
              <div
                class="sub-all-row"
                :class="{ active: activeSession.filterKey === 'all' }"
                @click="activeSession.filterKey = 'all'"
              >
                <span class="sub-all-label">全部消息</span>
                <span class="sub-count-pill neutral">{{ recvSentTotal }}</span>
              </div>

              <div v-for="sub in visibleSubsFor(activeSession)" :key="sub.topic" class="sub-node">
                <div
                  class="sub-row"
                  :class="{ active: activeSession.filterKey === `sub:${sub.topic}` }"
                  @click="selectSub(activeSession, sub.topic)"
                >
                  <NIcon
                    class="sub-chevron"
                    :size="14"
                    @click.stop="toggleExpand(activeSession, sub.topic)"
                  >
                    <ChevronDownOutline v-if="isSubExpanded(activeSession, sub.topic)" />
                    <ChevronForwardOutline v-else />
                  </NIcon>
                  <NTooltip trigger="hover" placement="top" to="body" :delay="450">
                    <template #trigger>
                      <span class="sub-topic-text">{{ sub.topic }}</span>
                    </template>
                    {{ sub.topic }}
                  </NTooltip>
                  <span class="qos-mini">Q{{ sub.qos }}</span>
                  <span class="sub-count-pill">{{ mqtt.messageCountForFilter(activeSession, `sub:${sub.topic}`) }}</span>
                  <button
                    class="sub-remove-btn"
                    type="button"
                    title="取消订阅"
                    @click.stop="mqtt.unsubscribeTopic(activeSession.profileId, sub.topic)"
                  >
                    <NIcon :size="12"><CloseOutline /></NIcon>
                  </button>
                </div>
                <template v-if="isSubExpanded(activeSession, sub.topic)">
                  <div
                    v-for="child in childPreviewRows(activeSession, sub.topic)"
                    :key="`${sub.topic}::${child.topic}`"
                    class="sub-child-row"
                    :class="{ active: activeSession.filterKey === `exact:${child.topic}` }"
                    :title="child.topic"
                    @click="selectExactTopic(activeSession, sub.topic, child.topic)"
                  >
                    <span class="child-dot" />
                    <span class="child-topic-label">{{ shortChildLabel(sub.topic, child.topic) }}</span>
                    <span class="child-count">{{ child.count }}</span>
                  </div>
                  <div v-if="childHiddenCount(activeSession, sub.topic) > 0" class="sub-child-more">
                    还有 {{ childHiddenCount(activeSession, sub.topic) }} 个子主题，输入关键词可筛选查找
                  </div>
                  <div
                    v-if="!mqtt.childTopicsOf(activeSession, sub.topic).length"
                    class="sub-child-empty"
                  >
                    暂无匹配消息，等待推送…
                  </div>
                </template>
              </div>

              <NEmpty
                v-if="!activeSession.subs.length"
                size="small"
                description="还没有订阅主题"
                style="margin: 26px 0 12px"
              >
                <template #extra>
                  <NButton size="tiny" type="primary" @click="openSubscribeModal('#')">订阅全部主题 #</NButton>
                </template>
              </NEmpty>
            </div>
          </NScrollbar>
          </template>
        </aside>

        <div
          v-if="!subCollapsed"
          class="sub-resizer"
          :class="{ active: subResizing }"
          title="拖动调整主题订阅栏宽度"
          @mousedown.prevent="startSubResize"
        />

        <section class="msg-column">
          <div class="stream-toolbar">
            <NInput
              v-model:value="streamQueryInput"
              size="small"
              placeholder="过滤 Topic 或消息…"
              clearable
              class="stream-filter-input"
            >
              <template #prefix><NIcon><SearchOutline /></NIcon></template>
            </NInput>
            <NRadioGroup v-model:value="activeSession.displayMode" size="small" class="fmt-group">
              <NRadioButton value="auto">自动</NRadioButton>
              <NRadioButton value="json">JSON</NRadioButton>
              <NRadioButton value="text">文本</NRadioButton>
              <NRadioButton value="hex">Hex</NRadioButton>
              <NRadioButton value="base64">Base64</NRadioButton>
            </NRadioGroup>
            <div class="toolbar-divider" />
            <NRadioGroup v-model:value="viewMode" size="small" class="view-mode-group">
              <NRadioButton value="card">卡片</NRadioButton>
              <NRadioButton value="compact">紧凑</NRadioButton>
            </NRadioGroup>
            <div class="toolbar-spacer" />
            <span class="stream-count-text" title="当前显示条数 / 时间线总条数（受主题筛选、搜索与暂停影响）">
              {{ displayCountLabel }}
            </span>
            <NTooltip trigger="hover" placement="bottom" to="body">
              <template #trigger>
                <NButton
                  size="small"
                  quaternary
                  :secondary="activeSession.paused"
                  :type="activeSession.paused ? 'warning' : 'default'"
                  @click="mqtt.togglePause(activeSession.profileId)"
                >
                  <template #icon>
                    <NIcon><PlayOutline v-if="activeSession.paused" /><PauseOutline v-else /></NIcon>
                  </template>
                </NButton>
              </template>
              {{ activeSession.paused ? '继续滚动显示' : '暂停滚动（后台仍收消息）' }}
            </NTooltip>
            <NPopconfirm placement="bottom-end" positive-text="清空" negative-text="取消" @positive-click="mqtt.clearTimeline(activeSession.profileId)">
              <template #trigger>
                <NButton size="small" quaternary title="清空消息流">
                  <template #icon><NIcon><TrashOutline /></NIcon></template>
                </NButton>
              </template>
              确认清空当前会话的消息流记录？（不影响订阅列表）
            </NPopconfirm>
          </div>

          <div class="stream-body-wrap">
            <div
              v-if="activeSession.paused"
              class="pause-banner"
              role="button"
              title="点击恢复实时显示"
              @click="mqtt.togglePause(activeSession.profileId)"
            >
              已暂停显示，后台仍在接收（已暂存 {{ activeSession.pausedPendingCount }} 条）· 点击恢复
            </div>
            <NVirtualList
              v-if="viewMode === 'card'"
              :key="`card-${activeSession.displayMode}`"
              ref="cardListRef"
              class="stream-scroll card-virtual-list"
              :items="compactListItems"
              :item-size="150"
              :item-resizable="true"
              key-field="id"
              :padding-top="12"
              :padding-bottom="16"
              @scroll="onStreamScroll"
            >
              <template #default="{ item }">
              <div class="card-virt-cell">
                <div v-if="item.kind === 'sys'" class="sys-pill-row">
                  <span class="sys-pill">{{ item.text }}</span>
                </div>
                <div v-else class="msg-row" :class="item.kind">
                  <div class="msg-bubble" :class="item.kind">
                    <div class="msg-head">
                      <span class="msg-dir" :class="item.kind">{{ item.kind === 'recv' ? '← 收到' : '→ 发布' }}</span>
                      <NTooltip trigger="hover" placement="top" to="body">
                        <template #trigger>
                          <span class="msg-topic">{{ item.topic }}</span>
                        </template>
                        {{ item.topic }}
                      </NTooltip>
                      <NTag size="tiny" :bordered="false" class="msg-qos-tag">QoS {{ item.qos }}</NTag>
                      <NTag v-if="item.retain" size="tiny" type="warning" :bordered="false">Retain</NTag>
                      <span class="msg-time">{{ formatClockTime(item.time) }}</span>
                    </div>
                    <pre class="msg-body" :class="{ clamped: !expandedMsgs[item.id] && isLongMsg(item) }">{{ bodyTextOf(item) }}</pre>
                    <div class="msg-foot">
                      <span class="msg-meta-left">
                        {{ payloadLabelOf(item) }} · {{ formatByteSize(item.size) }}
                        <template v-if="item.kind === 'sent'"> · 已发送至 Broker</template>
                      </span>
                      <span class="msg-actions">
                        <NButton v-if="item.kind === 'sent'" text size="tiny" type="primary" @click="republish(item)">重发</NButton>
                        <NButton v-if="isLongMsg(item)" text size="tiny" type="primary" @click="toggleExpandMsg(item)">{{ expandedMsgs[item.id] ? '收起' : '展开' }}</NButton>
                        <NButton text size="tiny" @click="toggleHexView(item)">{{ hexFlag[item.id] ? '原文' : 'Hex' }}</NButton>
                        <NButton text size="tiny" type="primary" @click="askAiExplain(item)">
                          <template #icon><NIcon :size="12"><AiSparklesIcon /></NIcon></template>
                          AI 解读
                        </NButton>
                        <NButton text size="tiny" @click="copyMsg(item)">
                          <template #icon><NIcon :size="12"><CopyOutline /></NIcon></template>
                          复制
                        </NButton>
                      </span>
                    </div>
                  </div>
                </div>
              </div>
              </template>
            </NVirtualList>
            <div v-else-if="viewMode === 'compact'" class="compact-list-wrap">
              <NVirtualList
                v-if="compactListItems.length"
                ref="compactListRef"
                class="compact-virtual-list"
                :items="compactListItems"
                :item-size="33"
                :item-resizable="true"
                key-field="id"
                :padding-top="4"
                :padding-bottom="8"
                @scroll="onStreamScroll"
              >
                <template #default="{ item, index }">
                  <div class="compact-item-wrap">
                    <div v-if="item.kind === 'sys'" class="compact-sys-row">
                      <span>{{ item.text }}</span>
                    </div>
                    <template v-else>
                      <div
                        class="compact-row"
                        :class="{ zebra: index % 2 === 1, selected: expandedCompact[item.id] }"
                        @click="toggleCompactExpand(item)"
                      >
                        <span class="compact-time">{{ formatClockTime(item.time) }}</span>
                        <span class="compact-dir" :class="item.kind">{{ item.kind === 'recv' ? '收' : '发' }}</span>
                        <span class="compact-topic" :title="item.topic">{{ item.topic }}</span>
                        <span class="compact-preview" :title="hexFlag[item.id] ? 'Hex 模式' : ''">{{ compactPreviewOf(item) }}</span>
                        <span v-if="item.retain" class="compact-retain">R</span>
                        <span class="compact-meta">QoS {{ item.qos }}</span>
                        <span class="compact-size">{{ formatByteSize(item.size) }}</span>
                      </div>
                      <div v-if="expandedCompact[item.id]" class="compact-detail" @click.stop>
                        <div class="compact-detail-head">
                          <span class="compact-detail-label">
                            {{ item.kind === 'recv' ? '收到' : '已发送' }} · {{ renderedOf(item).label }} · {{ formatByteSize(item.size) }}
                          </span>
                          <span class="compact-detail-actions">
                            <NButton v-if="item.kind === 'sent'" text size="tiny" type="primary" @click="republish(item)">重发</NButton>
                            <NButton text size="tiny" @click="toggleHexView(item)">{{ hexFlag[item.id] ? '原文' : 'Hex' }}</NButton>
                            <NButton text size="tiny" type="primary" @click="askAiExplain(item)">AI 解读</NButton>
                            <NButton text size="tiny" @click="copyMsg(item)">复制</NButton>
                            <NButton text size="tiny" type="primary" @click="toggleCompactExpand(item)">收起</NButton>
                          </span>
                        </div>
                        <pre class="compact-detail-pre">{{ compactDetailText(item) }}</pre>
                      </div>
                    </template>
                  </div>
                </template>
              </NVirtualList>
              <div v-else class="stream-empty">
                <NEmpty size="small" description="暂无匹配的消息 —— 添加主题订阅后收到的真实报文会显示在这里" />
              </div>
            </div>
            <div v-if="!stickBottom && !activeSession.paused" class="jump-bottom-bar">
              <NButton size="tiny" type="primary" round class="jump-bottom-btn" @click="backToBottom">
                <template #icon><NIcon><ArrowDownOutline /></NIcon></template>
                {{ hasNewBelow ? '有新消息，回到底部' : '回到底部' }}
              </NButton>
            </div>
            <div v-if="viewMode === 'card' && !compactListItems.length" class="card-empty-overlay">
              <NEmpty size="small" description="暂无匹配的消息 —— 添加主题订阅后收到的真实报文会显示在这里" />
            </div>
          </div>

          <!-- 发布面板（半收起 / 展开） -->
          <div class="pub-panel" :class="{ expanded: pubExpanded }">
            <div class="pub-row-main">
              <span class="pub-label">Topic</span>
              <NSelect
                v-model:value="activeSession.pubTopic"
                :options="publishTopicOptions()"
                filterable
                tag
                placeholder="输入或选择 Topic"
                size="small"
                class="pub-topic-select"
              />
              <NSelect v-model:value="activeSession.pubQos" :options="qosOptions" size="small" class="pub-qos-select" :consistent-menu-width="false" />
              <NCheckbox v-model:checked="activeSession.pubRetain" size="small" class="pub-retain-check">Retain</NCheckbox>
              <NRadioGroup v-model:value="activeSession.pubFormat" size="small" class="pub-fmt-group">
                <NRadioButton value="text">文本</NRadioButton>
                <NRadioButton value="json">JSON</NRadioButton>
                <NRadioButton value="hex">Hex</NRadioButton>
                <NRadioButton value="base64">Base64</NRadioButton>
              </NRadioGroup>
              <NTooltip v-if="payloadValidation" trigger="hover" placement="top" to="body">
                <template #trigger>
                  <span class="val-indicator" :class="payloadValidation.ok ? 'ok' : 'err'">
                    <NIcon :size="15">
                      <CheckmarkCircleOutline v-if="payloadValidation.ok" />
                      <AlertCircleOutline v-else />
                    </NIcon>
                  </span>
                </template>
                {{ payloadValidation.text }}
              </NTooltip>
              <span class="pub-bytes">{{ formatByteSize(payloadBytesPreview) }}</span>
              <NTag v-if="!pubExpanded && activeSession.pubTimerOn" size="tiny" type="warning" :bordered="false">
                定时中
              </NTag>
              <div class="toolbar-spacer" />
              <NButton size="small" quaternary class="pub-toggle-btn" @click="togglePubExpanded">
                {{ pubExpanded ? '收起报文' : '展开报文' }}
                <template #icon>
                  <NIcon><ChevronDownOutline v-if="pubExpanded" /><ChevronUpOutline v-else /></NIcon>
                </template>
              </NButton>
              <NTooltip trigger="hover" placement="top" to="body">
                <template #trigger>
                  <NButton type="primary" size="small" class="pub-send-btn" @click="doPublish">
                    发布
                  </NButton>
                </template>
                快捷键：编辑器内按 Ctrl + Enter 发送
              </NTooltip>
            </div>

            <div v-if="!pubExpanded" class="pub-editor-collapsed">
              <NInput
                v-model:value="activeSession.pubText"
                type="textarea"
                :autosize="{ minRows: 2, maxRows: 4 }"
                placeholder="输入消息负载（Ctrl + Enter 发送）"
                class="mono-editor"
                @keydown.ctrl.enter.prevent="doPublish"
              />
            </div>

            <template v-else>
              <div class="pub-expanded-tools">
                <div class="pub-timer-wrap">
                  <NSwitch
                    :value="activeSession.pubTimerOn"
                    size="small"
                    @update:value="onTimerSwitch"
                  />
                  <span class="timer-label" :class="{ active: activeSession.pubTimerOn }">定时发布</span>
                  <NInputNumber
                    :value="activeSession.pubIntervalMs"
                    :min="100"
                    :max="60000"
                    :step="500"
                    size="small"
                    :disabled="!activeSession.pubTimerOn"
                    :show-button="false"
                    style="width: 72px"
                    @update:value="onIntervalChange"
                  />
                  <span class="timer-ms">ms</span>
                </div>
                <NButton text size="tiny" type="primary" @click="formatJsonEditor">格式化 JSON</NButton>
                <div class="toolbar-spacer" />
                <NDropdown
                  trigger="click"
                  placement="top-end"
                  to="body"
                  :options="historyMenuOptions"
                  @select="onHistorySelect"
                >
                  <NButton text size="tiny" class="history-btn">
                    历史消息 ({{ activeSession.pubHistory.length }})
                    <NIcon size="12" style="margin-left: 3px"><ChevronUpOutline /></NIcon>
                  </NButton>
                </NDropdown>
              </div>
              <div class="pub-editor-expanded">
                <NInput
                  v-model:value="activeSession.pubText"
                  type="textarea"
                  :autosize="{ minRows: 5, maxRows: 12 }"
                  placeholder="输入消息负载；支持 JSON、Hex / Base64 编码（Ctrl + Enter 发布）"
                  class="mono-editor"
                  @keydown.ctrl.enter.prevent="doPublish"
                />
              </div>
            </template>
            <div v-if="payloadValidation && !payloadValidation.ok" class="pub-error-inline">
              {{ payloadValidation.text }}
            </div>
          </div>
        </section>
      </div>
    </template>

    <div v-else class="missing-profile">
      <NEmpty description="该 MQTT 连接配置已被删除或不存在" />
    </div>

    <!-- 订阅管理弹窗 -->
    <NModal v-model:show="showSubManage" preset="card" title="订阅管理" style="width: 620px" :bordered="false">
      <div v-if="activeSession">
        <div class="manage-add-box">
          <div class="manage-add-row">
            <NInput
              v-model:value="manageSubTopic"
              size="small"
              placeholder="输入主题过滤器，如 sensors/# 或 home/+/temp"
              clearable
              class="manage-topic-input"
              @keyup.enter="openAddInManage"
              @update:value="subModalError = ''"
            />
            <NSelect
              v-model:value="manageSubQos"
              :options="subModalQosOptions"
              :consistent-menu-width="false"
              size="small"
              style="width: 162px; flex-shrink: 0"
            />
            <NButton size="small" type="primary" style="flex-shrink: 0" @click="openAddInManage">添加订阅</NButton>
          </div>
          <div v-if="subModalError" class="sub-inline-error">{{ subModalError }}</div>
          <div class="preset-chips manage-presets">
            <span class="preset-hint">常用：</span>
            <NButton size="tiny" secondary @click="manageSubTopic = '#'">#（全部）</NButton>
            <NButton size="tiny" secondary @click="manageSubTopic = 'home/+/temp'">home/+/temp</NButton>
            <NButton size="tiny" secondary @click="manageSubTopic = 'devices/+/status'">devices/+/status</NButton>
            <NButton size="tiny" secondary @click="manageSubTopic = '$SYS/#'">$SYS/#</NButton>
          </div>
        </div>
        <div v-if="activeSession.subs.length" class="manage-list-title">已订阅主题（{{ activeSession.subs.length }}）</div>
        <div v-if="activeSession.subs.length" class="manage-list">
          <div v-for="sub in activeSession.subs" :key="sub.topic" class="manage-row">
            <code class="manage-topic">{{ sub.topic }}</code>
            <NTag size="small" :bordered="false">QoS {{ sub.qos }}</NTag>
            <span class="manage-cnt">{{ mqtt.messageCountForFilter(activeSession, `sub:${sub.topic}`) }} 条</span>
            <NPopconfirm placement="left" positive-text="退订" negative-text="取消" @positive-click="mqtt.unsubscribeTopic(activeSession.profileId, sub.topic)">
              <template #trigger>
                <NButton size="tiny" quaternary type="error">
                  <template #icon><NIcon><TrashOutline /></NIcon></template>
                  退订
                </NButton>
              </template>
              确认取消订阅 {{ sub.topic }}？
            </NPopconfirm>
          </div>
        </div>
        <NEmpty v-else size="small" description="当前没有订阅主题" style="margin: 20px 0" />
      </div>
      <template #footer>
        <div class="modal-footer-row">
          <NButton size="small" type="primary" @click="showSubManage = false">完成</NButton>
        </div>
      </template>
    </NModal>

    <NewConnectionWizard v-model:show="showWizard" :editing="wizardEditing" @save="onWizardSave" />
  </div>
</template>

<style scoped>
.mqtt-workspace {
  flex: 1;
  min-height: 0;
  height: 100%;
  width: 100%;
  display: flex;
  flex-direction: column;
  background: var(--xb-bg);
  color: var(--xb-text);
  overflow: hidden;
}
.mqtt-conn-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 14px;
  min-height: 44px;
  background: var(--xb-surface);
  border-bottom: 1px solid var(--xb-border);
  flex-shrink: 0;
}
.conn-bar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: nowrap;
}
.conn-title-name {
  font-size: 13.5px;
  white-space: nowrap;
  flex-shrink: 0;
}
.addr-text {
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 12px;
  color: var(--xb-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ver-tag {
  color: #0891b2;
  background: rgba(8, 145, 178, 0.1);
  flex-shrink: 0;
}
.status-dot-inline {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--xb-text-muted);
  flex-shrink: 0;
}
.status-dot-inline.lg {
  width: 9px;
  height: 9px;
}
.status-dot-inline.connected {
  background: #10b981;
}
.status-dot-inline.connecting {
  background: #f59e0b;
}
.conn-duration {
  font-size: 12px;
  color: var(--xb-text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}
.conn-bar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.mqtt-body {
  flex: 1;
  min-height: 0;
  display: flex;
}
.sub-side {
  width: 200px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: var(--xb-surface);
  border-right: 1px solid var(--xb-border);
  min-height: 0;
  transition: width 0.15s ease;
}
.sub-side.collapsed {
  width: 40px;
}
.sub-side.dragging {
  transition: none;
}
.sub-resizer {
  position: relative;
  flex: 0 0 8px;
  width: 8px;
  margin: 0 -4px;
  cursor: col-resize;
  z-index: 8;
}
.sub-resizer::after {
  content: '';
  position: absolute;
  left: 3px;
  top: 0;
  bottom: 0;
  width: 1px;
  background: transparent;
  transition: background 0.15s ease;
}
.sub-resizer:hover::after,
.sub-resizer.active::after {
  width: 1px;
  left: 3px;
  background: var(--xb-primary-border);
}
.sub-rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding-top: 8px;
}
.rail-count {
  font-size: 11px;
  color: var(--xb-text-muted);
  font-family: Consolas, monospace;
}
.sub-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 8px 8px 7px 10px;
}
.sub-title {
  font-weight: 600;
  font-size: 12.5px;
  display: flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.sub-help-icon {
  color: var(--xb-text-muted);
  cursor: help;
}
.sub-help-icon:hover {
  color: var(--xb-primary);
}
.sub-tip-pop {
  font-size: 12px;
  line-height: 1.7;
}
.sub-tip-pop code {
  font-family: Consolas, monospace;
  color: var(--xb-primary);
}
.sub-head-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
.sub-count-muted {
  font-weight: 500;
  color: var(--xb-text-muted);
  font-size: 12px;
}
.sub-search-wrap {
  padding: 0 10px 7px;
}
.sub-tree-scroll {
  flex: 1;
  min-height: 0;
}
.sub-tree-inner {
  padding: 2px 7px 12px;
}
.sub-all-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 8px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 12.5px;
  margin-bottom: 4px;
  color: var(--xb-text-secondary);
}
.sub-all-row:hover {
  background: var(--xb-surface-hover);
}
.sub-all-row.active {
  background: var(--xb-primary-soft);
  color: var(--xb-primary);
  font-weight: 600;
}
.sub-node {
  margin-bottom: 2px;
}
.sub-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 5px 6px;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.15s;
}
.sub-row:hover {
  background: var(--xb-surface-hover);
}
.sub-row.active {
  background: var(--xb-primary-soft);
}
.sub-chevron {
  color: var(--xb-text-muted);
  flex-shrink: 0;
}
.sub-topic-text {
  flex: 1;
  min-width: 0;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 11.5px;
  color: var(--xb-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.qos-mini {
  font-size: 10px;
  font-family: Consolas, monospace;
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--xb-surface-inset);
  color: var(--xb-text-secondary);
  border: 1px solid var(--xb-border);
  flex-shrink: 0;
}
.sub-count-pill {
  font-size: 10.5px;
  font-family: Consolas, monospace;
  min-width: 20px;
  text-align: center;
  padding: 1px 5px;
  border-radius: 999px;
  background: rgba(8, 145, 178, 0.12);
  color: #0891b2;
  flex-shrink: 0;
}
.sub-count-pill.neutral {
  background: var(--xb-surface-inset);
  color: var(--xb-text-muted);
}
.sub-remove-btn {
  display: none;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: var(--xb-text-muted);
  cursor: pointer;
  padding: 2px;
  border-radius: 4px;
  flex-shrink: 0;
}
.sub-row:hover .sub-remove-btn {
  display: inline-flex;
}
.sub-remove-btn:hover {
  color: #ef4444;
  background: rgba(239, 68, 68, 0.1);
}
.sub-child-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: 18px;
  padding: 4px 7px;
  border-radius: 5px;
  cursor: pointer;
}
.sub-child-row:hover {
  background: var(--xb-surface-hover);
}
.sub-child-row.active {
  background: var(--xb-primary-soft);
}
.sub-child-row.active .child-topic-label {
  color: var(--xb-primary);
  font-weight: 600;
}
.child-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #0891b2;
  flex-shrink: 0;
}
.child-topic-label {
  flex: 1;
  min-width: 0;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 11px;
  color: var(--xb-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.child-count {
  font-size: 10px;
  font-family: Consolas, monospace;
  color: var(--xb-text-muted);
  min-width: 20px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}
.sub-child-empty {
  margin-left: 30px;
  font-size: 10.5px;
  color: var(--xb-text-muted);
  padding: 3px 0;
}

.msg-column {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.stream-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  row-gap: 6px;
  padding: 7px 10px;
  background: var(--xb-surface);
  border-bottom: 1px solid var(--xb-border);
  flex-shrink: 0;
  flex-wrap: wrap;
}
.stream-filter-input {
  width: 180px;
  min-width: 110px;
  flex: 0 1 180px;
}
.fmt-group :deep(.n-radio-button) {
  padding: 0 8px;
  font-size: 12px;
}
.toolbar-divider {
  width: 1px;
  height: 16px;
  background: var(--xb-border);
  margin: 0 4px;
  flex-shrink: 0;
}
.toolbar-spacer {
  flex: 1;
}
.stream-count-text {
  font-size: 11.5px;
  color: var(--xb-text-muted);
  white-space: nowrap;
}
.stream-body-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.stream-scroll {
  flex: 1;
  min-height: 0;
  background: var(--xb-bg);
}
.pause-banner {
  flex-shrink: 0;
  padding: 4px 10px;
  font-size: 12px;
  text-align: center;
  color: #c97a12;
  background: rgba(240, 160, 32, 0.1);
  border-bottom: 1px solid rgba(240, 160, 32, 0.22);
  cursor: pointer;
  user-select: none;
}
.pause-banner:hover {
  background: rgba(240, 160, 32, 0.16);
}
.view-mode-group {
  flex-shrink: 0;
  margin-left: 4px;
}
.compact-list-wrap {
  flex: 1;
  min-height: 0;
  background: var(--xb-surface);
}
.compact-virtual-list {
  height: 100%;
}
.compact-item-wrap {
  box-sizing: border-box;
  border-bottom: 1px solid var(--xb-border);
  background: var(--xb-surface);
}
.compact-row {
  height: 32px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 14px;
  cursor: pointer;
  user-select: none;
  font-size: 12px;
}
.compact-row.zebra {
  background: var(--xb-bg);
}
.compact-row:hover {
  background: var(--xb-primary-soft);
}
.compact-row.selected {
  background: var(--xb-primary-soft);
}
.compact-time {
  flex-shrink: 0;
  width: 92px;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 11px;
  color: var(--xb-text-muted);
}
.compact-dir {
  flex-shrink: 0;
  padding: 0 6px;
  height: 18px;
  line-height: 18px;
  border-radius: 4px;
  font-size: 11px;
  text-align: center;
}
.compact-dir.recv {
  color: #18a058;
  background: rgba(24, 160, 88, 0.12);
}
.compact-dir.sent {
  color: var(--xb-primary);
  background: var(--xb-primary-soft);
}
.compact-topic {
  flex-shrink: 0;
  width: 250px;
  max-width: 30%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 12px;
  font-weight: 500;
  color: var(--xb-text);
}
.compact-preview {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 11px;
  color: var(--xb-text-muted);
}
.compact-retain {
  flex-shrink: 0;
  font-size: 10px;
  color: #d48806;
  font-weight: 600;
}
.compact-meta {
  flex-shrink: 0;
  width: 48px;
  text-align: right;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--xb-text-muted);
}
.compact-size {
  flex-shrink: 0;
  width: 72px;
  text-align: right;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  color: var(--xb-text-muted);
}
.compact-sys-row {
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 14px;
  font-size: 11px;
  color: var(--xb-text-muted);
}
.compact-detail {
  height: 236px;
  box-sizing: border-box;
  background: var(--xb-surface-inset, var(--xb-bg));
  border-left: 3px solid var(--xb-primary);
}
.compact-detail-head {
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 14px;
  border-bottom: 1px solid var(--xb-border);
}
.compact-detail-label {
  font-size: 11px;
  color: var(--xb-text-muted);
}
.compact-detail-actions {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}
.compact-detail-pre {
  margin: 0;
  height: 203px;
  box-sizing: border-box;
  padding: 10px 16px;
  overflow: auto;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  color: var(--xb-text);
  white-space: pre-wrap;
  word-break: break-all;
  user-select: text;
}
.jump-bottom-bar {
  position: absolute;
  bottom: 14px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 5;
}
.jump-bottom-btn {
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.16);
  font-weight: 500;
}
.sub-child-more {
  padding: 5px 10px 5px 28px;
  font-size: 11px;
  color: var(--xb-text-muted);
  cursor: default;
}
.stream-inner {
  padding: 12px 14px 16px;
}
.card-virt-cell {
  padding: 0 14px 10px;
}
.card-virt-cell .msg-row {
  margin-bottom: 0;
}
.card-virt-cell .sys-pill-row {
  margin: 0;
  padding: 2px 0 4px;
}
.card-empty-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}
.sys-pill-row {
  display: flex;
  justify-content: center;
  margin: 6px 0 12px;
}
.sys-pill {
  font-size: 11px;
  color: var(--xb-text-muted);
  background: var(--xb-surface-inset);
  border: 1px solid var(--xb-border);
  padding: 2px 10px;
  border-radius: 999px;
  max-width: 88%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.msg-row {
  display: flex;
  margin-bottom: 10px;
}
.msg-row.sent {
  justify-content: flex-end;
}
.msg-bubble {
  max-width: min(86%, 680px);
  min-width: 210px;
  background: var(--xb-surface);
  border: 1px solid var(--xb-border);
  border-radius: 10px;
  padding: 8px 11px 5px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}
.msg-bubble.sent {
  background: var(--xb-primary-soft);
  border-color: var(--xb-primary-border);
}
.msg-head {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 5px;
}
.msg-dir {
  font-size: 11.5px;
  font-weight: 600;
  color: #0891b2;
  flex-shrink: 0;
}
.msg-dir.sent {
  color: var(--xb-primary);
}
.msg-topic {
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 12px;
  font-weight: 600;
  color: var(--xb-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 300px;
}
.msg-qos-tag {
  font-size: 10px;
  background: var(--xb-surface-inset);
  color: var(--xb-text-secondary);
  flex-shrink: 0;
}
.msg-time {
  margin-left: auto;
  font-family: Consolas, monospace;
  font-size: 11px;
  color: var(--xb-text-muted);
  flex-shrink: 0;
}
.msg-body {
  margin: 0;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  color: var(--xb-text);
  white-space: pre-wrap;
  word-break: break-all;
  user-select: text;
}
.msg-body.clamped {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 6;
  line-clamp: 6;
  overflow: hidden;
}
.msg-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 5px;
  padding-top: 4px;
  border-top: 1px dashed var(--xb-border);
}
.msg-meta-left {
  font-size: 11px;
  color: var(--xb-text-muted);
}
.msg-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.stream-empty {
  padding-top: 50px;
}

.pub-panel {
  background: var(--xb-surface);
  border-top: 1px solid var(--xb-border);
  padding: 7px 10px 8px;
  flex-shrink: 0;
}
.pub-row-main {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-bottom: 6px;
}
.pub-retain-check {
  flex-shrink: 0;
}
.pub-retain-check :deep(.n-checkbox__label) {
  white-space: nowrap;
}
.pub-row-main .toolbar-spacer {
  min-width: 4px;
}
.pub-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--xb-text-secondary);
  flex-shrink: 0;
}
.pub-topic-select {
  flex: 1 1 140px;
  min-width: 100px;
}
.pub-qos-select {
  width: 80px;
  flex-shrink: 0;
}
.pub-timer-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.timer-label {
  font-size: 12px;
  color: var(--xb-text-secondary);
}
.timer-label.active {
  color: var(--xb-primary);
  font-weight: 600;
}
.timer-ms {
  font-size: 11px;
  color: var(--xb-text-muted);
}
.pub-send-btn {
  padding: 0 14px;
  flex-shrink: 0;
}
.pub-toggle-btn {
  flex-shrink: 0;
}
.pub-fmt-group {
  flex-shrink: 0;
}
.pub-fmt-group :deep(.n-radio-button) {
  padding: 0 7px;
  font-size: 11.5px;
}
.val-indicator {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  cursor: help;
}
.val-indicator.ok {
  color: #16a34a;
}
.val-indicator.err {
  color: #ef4444;
}
.pub-bytes {
  font-size: 11px;
  color: var(--xb-text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}
.pub-expanded-tools {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 5px;
}
.mono-editor :deep(textarea) {
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
}
.pub-error-inline {
  margin-top: 4px;
  font-size: 11.5px;
  color: #dc2626;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.missing-profile {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
}
.modal-footer-row {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
.preset-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}
.manage-add-box {
  margin-bottom: 14px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--xb-border);
}
.manage-add-row {
  display: flex;
  gap: 8px;
}
.manage-topic-input {
  flex: 1;
  min-width: 0;
}
.sub-inline-error {
  margin-top: 5px;
  font-size: 12px;
  color: #d03050;
}
.manage-presets {
  margin-top: 8px;
  align-items: center;
}
.preset-hint {
  font-size: 12px;
  color: var(--xb-text-muted);
}
.manage-list-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--xb-text-secondary);
  margin-bottom: 8px;
}
.manage-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 340px;
  overflow-y: auto;
}
.manage-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 7px;
  background: var(--xb-surface-inset);
}
.manage-topic {
  flex: 1;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 12.5px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.manage-cnt {
  font-size: 11px;
  color: var(--xb-text-muted);
  min-width: 52px;
  text-align: right;
}
</style>
