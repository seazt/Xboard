<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import {
  NAlert,
  NButton,
  NCheckbox,
  NDropdown,
  NEmpty,
  NForm,
  NFormItem,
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
  useMessage,
} from 'naive-ui'
import {
  AddOutline,
  ChevronDownOutline,
  ChevronForwardOutline,
  ChevronUpOutline,
  CloseOutline,
  CopyOutline,
  ExpandOutline,
  FlashOutline,
  PauseOutline,
  PlayOutline,
  SearchOutline,
  SettingsOutline,
  TrashOutline,
} from '@vicons/ionicons5'
import MqttIcon from '@/components/MqttIcon.vue'
import NewConnectionWizard from '@/components/NewConnectionWizard.vue'
import { useSessionsStore, isQuotaLimitError } from '@/stores/sessions'
import { useMqttSessionsStore, type MqttSessionState, type MqttTimelineItem } from '@/stores/mqttSessions'
import { defaultMqttExtras, mqttAddressLabel, type MqttProfile } from '@/utils/mqttConfig'
import {
  encodePublishPayload,
  formatByteSize,
  formatClockTime,
  renderPayload,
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
const message = useMessage()

const showWizard = ref(false)
const wizardEditing = ref<ConnDraft | null>(null)

const showSubModal = ref(false)
const newSubTopic = ref('home/livingroom/#')
const newSubQos = ref<MqttQos>(0)
const subModalError = ref('')
const subSearch = ref('')

const showSubManage = ref(false)
const manageSubTopic = ref('')
const manageSubQos = ref<MqttQos>(0)

const hexFlag = reactive<Record<string, boolean>>({})
const streamScrollbarRef = ref<InstanceType<typeof NScrollbar> | null>(null)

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

const renderCache = new Map<string, { text: string; label: string; isJson: boolean }>()
function renderedOf(item: MqttTimelineItem) {
  const mode = hexFlag[item.id] ? 'hex' : activeSession.value?.displayMode || 'auto'
  const key = `${item.id}:${mode}`
  let hit = renderCache.get(key)
  if (!hit) {
    hit = renderPayload(item.hex, mode)
    if (renderCache.size > 3000) renderCache.clear()
    renderCache.set(key, hit)
  }
  return hit
}

function shortChildLabel(subFilter: string, childTopic: string): string {
  if (childTopic.length <= 28) return childTopic
  if (subFilter.endsWith('#')) {
    const base = subFilter.slice(0, -1)
    if (childTopic.startsWith(base)) return `…/${childTopic.slice(base.length)}`
  }
  const parts = childTopic.split('/')
  if (parts.length > 2) return `…/${parts.slice(-2).join('/')}`
  return childTopic
}

function visibleSubsFor(s: MqttSessionState) {
  const q = subSearch.value.trim().toLowerCase()
  return s.subs.filter((sub) => {
    if (!q) return true
    if (sub.topic.toLowerCase().includes(q)) return true
    return mqtt.childTopicsOf(s, sub.topic).some((c) => c.topic.toLowerCase().includes(q))
  })
}

const topicFilteredTimeline = computed(() => {
  const s = activeSession.value
  if (!s) return []
  const pred = mqtt.sessionByProfileFilter(s)
  return s.timeline.filter(pred)
})

const visibleTimeline = computed(() => {
  const s = activeSession.value
  if (!s) return []
  const q = s.streamQuery.trim().toLowerCase()
  const upperSeq = s.paused ? s.pausedMaxSeq : Number.MAX_SAFE_INTEGER
  return s.timeline.filter((item) => {
    if (item.seq > upperSeq) return false
    if (item.kind !== 'sys') {
      if (!mqtt.sessionByProfileFilter(s)(item)) return false
    }
    if (q) {
      const body = item.kind === 'sys' ? item.text || '' : renderedOf(item).text
      return item.topic.toLowerCase().includes(q) || body.toLowerCase().includes(q)
    }
    return true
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

const visibleMsgCount = computed(() => displayedTimeline.value.filter((i) => i.kind !== 'sys').length)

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
  newSubTopic.value = prefill || newSubTopic.value || 'home/#'
  subModalError.value = ''
  showSubModal.value = true
}

function submitSubscribe() {
  if (!activeSession.value) return
  const err = mqtt.subscribeTopic(activeSession.value.profileId, newSubTopic.value, newSubQos.value)
  if (err) {
    subModalError.value = err
    return
  }
  showSubModal.value = false
  subModalError.value = ''
}

function openAddInManage() {
  if (!activeSession.value) return
  const err = mqtt.subscribeTopic(activeSession.value.profileId, manageSubTopic.value, manageSubQos.value)
  if (err) {
    message.warning(err)
    return
  }
  manageSubTopic.value = ''
  message.success('已添加订阅（本地预览）')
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

async function onWizardSave(draft: ConnDraft) {
  try {
    const mqttCfg = draft.mqtt || defaultMqttExtras()
    await sessions.saveMqttProfileFromView({
      id: draft.id,
      name: draft.name,
      host: draft.host,
      port: draft.port || (mqttCfg.protocol === 'mqtts' ? 8883 : 1883),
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
  if (on) message.success(`定时发布已开启（每 ${s.pubIntervalMs} ms 模拟发送一次，再次切换即可关闭）`, { duration: 2600 })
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

function republish(item: MqttTimelineItem) {
  const s = activeSession.value
  if (!s || !item.topic) return
  const bytes = new Uint8Array(item.hex.match(/.{2}/g)?.map((h) => parseInt(h, 16)) || [])
  const hexToUtf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  const err = mqtt.publishMessage(s.profileId, {
    topic: item.topic,
    text: hexToUtf8,
    format: 'text',
    qos: item.qos,
    retain: item.retain,
  })
  if (err) message.warning(err)
  else message.success('已重发该消息（本地模拟）')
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

function doBurst() {
  if (!activeSession.value) return
  const err = mqtt.burstDemo(activeSession.value.profileId, 20)
  if (err) message.warning(err)
  else message.success('已模拟推送 20 条消息（可测试过滤、暂停与 Hex 展示）')
}

watch(
  () => activeSession.value?.timeline[activeSession.value.timeline.length - 1]?.seq,
  () => {
    const s = activeSession.value
    if (!props.active || !s || s.paused) return
    nextTick(() => {
      try {
        streamScrollbarRef.value?.scrollTo({ top: Number.MAX_SAFE_INTEGER })
      } catch {
        // scrollbar may not be ready
      }
    })
  },
)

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
    <NAlert type="info" :bordered="false" closable class="preview-banner">
      <span class="preview-banner-text">
        本地模拟预览：MQTT 后端尚未接入，当前订阅与消息为本地模拟，不连真实 Broker；连接配置本身会真实保存。
      </span>
    </NAlert>

    <template v-if="activeProfile && activeSession">
      <!-- 连接信息工具栏 -->
      <div class="mqtt-conn-bar">
        <div class="conn-bar-left">
          <MqttIcon :size="32" />
          <div class="conn-title-group">
            <div class="conn-name-row">
              <strong>{{ activeProfile.name }}</strong>
              <span class="addr-pill">{{ mqttAddressLabel(activeProfile) }}</span>
              <NTag size="tiny" :bordered="false" class="ver-tag">MQTT {{ activeProfile.mqtt.version }}</NTag>
            </div>
            <div class="conn-status-row">
              <NTag
                size="small"
                :bordered="false"
                :type="activeSession.status === 'connected' ? 'success' : activeSession.status === 'connecting' ? 'warning' : 'default'"
              >
                <template #icon>
                  <span class="status-dot-inline" :class="activeSession.status" />
                </template>
                {{
                  activeSession.status === 'connected'
                    ? '已连接（模拟）'
                    : activeSession.status === 'connecting'
                      ? '连接中…'
                      : '未连接'
                }}
              </NTag>
              <span v-if="activeSession.status === 'connected'" class="conn-duration">
                已连接 {{ durationLabel(activeSession.connectedAt) }}
              </span>
              <span v-else class="conn-duration">已暂停连接</span>
            </div>
          </div>
        </div>
        <div class="conn-bar-right">
          <NButton size="small" title="一次模拟推送 20 条消息" @click="doBurst">
            <template #icon><NIcon><FlashOutline /></NIcon></template>
            批量推送
          </NButton>
          <NButton size="small" @click="showSubManage = true">
            <template #icon><NIcon><SettingsOutline /></NIcon></template>
            订阅管理
          </NButton>
          <NButton size="small" quaternary title="编辑该 MQTT 连接配置" @click="openEditProfile(activeProfile)">
            编辑
          </NButton>
          <NTooltip v-if="embedded" trigger="hover" placement="bottom-end" to="body">
            <template #trigger>
              <NButton size="small" secondary @click="emit('openFullscreen', activeProfile.id)">
                <template #icon><NIcon><ExpandOutline /></NIcon></template>
                全屏
              </NButton>
            </template>
            在独立全屏工作台打开（顶部高亮「开发」，可一键返回首页标签）
          </NTooltip>
          <NButton
            v-if="activeSession.status === 'disconnected'"
            size="small"
            type="primary"
            @click="mqtt.connectSession(activeProfile.id)"
          >
            连接
          </NButton>
          <NButton v-else size="small" type="error" ghost @click="mqtt.disconnectSession(activeProfile.id)">
            断开连接
          </NButton>
        </div>
      </div>

      <!-- 主体：订阅树 + 消息流与发布 -->
      <div class="mqtt-body">
        <aside class="sub-side">
          <div class="sub-side-head">
            <div class="sub-title">
              主题订阅 <span class="sub-count-muted">{{ activeSession.subs.length }}</span>
            </div>
            <NButton size="tiny" type="primary" @click="openSubscribeModal()">
              <template #icon><NIcon><AddOutline /></NIcon></template>
              订阅
            </NButton>
          </div>
          <div class="sub-search-wrap">
            <NInput v-model:value="subSearch" size="small" placeholder="搜索订阅或子主题…" clearable>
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
                    <ChevronDownOutline v-if="activeSession.expandedSubs[sub.topic] !== false" />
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
                <template v-if="activeSession.expandedSubs[sub.topic] !== false">
                  <div
                    v-for="child in mqtt.childTopicsOf(activeSession, sub.topic).filter((c) => {
                      const q = subSearch.trim().toLowerCase()
                      return !q || c.topic.toLowerCase().includes(q) || sub.topic.toLowerCase().includes(q)
                    })"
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

          <div class="sub-side-foot">
            <div><strong>点击</strong> 过滤器或子主题只看对应消息，再次点击取消过滤。</div>
            <div class="wild-hint">通配符：<code>+</code> 匹配单层，<code>#</code> 匹配多层。</div>
          </div>
        </aside>

        <section class="msg-column">
          <div class="stream-toolbar">
            <NInput
              v-model:value="activeSession.streamQuery"
              size="small"
              placeholder="过滤 Topic 或消息内容…"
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
            <div class="toolbar-spacer" />
            <span class="stream-count-text">显示 {{ visibleMsgCount }} / 共 {{ topicFilteredTimeline.length }} 条</span>
            <NButton size="small" :secondary="activeSession.paused" :type="activeSession.paused ? 'warning' : 'default'" @click="mqtt.togglePause(activeSession.profileId)">
              <template #icon>
                <NIcon><PlayOutline v-if="activeSession.paused" /><PauseOutline v-else /></NIcon>
              </template>
              {{ activeSession.paused ? '继续显示' : '暂停滚动' }}
            </NButton>
            <NPopconfirm placement="bottom-end" positive-text="清空" negative-text="取消" @positive-click="mqtt.clearTimeline(activeSession.profileId)">
              <template #trigger>
                <NButton size="small">清空</NButton>
              </template>
              确认清空当前会话的消息流记录？（不影响订阅列表）
            </NPopconfirm>
          </div>

          <NScrollbar ref="streamScrollbarRef" class="stream-scroll">
            <div class="stream-inner">
              <template v-for="item in displayedTimeline" :key="item.id">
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
                    <pre class="msg-body">{{ renderedOf(item).text }}</pre>
                    <div class="msg-foot">
                      <span class="msg-meta-left">
                        {{ renderedOf(item).label }} · {{ formatByteSize(item.hex.length / 2) }}
                        <template v-if="item.kind === 'sent'"> · Broker 已确认（模拟 PUBACK）</template>
                      </span>
                      <span class="msg-actions">
                        <NButton v-if="item.kind === 'sent'" text size="tiny" type="primary" @click="republish(item)">重发</NButton>
                        <NButton text size="tiny" @click="toggleHexView(item)">{{ hexFlag[item.id] ? '原文' : 'Hex' }}</NButton>
                        <NButton text size="tiny" @click="copyMsg(item)">
                          <template #icon><NIcon :size="12"><CopyOutline /></NIcon></template>
                          复制
                        </NButton>
                      </span>
                    </div>
                  </div>
                </div>
              </template>

              <div v-if="!displayedTimeline.length" class="stream-empty">
                <NEmpty size="small" description="暂无匹配的消息 —— 点左侧订阅主题，或从底部发布一条试试（本地模拟回环）" />
              </div>
            </div>
          </NScrollbar>

          <!-- 发布面板 -->
          <div class="pub-panel">
            <div class="pub-row-top">
              <span class="pub-label">Topic</span>
              <NSelect
                v-model:value="activeSession.pubTopic"
                :options="publishTopicOptions()"
                filterable
                tag
                placeholder="输入或选择发布 Topic（可联想）"
                size="small"
                class="pub-topic-select"
              />
              <NSelect v-model:value="activeSession.pubQos" :options="qosOptions" size="small" style="width: 88px" />
              <NCheckbox v-model:checked="activeSession.pubRetain" size="small">Retain</NCheckbox>
              <div class="pub-timer-wrap">
                <NSwitch
                  :value="activeSession.pubTimerOn"
                  size="small"
                  @update:value="onTimerSwitch"
                />
                <span class="timer-label" :class="{ active: activeSession.pubTimerOn }">定时</span>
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
              <NTooltip trigger="hover" placement="top" to="body">
                <template #trigger>
                  <NButton type="primary" size="small" class="pub-send-btn" @click="doPublish">
                    发布 ↵
                  </NButton>
                </template>
                快捷键：编辑器内按 Ctrl + Enter 发送
              </NTooltip>
            </div>

            <div class="pub-row-mid">
              <NRadioGroup v-model:value="activeSession.pubFormat" size="small" class="pub-fmt-group">
                <NRadioButton value="text">文本</NRadioButton>
                <NRadioButton value="json">JSON</NRadioButton>
                <NRadioButton value="hex">Hex</NRadioButton>
                <NRadioButton value="base64">Base64</NRadioButton>
              </NRadioGroup>
              <NButton text size="tiny" type="primary" class="fmt-json-btn" @click="formatJsonEditor">格式化 JSON</NButton>
              <div class="toolbar-spacer" />
              <span class="pub-bytes">负载 {{ formatByteSize(payloadBytesPreview) }}</span>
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

            <div class="pub-editor-wrap">
              <NInput
                v-model:value="activeSession.pubText"
                type="textarea"
                :rows="3"
                placeholder="输入消息负载；支持 JSON 美化、Hex / Base64 编码（Ctrl + Enter 发布）"
                class="mono-editor"
                @keydown.ctrl.enter.prevent="doPublish"
              />
            </div>
            <div v-if="payloadValidation" class="pub-validation-row">
              <span class="val-tag" :class="payloadValidation.ok ? 'ok' : 'warn'">
                {{ payloadValidation.ok ? '✓ ' : '! ' }}{{ payloadValidation.text }}
              </span>
            </div>
          </div>
        </section>
      </div>
    </template>

    <div v-else class="missing-profile">
      <NEmpty description="该 MQTT 连接配置已被删除或不存在" />
    </div>

    <!-- 订阅主题弹窗 -->
    <NModal v-model:show="showSubModal" preset="card" title="订阅 MQTT 主题" style="width: 520px" :bordered="false" @after-enter="subModalError = ''">
      <NForm label-placement="left" :label-width="88">
        <NFormItem label="主题过滤器" :feedback="subModalError || undefined" :validation-status="subModalError ? 'error' : undefined">
          <NInput
            v-model:value="newSubTopic"
            placeholder="如 home/+/temp、devices/# 或 #"
            clearable
            @keyup.enter="submitSubscribe"
          />
        </NFormItem>
        <NFormItem label=" ">
          <div class="preset-chips">
            <NButton size="tiny" secondary @click="newSubTopic = '#'">#（全部）</NButton>
            <NButton size="tiny" secondary @click="newSubTopic = 'home/+/temp'">home/+/temp</NButton>
            <NButton size="tiny" secondary @click="newSubTopic = 'devices/+/status'">devices/+/status</NButton>
            <NButton size="tiny" secondary @click="newSubTopic = '$SYS/#'">$SYS/#</NButton>
          </div>
        </NFormItem>
        <NFormItem label="QoS 等级">
          <NSelect v-model:value="newSubQos" :options="subModalQosOptions" />
        </NFormItem>
      </NForm>
      <template #footer>
        <div class="modal-footer-row">
          <NButton size="small" @click="showSubModal = false">取消</NButton>
          <NButton size="small" type="primary" @click="submitSubscribe">订阅</NButton>
        </div>
      </template>
    </NModal>

    <!-- 订阅管理弹窗 -->
    <NModal v-model:show="showSubManage" preset="card" title="订阅管理" style="width: 620px" :bordered="false">
      <div v-if="activeSession">
        <div class="manage-add-row">
          <NInput v-model:value="manageSubTopic" size="small" placeholder="输入新主题过滤器，如 sensors/#" />
          <NSelect v-model:value="manageSubQos" :options="subModalQosOptions" size="small" style="width: 150px" />
          <NButton size="small" type="primary" @click="openAddInManage">添加订阅</NButton>
        </div>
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
          <NButton size="small" @click="openSubscribeModal()">高级订阅选项</NButton>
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
.preview-banner {
  margin: 6px 10px 0;
  padding: 4px 12px;
  border-radius: 8px;
  flex-shrink: 0;
}
.preview-banner-text {
  font-size: 11.5px;
}
.mqtt-conn-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  background: var(--xb-surface);
  border-bottom: 1px solid var(--xb-border);
  flex-shrink: 0;
}
.conn-bar-left {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}
.conn-name-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.conn-name-row strong {
  font-size: 14.5px;
}
.addr-pill {
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 11.5px;
  padding: 1px 8px;
  border-radius: 6px;
  background: var(--xb-surface-inset);
  color: var(--xb-text-secondary);
  border: 1px solid var(--xb-border);
}
.ver-tag {
  color: #0891b2;
  background: rgba(8, 145, 178, 0.1);
}
.conn-status-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 5px;
}
.status-dot-inline {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--xb-text-muted);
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
  width: 236px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: var(--xb-surface);
  border-right: 1px solid var(--xb-border);
  min-height: 0;
}
.mqtt-workspace:not(.embedded) .sub-side {
  width: 262px;
}
.sub-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 10px 7px;
}
.sub-title {
  font-weight: 600;
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 6px;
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
}
.sub-child-empty {
  margin-left: 30px;
  font-size: 10.5px;
  color: var(--xb-text-muted);
  padding: 3px 0;
}
.sub-side-foot {
  padding: 8px 10px;
  border-top: 1px solid var(--xb-border);
  font-size: 11px;
  color: var(--xb-text-muted);
  line-height: 1.55;
  background: var(--xb-surface-inset);
}
.wild-hint code {
  font-family: Consolas, monospace;
  color: var(--xb-primary);
}

.msg-column {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.stream-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--xb-surface);
  border-bottom: 1px solid var(--xb-border);
  flex-shrink: 0;
  flex-wrap: wrap;
}
.stream-filter-input {
  width: 185px;
  min-width: 130px;
}
.fmt-group :deep(.n-radio-button) {
  padding: 0 8px;
  font-size: 12px;
}
.toolbar-spacer {
  flex: 1;
}
.stream-count-text {
  font-size: 12px;
  color: var(--xb-text-muted);
  white-space: nowrap;
}
.stream-scroll {
  flex: 1;
  min-height: 0;
  background: var(--xb-bg);
}
.stream-inner {
  padding: 12px 14px 16px;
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
  padding: 8px 12px 6px;
  flex-shrink: 0;
}
.pub-row-top {
  display: flex;
  align-items: center;
  gap: 7px;
}
.pub-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--xb-text-secondary);
  flex-shrink: 0;
}
.pub-topic-select {
  flex: 1;
  min-width: 120px;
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
  padding: 0 12px;
}
.pub-row-mid {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 6px 0 5px;
}
.pub-fmt-group :deep(.n-radio-button) {
  padding: 0 8px;
  font-size: 11.5px;
}
.fmt-json-btn {
  margin-left: 2px;
}
.pub-bytes {
  font-size: 11px;
  color: var(--xb-text-muted);
}
.mono-editor :deep(textarea) {
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
}
.pub-validation-row {
  display: flex;
  justify-content: flex-end;
  margin-top: 3px;
  min-height: 19px;
}
.val-tag {
  font-size: 10.5px;
  padding: 0 7px;
  border-radius: 4px;
}
.val-tag.ok {
  color: #16a34a;
  background: rgba(22, 163, 74, 0.1);
}
.val-tag.warn {
  color: #d97706;
  background: rgba(217, 119, 6, 0.12);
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
.manage-add-row {
  display: flex;
  gap: 8px;
  margin-bottom: 14px;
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
