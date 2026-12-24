<script setup lang="ts">
import { computed, onActivated, onMounted, onUnmounted, ref } from 'vue'
import { NButton, NEmpty, NIcon, NModal, NTabPane, NTabs, NTag, NTooltip, useMessage } from 'naive-ui'
import { AddOutline } from '@vicons/ionicons5'
import WorkspaceLayout from '@/components/WorkspaceLayout.vue'
import MqttIcon from '@/components/MqttIcon.vue'
import MqttSidebar from '@/components/MqttSidebar.vue'
import MqttWorkspace from '@/components/MqttWorkspace.vue'
import NewConnectionWizard from '@/components/NewConnectionWizard.vue'
import { useSessionsStore, isQuotaLimitError } from '@/stores/sessions'
import { useMqttSessionsStore } from '@/stores/mqttSessions'
import { defaultMqttExtras, mqttAddressLabel, type MqttProfile } from '@/utils/mqttConfig'
import type { ConnDraft } from '@/utils/connectionKinds'

defineOptions({ name: 'MqttView' })

const sessions = useSessionsStore()
const mqtt = useMqttSessionsStore()
const message = useMessage()

const showPicker = ref(false)
const showWizard = ref(false)
const wizardEditing = ref<ConnDraft | null>(null)
const wizardInitialKind = ref<string | undefined>(undefined)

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

function openSidebarSession(id: string) {
  mqtt.openSession(id)
}

function stopSideResize() {
  if (sideMove) window.removeEventListener('mousemove', sideMove)
  if (sideUp) window.removeEventListener('mouseup', sideUp)
  sideMove = null
  sideUp = null
  sideResizing.value = false
}

function startSideResize(ev: MouseEvent) {
  ev.preventDefault()
  const startX = ev.clientX
  const startW = sideWidth.value
  sideResizing.value = true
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
      port: draft.port || (mqttCfg.protocol === 'mqtts' ? 8883 : 1883),
      username: draft.username || '',
      password: draft.password || '',
      mqtt: mqttCfg,
    })
    showWizard.value = false
    wizardEditing.value = null
    message.success('已保存 MQTT 连接')
    mqtt.openSession(draft.id)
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
  mqtt.openSession(pid)
}

function bootDefault() {
  syncPendingOpen()
  if (!mqtt.openIds.length && sessions.mqttProfiles.length) {
    mqtt.openSession(sessions.mqttProfiles[0]!.id)
  }
}

onMounted(() => {
  if (!sessions.loaded) void sessions.init().then(() => bootDefault())
  else bootDefault()
})

onActivated(() => {
  syncPendingOpen()
})

onUnmounted(() => {
  stopSideResize()
})
</script>

<template>
  <WorkspaceLayout>
    <div class="mqtt-page">
      <MqttSidebar
        class="conn-sidebar"
        :style="{ width: `${sideWidth}px`, flexBasis: `${sideWidth}px` }"
        :profiles="sessions.mqttProfiles"
        :active-profile-id="mqtt.activeId"
        :open-ids="mqtt.openIds"
        :connected-ids="connectedIds"
        @open="openSidebarSession"
        @create="openNewMqttWizard"
        @edit="openEditMqtt"
        @connect="(id) => void mqtt.connectSession(id)"
        @disconnect="(id) => mqtt.disconnectSession(id)"
        @remove="onRemoveProfile"
      />

      <div
        class="side-resizer"
        :class="{ active: sideResizing }"
        title="拖动调整宽度"
        @mousedown="startSideResize"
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
            <div class="welcome-card">
              <MqttIcon :size="48" />
              <h3>MQTT 调试工作台</h3>
              <p class="welcome-desc">
                在左侧连接列表中单击一条 MQTT 连接即可打开调试标签。<br />
                支持多连接并行、主题订阅过滤、报文格式转换与批量发布调试。
              </p>
              <div class="welcome-actions">
                <NButton type="primary" size="medium" @click="openNewMqttWizard">
                  <template #icon><NIcon><AddOutline /></NIcon></template>
                  新建 MQTT 连接
                </NButton>
                <NButton size="medium" :disabled="!sessions.mqttProfiles.length" @click="showPicker = true">
                  打开已有连接 ({{ sessions.mqttProfiles.length }})
                </NButton>
              </div>
            </div>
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
  width: 2px;
  background: var(--xb-border);
  opacity: 0;
  transition: opacity 0.15s;
}
.side-resizer:hover::after,
.side-resizer.active::after {
  opacity: 1;
  background: var(--xb-primary);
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
  padding: 6px 12px 0;
  background: var(--xb-surface);
  border-bottom: 1px solid var(--xb-border);
  flex-shrink: 0;
}
.session-tabs {
  flex: 1;
  min-width: 0;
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
  margin: 0 4px 6px 8px;
  flex-shrink: 0;
}
.mqtt-full-body {
  flex: 1;
  min-height: 0;
  display: flex;
}
.mqtt-welcome {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
}
.welcome-card {
  max-width: 520px;
  background: var(--xb-surface);
  border: 1px solid var(--xb-border);
  border-radius: 14px;
  padding: 34px 36px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.welcome-card h3 {
  margin: 14px 0 10px;
  font-size: 18px;
}
.welcome-desc {
  margin: 0 0 22px;
  font-size: 13px;
  color: var(--xb-text-secondary);
  line-height: 1.8;
}
.welcome-actions {
  display: flex;
  gap: 12px;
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
