<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from 'vue'
import { NButton, NEmpty, NIcon, NModal, NTabPane, NTabs, NTag, NTooltip, useMessage } from 'naive-ui'
import { AddOutline } from '@vicons/ionicons5'
import WorkspaceLayout from '@/components/WorkspaceLayout.vue'
import MqttIcon from '@/components/MqttIcon.vue'
import MqttSidebar from '@/components/MqttSidebar.vue'
import MqttWorkspace from '@/components/MqttWorkspace.vue'
import WorkbenchWelcome from '@/components/WorkbenchWelcome.vue'
import NewConnectionWizard from '@/components/NewConnectionWizard.vue'
import type { AiChipItem, AiQuickPrompt } from '@/components/SqlAiChat.vue'
import { useSessionsStore, isQuotaLimitError } from '@/stores/sessions'
import { useMqttSessionsStore } from '@/stores/mqttSessions'
import { useAiDrawerStore } from '@/stores/aiDrawer'
import { defaultMqttExtras, defaultMqttPort, mqttAddressLabel, type MqttProfile } from '@/utils/mqttConfig'
import { buildMqttAiContext } from '@/utils/mqttAiContext'
import type { ConnDraft } from '@/utils/connectionKinds'

defineOptions({ name: 'MqttView' })

const sessions = useSessionsStore()
const mqtt = useMqttSessionsStore()
const message = useMessage()

const showPicker = ref(false)
const showWizard = ref(false)
const wizardEditing = ref<ConnDraft | null>(null)
const wizardInitialKind = ref<string | undefined>(undefined)
const selectedId = ref<string | null>(null)

const selectedProfile = computed(
  () => sessions.mqttProfiles.find((p) => p.id === selectedId.value) || null,
)

watch(() => mqtt.activeId, (id) => {
  if (id) selectedId.value = id
})

// ===== AI 助手抽屉绑定 =====
const aiDrawer = useAiDrawerStore()

const aiProfileId = computed(() => mqtt.activeId || selectedId.value)
const aiProfile = computed<MqttProfile | null>(
  () => (aiProfileId.value ? sessions.getMqttProfile(aiProfileId.value) ?? null : null),
)
const aiState = computed(() => (aiProfileId.value ? mqtt.states[aiProfileId.value] : undefined))

const aiChips = computed<AiChipItem[]>(() => {
  const p = aiProfile.value
  if (!p) {
    return [{ key: 'connection', label: '未选择连接', icon: 'mqtt' }]
  }
  const s = aiState.value
  const status = !s
    ? '未打开工作台'
    : s.status === 'connected'
      ? `已连接 · ${s.subs.length} 个订阅`
      : s.status === 'connecting'
        ? '连接中…'
        : '未连接'
  return [
    { key: 'connection', label: p.name, title: mqttAddressLabel(p), icon: 'mqtt' },
    { key: 'status', label: status, title: mqttAddressLabel(p), icon: 'cube' },
  ]
})

const aiQuickPrompts: AiQuickPrompt[] = [
  { id: 'mqtt-ai-decode', label: '解读最近报文', text: '请结合最近收到的报文，解读主题层级和负载字段，指出可能异常的内容。' },
  { id: 'mqtt-ai-subscribe', label: '推荐订阅主题', text: '请根据最近报文的主题结构，推荐应该订阅的主题过滤器并说明通配符用法；把可直接添加的过滤器每行一个放在 ```mqtt-sub 代码块中，不要给 mosquitto_sub 命令。' },
  { id: 'mqtt-ai-payload', label: '生成发布内容', text: '我要发布一条 MQTT 报文，请根据我的描述生成可直接填入发布框的内容（默认 JSON）：' },
  { id: 'mqtt-ai-diagnose', label: '排查连接问题', text: '请结合最近的连接和订阅日志，排查当前 MQTT 连接、订阅或收发失败的原因。' },
]

function applyAiPublish(text: string, format: 'json' | 'text' | 'hex') {
  const id = aiProfileId.value
  if (!id) {
    message.warning('请先选择 MQTT 连接')
    return
  }
  if (!mqtt.openIds.includes(id) || !mqtt.states[id]) {
    message.info('请先双击连接并打开工作台，再填入发布内容')
    return
  }
  mqtt.fillPublish(id, { text, format })
  message.success('已填入发布框，确认主题和内容后手动发送')
}

