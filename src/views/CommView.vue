<script setup lang="ts">
defineOptions({ name: 'CommView' })

import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  NButton,
  NEmpty,
  NIcon,
  NModal,
  NTabPane,
  NTabs,
  NTag,
  NTooltip,
  useDialog,
  useMessage,
} from 'naive-ui'
import { AddOutline, GitNetworkOutline, GlobeOutline, HardwareChipOutline, ServerOutline } from '@vicons/ionicons5'
import WorkspaceLayout from '@/components/WorkspaceLayout.vue'
import WorkbenchWelcome from '@/components/WorkbenchWelcome.vue'
import { useCommSessionsStore } from '@/stores/commSessions'
import { useAiDrawerStore } from '@/stores/aiDrawer'
import type { CommKind, CommProfile } from '@/utils/commConfig'
import { COMM_KIND_LABEL, commAddressLabel, commProtocolLabel } from '@/utils/commConfig'
import type { AiChipItem, AiQuickPrompt } from '@/components/SqlAiChat.vue'

const CommSidebar = defineAsyncComponent(() => import('@/components/comm/CommSidebar.vue'))
const CommWorkspace = defineAsyncComponent(() => import('@/components/comm/CommWorkspace.vue'))
const CommConnectionModal = defineAsyncComponent(() => import('@/components/comm/CommConnectionModal.vue'))

const route = useRoute()
const message = useMessage()
const dialog = useDialog()
const comm = useCommSessionsStore()
const aiDrawer = useAiDrawerStore()

const selectedId = ref<string | null>(comm.activeId || comm.profiles[0]?.id || null)
const showModal = ref(false)
const editingProfile = ref<CommProfile | null>(null)
const modalInitialKind = ref<CommKind>('serial')
const showPicker = ref(false)

// 侧栏宽度拖拽（与 MQTT 页一致，本地记忆宽度）
const SIDE_MIN = 210
const SIDE_MAX = 420
const sideWidth = ref(Number(localStorage.getItem('xb-comm-sidebar-width')) || 250)
const sideResizing = ref(false)
let sideMove: ((ev: MouseEvent) => void) | null = null
let sideUp: (() => void) | null = null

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
    localStorage.setItem('xb-comm-sidebar-width', String(sideWidth.value))
    stopSideResize()
  }
  window.addEventListener('mousemove', sideMove)
  window.addEventListener('mouseup', sideUp)
}

function tabIconOf(kind: CommKind) {
  if (kind === 'serial') return HardwareChipOutline
  if (kind === 'tcp-client') return GitNetworkOutline
  if (kind === 'tcp-server') return ServerOutline
  return GlobeOutline
}

const openProfiles = computed(() =>
  comm.openIds
    .map((id) => comm.getProfile(id))
    .filter((p): p is CommProfile => !!p),
)

const welcomeProfile = computed(() => comm.getProfile(selectedId.value) || null)
const welcomeAddr = computed(() => {
  const p = welcomeProfile.value
  if (!p) return ''
  const base = p.kind === 'serial' ? `${p.comPort} · ${p.baud}` : commAddressLabel(p)
  return `${base} · ${commProtocolLabel(p)}`
})
const welcomeModel = computed(() => {
  const p = welcomeProfile.value
  if (!p) return undefined
  return { id: p.id, name: p.name, host: welcomeAddr.value, port: undefined }
})

async function openSession(id: string) {
  selectedId.value = id
  if (comm.statusOf(id) === 'connecting') return
  const res = await comm.connectAndOpenSession(id)
  if (!res.ok && res.error) {
    message.error(res.error, { duration: 4000 })
  }
}

function openCreate(initialKind?: CommKind) {
  editingProfile.value = null
  modalInitialKind.value = initialKind || 'serial'
  showModal.value = true
}

function openEditProfile(p: CommProfile) {
  editingProfile.value = JSON.parse(JSON.stringify(p)) as CommProfile
  selectedId.value = p.id
  showModal.value = true
}

function openEdit(id: string) {
  const p = comm.getProfile(id)
  if (p) openEditProfile(p)
}

function onModalSave(p: CommProfile) {
  comm.saveProfile(p)
  selectedId.value = p.id
  message.success(`已保存连接「${p.name}」`)
}