function applyAiSubscribe(topics: string[]) {
  const id = aiProfileId.value
  if (!id || !mqtt.openIds.includes(id) || !mqtt.states[id]) {
    message.info('请先双击连接并打开 MQTT 工作台，再添加订阅')
    return
  }
  const qos = aiProfile.value?.mqtt.defaultQos ?? 0
  let added = 0
  let duplicated = 0
  const errors: string[] = []
  for (const topic of topics) {
    const err = mqtt.subscribeTopic(id, topic, qos)
    if (!err) {
      added++
    } else if (/已在订阅列表/.test(err)) {
      duplicated++
    } else {
      errors.push(`${topic}：${err}`)
    }
  }
  if (added) message.success(`已添加 ${added} 个订阅（QoS ${qos}）`)
  if (duplicated && !added) message.info(`${duplicated} 个主题已在订阅列表中`)
  else if (duplicated) message.info(`另有 ${duplicated} 个主题已订阅，已跳过`)
  if (errors.length) message.warning(errors.slice(0, 3).join('；'), { duration: 5000 })
}

aiDrawer.register('mqtt', () => ({
  domain: 'mqtt',
  defaultMode: 'ask',
  requireSession: false,
  connected: aiState.value?.status === 'connected',
  context: buildMqttAiContext(aiProfile.value, aiState.value),
  connectionId: aiProfile.value?.id,
  connectionName: aiProfile.value?.name,
  chips: aiChips.value,
  quickPrompts: aiQuickPrompts,
  canApplyPublish: true,
  canApplySubscribe: true,
  onApplyPublish: applyAiPublish,
  onApplySubscribe: applyAiSubscribe,
}))

onBeforeUnmount(() => aiDrawer.unregister('mqtt'))

const SIDE_MIN = 210
const SIDE_MAX = 420
const sideWidth = ref(Number(localStorage.getItem('xb-mqtt-sidebar-width')) || 250)
const sideResizing = ref(false)
let sideMove: ((ev: MouseEvent) => void) | null = null
let sideUp: (() => void) | null = null

const connectedIds = computed(() =>
  sessions.mqttProfiles.map((p) => p.id).filter((id) => sessions.isMqttConnected(id)),
)

const openProfiles = computed(() =>
  mqtt.openIds
    .map((id) => sessions.getMqttProfile(id))
    .filter((p): p is MqttProfile => !!p),
)

async function openSidebarSession(id: string) {
  selectedId.value = id
  if (mqtt.states[id]?.status === 'connecting') return
  const res = await mqtt.connectAndOpenSession(id)
  if (!res.ok && res.error) {
    const p = sessions.getMqttProfile(id)
    const addr = p ? p.host + ':' + p.port : ''
    const reason = res.error.replace(/^连接失败：/, '')
    message.error(addr ? '无法连接到 MQTT（' + addr + '）：' + reason : reason, { duration: 4500 })
  }
}

function closeSidebarSession(id: string) {
  const wasConnected = sessions.isMqttConnected(id)
  mqtt.closeSession(id)
  if (wasConnected) message.info('已断开连接', { duration: 1500 })
}

function stopSideResize() {
  if (sideMove) window.removeEventListener('mousemove', sideMove)
  if (sideUp) window.removeEventListener('mouseup', sideUp)
  sideMove = null
  sideUp = null
  sideResizing.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

function startSideResize(ev: MouseEvent) {
  ev.preventDefault()
  const startX = ev.clientX
  const startW = sideWidth.value
  sideResizing.value = true
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  sideMove = (e: MouseEvent) => {
    sideWidth.value = Math.max(SIDE_MIN, Math.min(SIDE_MAX, startW + e.clientX - startX))
  }
  sideUp = () => {
    localStorage.setItem('xb-mqtt-sidebar-width', String(sideWidth.value))
    stopSideResize()
  }
  window.addEventListener('mousemove', sideMove)
  window.addEventListener('mouseup', sideUp)
}

function pickProfile(p: MqttProfile) {
  mqtt.openSession(p.id)
  showPicker.value = false
}

function openNewMqttWizard() {
  wizardEditing.value = null
  wizardInitialKind.value = 'mqtt'
  showWizard.value = true
}

function onWelcomeEditMqtt(id: string) {
  const p = sessions.getMqttProfile(id)
  if (p) openEditMqtt(p)
}

function openEditMqtt(p: MqttProfile) {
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
    mqtt: { ...defaultMqttExtras(p.mqtt) },
  }
  wizardInitialKind.value = 'mqtt'
  showWizard.value = true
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
    message.success('已保存 MQTT 连接')
    selectedId.value = draft.id
  } catch (e) {
    if (isQuotaLimitError(e)) return
    message.error(String(e))
  }
}