function confirmRemove(id: string) {
  const p = comm.getProfile(id)
  if (!p) return
  dialog.warning({
    title: '删除通信连接',
    content: `确定删除「${p.name}」？关联的会话标签也会一并关闭，此操作不可恢复。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => {
      comm.removeProfile(id)
      if (selectedId.value === id) selectedId.value = comm.activeId || comm.profiles[0]?.id || null
      message.success('已删除通信连接', { duration: 1500 })
    },
  })
}

function pickProfile(p: CommProfile) {
  showPicker.value = false
  void openSession(p.id)
}

watch(
  () => comm.activeId,
  (id) => {
    if (id) selectedId.value = id
  },
)

// 首页或 Ctrl+K 搜索跳转过来时自动连接打开
watch(
  () => [route.name, comm.pendingOpenId] as const,
  ([name, id]) => {
    if (name !== 'comm' || !id) return
    comm.clearPendingOpen()
    void openSession(id)
  },
  { immediate: true },
)

// 串口 / TCP / UDP 调试 AI 域
const aiProfile = computed(() => comm.getProfile(comm.activeId || selectedId.value) || null)

const aiChips = computed<AiChipItem[]>(() => {
  const p = aiProfile.value
  if (!p) return [{ key: 'connection', label: '未选择通信连接', icon: 'terminal' }]
  const st = comm.statusOf(p.id)
  const status = st === 'connected'
    ? p.kind === 'tcp-server' ? `监听中 · ${comm.states[p.id]?.clients.length || 0} 客户端` : '已连接'
    : st === 'connecting' ? '连接中…' : '未连接'
  return [
    { key: 'connection', label: p.name, title: commAddressLabel(p), icon: 'terminal' },
    { key: 'status', label: status, title: `${COMM_KIND_LABEL[p.kind]} · ${commProtocolLabel(p)}`, icon: 'cube' },
  ]
})

const aiQuickPrompts: AiQuickPrompt[] = [
  { id: 'comm-ai-decode', label: '解读最近报文', text: '请解读上下文里最近收发的帧数据，分析协议结构、字段含义与可能的异常。' },
  { id: 'comm-ai-modbus', label: '组 Modbus 指令', text: '帮我组装一条 Modbus 读取保持寄存器的指令（RTU 或 TCP），并解释 CRC 与字节序，放在 ```hex 代码块中。' },
  { id: 'comm-ai-gen', label: '生成测试数据', text: '请按当前通道协议生成一段可用于联调测试的报文（十六进制放 ```hex，文本放 ```text），我可以点「填入发送框」后手动发送。' },
  { id: 'comm-ai-diag', label: '排查收发异常', text: '请结合串口参数、网络连接配置和最近的收发/系统日志，分析收不到数据或数据乱码的原因并给出排查步骤。' },
]

function applyAiPublish(text: string, format: 'json' | 'text' | 'hex') {
  const id = aiProfile.value?.id
  if (!id) {
    message.warning('请先选择通信连接')
    return
  }
  if (!comm.openIds.includes(id) || !comm.states[id]) {
    message.info('请先打开通信工作台会话，再填入发送内容')
    return
  }
  const isHex = format === 'hex'
  comm.fillSendBox(id, text.trim(), isHex ? 'hex' : 'text', 'raw')
  message.success('已填入发送框，请确认帧内容后手动发送')
}

aiDrawer.register('comm', () => ({
  domain: 'comm',
  defaultMode: 'ask',
  requireSession: false,
  connected: aiProfile.value ? comm.statusOf(aiProfile.value.id) === 'connected' : false,
  context: comm.buildAiContextText(aiProfile.value?.id || null),
  connectionId: aiProfile.value?.id,
  connectionName: aiProfile.value?.name,
  chips: aiChips.value,
  quickPrompts: aiQuickPrompts,
  canApplyPublish: true,
  canApplySubscribe: false,
  onApplyPublish: applyAiPublish,
}))

onBeforeUnmount(() => {
  aiDrawer.unregister('comm')
  stopSideResize()
})
</script>

<template>
  <WorkspaceLayout>
    <div class="comm-page" :class="{ resizing: sideResizing }">
      <CommSidebar
        class="conn-sidebar"
        :style="{ width: `${sideWidth}px`, flexBasis: `${sideWidth}px` }"
        :active-profile-id="selectedId"
        @select="(id: string) => (selectedId = id)"
        @open="openSession"
        @create="(kind?: CommKind) => openCreate(kind)"
        @edit="openEditProfile"
        @disconnect="(id: string) => comm.disconnectOnly(id)"
        @remove="confirmRemove"
      />

      <div
        class="side-resizer"
        :class="{ active: sideResizing }"
        title="拖动调整宽度"
        @mousedown.prevent="startSideResize"
      />

      <div class="comm-main">
        <div v-if="openProfiles.length" class="comm-full-bar">
          <NTabs
            :value="comm.activeId || ''"
            type="card"
            size="small"
            closable
            class="session-tabs"
            @update:value="(v) => (comm.activeId = String(v))"
            @close="(name) => comm.closeSession(String(name))"
          >
            <NTabPane v-for="p in openProfiles" :key="p.id" :name="p.id" :render-pane="false">
              <template #tab>
                <span class="comm-tab-title" :title="p.name">
                  <NIcon size="13"><component :is="tabIconOf(p.kind)" /></NIcon>
                  <span class="tab-dot" :class="{ on: comm.statusOf(p.id) === 'connected' }" />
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
            打开或新建通信会话
          </NTooltip>
        </div>

        <div class="comm-full-body">
          <CommWorkspace
            v-for="pid in comm.openIds"
            v-show="comm.activeId === pid"
            :key="pid"
            :profile-id="pid"
            @edit="openEditProfile"
            @reconnect="openSession"
            @disconnect="(id: string) => comm.disconnectOnly(id)"
          />

          <div v-if="!openProfiles.length" class="comm-welcome">
            <WorkbenchWelcome
              kind="comm"
              title="通信调试工作台"
              :profile="welcomeModel"
              :connecting="welcomeProfile ? comm.statusOf(welcomeProfile.id) === 'connecting' : false"
              :connected="welcomeProfile ? comm.statusOf(welcomeProfile.id) === 'connected' : false"
              subtitle="双击左侧连接，开始串口与 TCP / UDP 调试"
              @connect="openSession"
              @edit="openEdit"
              @create="openCreate()"
            />
          </div>
        </div>
      </div>

      <NModal v-model:show="showPicker" preset="card" title="打开通信会话" style="width: 540px" :bordered="false">
        <div v-if="comm.profiles.length" class="picker-list">
          <div v-for="p in comm.profiles" :key="p.id" class="picker-item">
            <NIcon size="24" color="var(--xb-primary)"><HardwareChipOutline /></NIcon>
            <div class="picker-meta">
              <div class="picker-name">{{ p.name }}</div>
              <div class="picker-addr">{{ commAddressLabel(p) }} · {{ COMM_KIND_LABEL[p.kind] }} · {{ commProtocolLabel(p) }}</div>
            </div>
            <NTag v-if="comm.openIds.includes(p.id)" size="tiny" type="success" :bordered="false">已打开</NTag>
            <NButton size="small" type="primary" secondary @click="pickProfile(p)">打开</NButton>
          </div>
        </div>
        <NEmpty v-else description="还没有保存的通信连接配置" style="margin: 26px 0" />
        <template #footer>
          <div class="modal-footer-row">
            <NButton size="small" @click="showPicker = false">关闭</NButton>
            <NButton size="small" type="primary" @click="showPicker = false; openCreate()">新建通信连接</NButton>
          </div>
        </template>
      </NModal>

      <CommConnectionModal
        v-model:show="showModal"
        :editing="editingProfile"
        :initial-kind="modalInitialKind"
        @save="onModalSave"
      />
    </div>
  </WorkspaceLayout>
</template>

<style scoped>
.comm-page {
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
.conn-sidebar { flex: 0 0 auto; min-width: 0; max-width: 100%; }
.comm-page.resizing { cursor: col-resize; user-select: none; }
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
.comm-main {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.comm-full-bar {
  display: flex;
  align-items: center;
  min-height: 40px;
  padding: 0 10px 0 0;
  background: var(--xb-surface);
  flex-shrink: 0;
}
.session-tabs { flex: 1; min-width: 0; padding: 0 10px; }
.session-tabs :deep(.n-tabs-nav) { margin-bottom: 0; }
.session-tabs :deep(.n-tabs-tab) { font-size: 12px; padding: 5px 10px; }
.session-tabs :deep(.n-tabs-pane-wrapper) { display: none; }
.comm-tab-title { display: inline-flex; align-items: center; gap: 6px; max-width: 190px; }
.tab-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--xb-text-muted); flex-shrink: 0; }
.tab-dot.on { background: #10b981; }
.tab-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tab-plus-btn { margin: 0 4px 0 8px; flex-shrink: 0; }
.comm-full-body { flex: 1; min-height: 0; display: flex; }
.comm-welcome { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.picker-list { display: flex; flex-direction: column; gap: 8px; max-height: 380px; overflow: auto; }
.picker-item {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 10px 12px;
  border: 1px solid var(--xb-border);
  border-radius: 8px;
}
.picker-meta { flex: 1; min-width: 0; }
.picker-name { font-weight: 600; font-size: 13.5px; }
.picker-addr { font-size: 12px; color: var(--xb-text-muted); font-family: Consolas, monospace; margin-top: 2px; }
.modal-footer-row { display: flex; justify-content: flex-end; gap: 10px; }
</style>