async function onRemoveProfile(id: string) {
  try {
    mqtt.closeSession(id)
    await sessions.removeMqttProfile(id)
    message.success('已删除 MQTT 连接')
  } catch (e) {
    message.error(String(e))
  }
}

function syncPendingOpen() {
  const pid = sessions.pendingOpenId
  if (!pid || !sessions.getMqttProfile(pid)) return
  sessions.clearPendingOpen(pid)
  void openSidebarSession(pid)
}

function ensureSelectedDefault() {
  const validSelected = !!selectedId.value && !!sessions.getMqttProfile(selectedId.value)
  if (validSelected) return
  const activeValid = !!mqtt.activeId && !!sessions.getMqttProfile(mqtt.activeId)
  selectedId.value = activeValid ? mqtt.activeId : (sessions.mqttProfiles[0]?.id ?? null)
}

function bootDefault() {
  syncPendingOpen()
  ensureSelectedDefault()
}

onMounted(() => {
  if (!sessions.loaded) void sessions.init().then(() => bootDefault())
  else bootDefault()
})

onActivated(() => {
  syncPendingOpen()
  ensureSelectedDefault()
})

onUnmounted(() => {
  stopSideResize()
})
</script>

<template>
  <WorkspaceLayout>
    <div class="mqtt-page" :class="{ resizing: sideResizing }">
      <MqttSidebar
        class="conn-sidebar"
        :style="{ width: `${sideWidth}px`, flexBasis: `${sideWidth}px` }"
        :profiles="sessions.mqttProfiles"
        :active-profile-id="selectedId"
        :open-ids="mqtt.openIds"
        :connected-ids="connectedIds"
        @select="(id) => (selectedId = id)"
        @open="openSidebarSession"
        @create="openNewMqttWizard"
        @edit="openEditMqtt"
        @disconnect="closeSidebarSession"
        @remove="onRemoveProfile"
      />

      <div
        class="side-resizer"
        :class="{ active: sideResizing }"
        title="拖动调整宽度"
        @mousedown.prevent="startSideResize"
      />

      <div class="mqtt-main">
        <div v-if="openProfiles.length" class="mqtt-full-bar">
          <NTabs
            :value="mqtt.activeId || ''"
            type="card"
            size="small"
            closable
            class="session-tabs"
            @update:value="(v) => (mqtt.activeId = String(v))"
            @close="(name) => mqtt.closeSession(String(name))"
          >
            <NTabPane v-for="p in openProfiles" :key="p.id" :name="p.id">
              <template #tab>
                <span class="mqtt-tab-title" :title="p.name">
                  <MqttIcon :size="13" />
                  <span class="tab-dot" :class="{ on: sessions.isMqttConnected(p.id) }" />
                  <span class="tab-name">{{ p.name }}</span>
                </span>
              </template>
            </NTabPane>
          </NTabs>
          <NTooltip trigger="hover" placement="bottom" to="body">
            <template #trigger>
              <NButton size="small" quaternary class="tab-plus-btn" @click="showPicker = true">
                <template #icon><NIcon><AddOutline /></NIcon></template>
              </NButton>
            </template>
            打开或新建 MQTT 会话
          </NTooltip>
        </div>

        <div class="mqtt-full-body">
          <MqttWorkspace
            v-for="pid in mqtt.openIds"
            v-show="mqtt.activeId === pid"
            :key="pid"
            :profile-id="pid"
            :active="mqtt.activeId === pid"
          />

          <div v-if="!openProfiles.length" class="mqtt-welcome">
            <WorkbenchWelcome
              kind="mqtt"
              title="MQTT 工作台"
              :profile="selectedProfile || undefined"
              :connecting="selectedProfile ? mqtt.states[selectedProfile.id]?.status === 'connecting' : false"
              :connected="selectedProfile ? sessions.isMqttConnected(selectedProfile.id) : false"
              subtitle="双击左侧连接，开始订阅与调试消息"
              @connect="openSidebarSession"
              @edit="onWelcomeEditMqtt"
              @create="openNewMqttWizard"
            />
          </div>
        </div>
      </div>

      <NModal v-model:show="showPicker" preset="card" title="打开 MQTT 会话" style="width: 520px" :bordered="false">
        <div v-if="sessions.mqttProfiles.length" class="picker-list">
          <div v-for="p in sessions.mqttProfiles" :key="p.id" class="picker-item">
            <MqttIcon :size="30" />
            <div class="picker-meta">
              <div class="picker-name">{{ p.name }}</div>
              <div class="picker-addr">{{ mqttAddressLabel(p) }} · MQTT {{ p.mqtt.version }}</div>
            </div>
            <NTag v-if="mqtt.openIds.includes(p.id)" size="tiny" type="success" :bordered="false">已打开</NTag>
            <NButton size="small" type="primary" secondary @click="pickProfile(p)">打开</NButton>
          </div>
        </div>
        <NEmpty v-else description="还没有保存的 MQTT 连接配置" style="margin: 26px 0" />
        <template #footer>
          <div class="modal-footer-row">
            <NButton size="small" @click="showPicker = false">关闭</NButton>
            <NButton size="small" type="primary" @click="showPicker = false; openNewMqttWizard()">新建 MQTT 连接</NButton>
          </div>
        </template>
      </NModal>

      <NewConnectionWizard
        v-model:show="showWizard"
        :editing="wizardEditing"
        :initial-kind="wizardInitialKind"
        @save="onWizardSave"
      />
    </div>
  </WorkspaceLayout>
</template>

<style scoped>
.mqtt-page {
  display: flex;
  flex-direction: row;
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--xb-surface);
}
.conn-sidebar {
  flex: 0 0 auto;
  min-width: 0;
  max-width: 100%;
}
.mqtt-page.resizing {
  cursor: col-resize;
  user-select: none;
}
.side-resizer {
  position: relative;
  flex: 0 0 8px;
  width: 8px;
  margin: 0 -4px;
  cursor: col-resize;
  z-index: 8;
}
.side-resizer::after {
  content: '';
  position: absolute;
  left: 3px;
  top: 0;
  bottom: 0;
  width: 1px;
  background: transparent;
  transition: background 0.15s ease;
}
.side-resizer:hover::after,
.side-resizer.active::after {
  width: 1px;
  left: 3px;
  background: var(--xb-primary-border);
}
.mqtt-main {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.mqtt-full-bar {
  display: flex;
  align-items: center;
  min-height: 40px;
  padding: 0 10px 0 0;
  background: var(--xb-surface);
  flex-shrink: 0;
}
.session-tabs {
  flex: 1;
  min-width: 0;
  padding: 0 10px;
}
.session-tabs :deep(.n-tabs-nav) {
  margin-bottom: 0;
}
.session-tabs :deep(.n-tabs-tab) {
  font-size: 12px;
  padding: 5px 10px;
}
.session-tabs :deep(.n-tabs-pane-wrapper) {
  display: none;
}
.mqtt-tab-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 190px;
}
.tab-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--xb-text-muted);
  flex-shrink: 0;
}
.tab-dot.on {
  background: #10b981;
}
.tab-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tab-plus-btn {
  margin: 0 4px 0 8px;
  flex-shrink: 0;
}
.mqtt-full-body {
  flex: 1;
  min-height: 0;
  display: flex;
}
.mqtt-welcome {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.picker-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.picker-item {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 10px 12px;
  border: 1px solid var(--xb-border);
  border-radius: 8px;
}
.picker-meta {
  flex: 1;
  min-width: 0;
}
.picker-name {
  font-weight: 600;
  font-size: 13.5px;
}
.picker-addr {
  font-size: 12px;
  color: var(--xb-text-muted);
  font-family: Consolas, monospace;
  margin-top: 2px;
}
.modal-footer-row {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
</style>
