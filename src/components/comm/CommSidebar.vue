<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  NAlert,
  NButton,
  NCheckbox,
  NDropdown,
  NIcon,
  NInput,
  NModal,
  NPopconfirm,
  NRadio,
  NRadioGroup,
  NTooltip,
  useMessage,
  type DropdownOption,
} from 'naive-ui'
import {
  AddOutline,
  CreateOutline,
  DownloadOutline,
  GitNetworkOutline,
  GlobeOutline,
  HardwareChipOutline,
  SearchOutline,
  ServerOutline,
  TrashOutline,
  ArrowUpOutline,
} from '@vicons/ionicons5'
import { useCommSessionsStore, type CommCommandItem } from '@/stores/commSessions'
import { buildCommConfigBackup, downloadTextFile, parseCommConfigBackup, timeFileStamp } from '@/utils/commExport'
import {
  COMM_KIND_BADGE,
  commAddressLabel,
  commProtocolLabel,
  type CommKind,
  type CommProfile,
} from '@/utils/commConfig'
import { menuIcon } from '@/components/icons/lucideIcons'

defineProps<{
  activeProfileId: string | null
}>()

const emit = defineEmits<{
  select: [profileId: string]
  open: [profileId: string]
  create: [kind?: CommKind]
  edit: [profile: CommProfile]
  disconnect: [profileId: string]
  remove: [profileId: string]
}>()

const comm = useCommSessionsStore()
const message = useMessage()

const search = ref('')
const ctxMenu = ref({ show: false, x: 0, y: 0, profileId: '' })

const kindOptions: { label: string; key: CommKind }[] = [
  { label: '串口连接', key: 'serial' },
  { label: 'TCP 客户端', key: 'tcp-client' },
  { label: 'TCP 服务端', key: 'tcp-server' },
  { label: 'UDP 通道', key: 'udp' },
]

function matches(p: CommProfile): boolean {
  const q = search.value.trim().toLowerCase()
  if (!q) return true
  return (
    p.name.toLowerCase().includes(q) ||
    commAddressLabel(p).toLowerCase().includes(q) ||
    (p.group || '').toLowerCase().includes(q) ||
    COMM_KIND_BADGE[p.kind].toLowerCase().includes(q)
  )
}

const visibleProfiles = computed(() => comm.profiles.filter(matches))
const connectedCount = computed(() =>
  comm.profiles.filter((p) => comm.statusOf(p.id) === 'connected').length,
)

const ctxOptions = computed<DropdownOption[]>(() => {
  const id = ctxMenu.value.profileId
  const st = comm.statusOf(id)
  const connected = st === 'connected'
  return [
    { label: '打开连接', key: 'open', icon: menuIcon('zap'), disabled: connected || st === 'connecting' },
    { label: '断开连接', key: 'disconnect', icon: menuIcon('unplug'), disabled: !connected && st !== 'connecting' },
    { type: 'divider', key: 'd1' },
    { label: '编辑配置', key: 'edit', icon: menuIcon('settings-2') },
    { label: '复制地址', key: 'copy', icon: menuIcon('copy') },
    { type: 'divider', key: 'd2' },
    { label: '删除连接', key: 'remove', icon: menuIcon('trash-2', '#d03050') },
  ]
})

function openCtxMenu(e: MouseEvent, p: CommProfile) {
  emit('select', p.id)
  ctxMenu.value = {
    show: true,
    x: Math.max(8, Math.min(e.clientX, window.innerWidth - 200)),
    y: Math.max(8, Math.min(e.clientY, window.innerHeight - 280)),
    profileId: p.id,
  }
}

async function copyAddress(p: CommProfile) {
  try {
    await navigator.clipboard.writeText(commAddressLabel(p))
    message.success('已复制连接地址')
  } catch {
    message.error('复制失败')
  }
}

function onCtxSelect(key: string) {
  const id = ctxMenu.value.profileId
  const p = comm.getProfile(id)
  ctxMenu.value.show = false
  if (!p) return
  if (key === 'open') emit('open', id)
  else if (key === 'disconnect') emit('disconnect', id)
  else if (key === 'edit') emit('edit', p)
  else if (key === 'copy') void copyAddress(p)
  else if (key === 'remove') emit('remove', id)
}

// ── 连接配置导入 / 导出 ──
const importFileInput = ref<HTMLInputElement | null>(null)
const showImportModal = ref(false)
const importMode = ref<'merge' | 'overwrite'>('merge')
const importIncludeCmds = ref(false)
const importData = ref<{ profiles: CommProfile[]; commands: CommCommandItem[]; invalidCount: number; fileName: string } | null>(null)
let importIdSeq = 0
const nextParseId = () => `parse-${Date.now().toString(36)}-${++importIdSeq}`

const importMergeStats = computed(() => {
  const list = importData.value?.profiles || []
  const ids = new Set(comm.profiles.map((p) => p.id))
  const updateCount = list.filter((p) => ids.has(p.id)).length
  return { addCount: list.length - updateCount, updateCount }
})

function exportBackup() {
  const text = buildCommConfigBackup(comm.profiles, comm.commands)
  downloadTextFile(`xboard-comm-config-${timeFileStamp()}.json`, text, 'application/json;charset=utf-8')
  message.success(`已导出 ${comm.profiles.length} 条连接配置与 ${comm.commands.length} 条指令库记录`)
}

function triggerImportPick() {
  importFileInput.value?.click()
}

async function onImportFileChange(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const parsed = parseCommConfigBackup(await file.text(), nextParseId)
    importData.value = { ...parsed, fileName: file.name }
    importMode.value = 'merge'
    importIncludeCmds.value = false
    showImportModal.value = true
  } catch (err) {
    message.error(err instanceof Error ? err.message : '配置文件解析失败', { duration: 4500 })
  }
}

function confirmImport() {
  const data = importData.value
  if (!data) return
  const res = comm.importProfiles(data.profiles, importMode.value)
  let extra = ''
  if (importIncludeCmds.value && data.commands.length) {
    extra = `，同步指令库 ${comm.importCommands(data.commands)} 条`
  }
  if (importMode.value === 'overwrite') message.success(`已替换为 ${data.profiles.length} 条连接配置${extra}`)
  else message.success(`导入完成：新增 ${res.added} 条、更新 ${res.updated} 条${extra}`)
  if (data.profiles[0]) emit('select', data.profiles[0].id)
  showImportModal.value = false
}

function kindText(p: CommProfile): string {
  if (p.kind === 'serial') return '串口'
  if (p.kind === 'tcp-client') return 'TCP'
  if (p.kind === 'tcp-server') return 'TCP-S'
  return 'UDP'
}

function hostLine(p: CommProfile): string {
  if (p.kind === 'tcp-server') return `TCP-S · ${p.localHost}:${p.localPort}`
  return `${kindText(p)} · ${commAddressLabel(p)}`
}

function iconOf(kind: CommKind) {
  if (kind === 'serial') return HardwareChipOutline
  if (kind === 'tcp-client') return GitNetworkOutline
  if (kind === 'tcp-server') return ServerOutline
  return GlobeOutline
}
</script>

<template>
  <div class="session-sidebar">
    <div class="sidebar-header">
      <NInput v-model:value="search" size="small" clearable placeholder="搜索连接" class="head-search">
        <template #prefix>
          <NIcon :size="14"><SearchOutline /></NIcon>
        </template>
      </NInput>
      <NDropdown trigger="click" :options="kindOptions" @select="(key) => emit('create', key as CommKind)">
        <NButton secondary type="primary" size="small" title="新建通信连接">
          <template #icon><NIcon><AddOutline /></NIcon></template>
          新建
        </NButton>
      </NDropdown>
    </div>

    <div class="list-summary">
      <span>连接列表 · {{ visibleProfiles.length }}</span>
      <div class="ls-right">
        <span v-if="comm.profiles.length" class="ls-conn-count">{{ connectedCount }} 已连接</span>
        <NTooltip trigger="hover" to="body">
          <template #trigger>
            <NButton text size="tiny" class="ls-tool-btn" title="导出全部连接配置与指令库为 JSON" @click="exportBackup">
              <template #icon><NIcon :size="12"><DownloadOutline /></NIcon></template>
              导出
            </NButton>
          </template>
          导出全部连接配置（含指令库）为 JSON 备份文件
        </NTooltip>
        <NTooltip trigger="hover" to="body">
          <template #trigger>
            <NButton text size="tiny" class="ls-tool-btn" title="从 JSON 导入连接配置" @click="triggerImportPick">
              <template #icon><NIcon :size="12"><ArrowUpOutline /></NIcon></template>
              导入
            </NButton>
          </template>
          从 JSON 备份文件导入连接配置（支持合并或覆盖）
        </NTooltip>
      </div>
    </div>
    <input ref="importFileInput" type="file" accept=".json,application/json" style="display: none" @change="onImportFileChange" />

    <NModal v-model:show="showImportModal" preset="card" title="导入连接配置" style="width: 500px" :bordered="false">
      <div v-if="importData" class="imp-body">
        <div class="imp-file mono" :title="importData.fileName">{{ importData.fileName }}</div>
        <div class="imp-summary">
          识别到 <b>{{ importData.profiles.length }}</b> 条有效连接配置
          <span v-if="importData.invalidCount" class="imp-warn">（已过滤 {{ importData.invalidCount }} 条无效项）</span>
          <span v-if="importData.commands.length">，附带 {{ importData.commands.length }} 条指令库记录</span>
        </div>
        <div class="imp-label">导入方式</div>
        <NRadioGroup v-model:value="importMode" class="imp-radios">
          <NRadio value="merge">
            合并追加（按 ID 匹配：新增 {{ importMergeStats.addCount }} 条、更新已有 {{ importMergeStats.updateCount }} 条，保留现有其他连接）
          </NRadio>
          <NRadio value="overwrite">
            全量覆盖（清空当前 {{ comm.profiles.length }} 条配置并替换为导入的 {{ importData.profiles.length }} 条；不在新列表中的已打开会话会断开并关闭）
          </NRadio>
        </NRadioGroup>
        <NCheckbox
          v-if="importData.commands.length"
          v-model:checked="importIncludeCmds"
          size="small"
          class="imp-cmd-cb"
        >同时合并导入附带的 {{ importData.commands.length }} 条指令库记录（同 ID 覆盖）</NCheckbox>
        <NAlert v-if="importMode === 'overwrite'" type="warning" :bordered="false" size="small" style="margin-top: 10px">
          覆盖会替换当前连接列表，建议先点「导出」备份当前配置。
        </NAlert>
      </div>
      <template #footer>
        <div class="imp-footer">
          <NButton size="small" quaternary @click="showImportModal = false">取消</NButton>
          <NButton size="small" :type="importMode === 'overwrite' ? 'warning' : 'primary'" @click="confirmImport">
            {{ importMode === 'overwrite' ? '确认覆盖导入' : '确认合并导入' }}
          </NButton>
        </div>
      </template>
    </NModal>

    <div class="session-list">
      <div v-if="!comm.profiles.length" class="conn-empty" @click="emit('create', 'serial')">
        <span>点击新建添加通信连接</span>
      </div>
      <div v-else-if="!visibleProfiles.length" class="conn-empty">
        <span>没有匹配的连接</span>
      </div>
      <template v-else>
        <div
          v-for="p in visibleProfiles"
          :key="p.id"
          class="session-item"
          title="单击选中，双击连接并打开调试标签，右键更多操作"
          :class="{
            active: activeProfileId === p.id,
            connected: comm.statusOf(p.id) === 'connected',
            opened: comm.openIds.includes(p.id),
          }"
          @click="emit('select', p.id)"
          @dblclick.stop="emit('open', p.id)"
          @contextmenu.prevent.stop="openCtxMenu($event, p)"
        >
          <div class="session-icon">
            <NIcon :size="18" color="var(--xb-text-secondary)">
              <component :is="iconOf(p.kind)" />
            </NIcon>
          </div>
          <span class="conn-dot" :class="{ on: comm.statusOf(p.id) === 'connected' }" />
          <div class="session-info">
            <span class="session-name" :title="p.name">{{ p.name }}</span>
            <span class="session-host" :title="`${commProtocolLabel(p)} · ${commAddressLabel(p)}`">{{ hostLine(p) }}</span>
          </div>
          <div class="session-actions" @click.stop>
            <NTooltip trigger="hover" placement="top" to="body">
              <template #trigger>
                <NButton quaternary circle size="tiny" @click="emit('edit', p)">
                  <template #icon><NIcon><CreateOutline /></NIcon></template>
                </NButton>
              </template>
              编辑配置
            </NTooltip>
            <NPopconfirm to="body" @positive-click="emit('remove', p.id)">
              <template #trigger>
                <NButton quaternary circle size="tiny" title="删除连接" @click.stop>
                  <template #icon><NIcon><TrashOutline /></NIcon></template>
                </NButton>
              </template>
              确定删除该连接？
            </NPopconfirm>
          </div>
        </div>
      </template>
    </div>

    <NDropdown
      trigger="manual"
      placement="bottom-start"
      to="body"
      :show="ctxMenu.show"
      :x="ctxMenu.x"
      :y="ctxMenu.y"
      :options="ctxOptions"
      @clickoutside="ctxMenu.show = false"
      @select="onCtxSelect"
    />
  </div>
</template>

<style scoped>
/* 与 MqttSidebar / SessionSidebar 完全一致的原生侧栏样式 */
.session-sidebar {
  height: 100%;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--xb-border);
  background: var(--xb-surface);
  overflow: hidden;
}
.sidebar-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 10px 8px;
  border-bottom: 1px solid var(--xb-border);
  flex-shrink: 0;
}
.head-search {
  flex: 1 1 0;
  min-width: 0;
}
.list-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px 4px 14px;
  font-size: 11px;
  color: var(--xb-text-secondary);
}
.ls-right { display: flex; align-items: center; gap: 6px; }
.ls-conn-count { margin-right: 2px; color: var(--xb-text-muted); }
.ls-tool-btn { font-size: 11px; color: var(--xb-text-secondary); }
.ls-tool-btn:hover { color: var(--xb-primary); }
.imp-body { display: flex; flex-direction: column; gap: 8px; }
.imp-file { font-size: 12px; color: var(--xb-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.imp-summary { font-size: 13px; color: var(--xb-text); }
.imp-warn { color: #d98a00; font-size: 12px; }
.imp-label { font-size: 12px; font-weight: 600; color: var(--xb-text); margin-top: 4px; }
.imp-radios { display: flex; flex-direction: column; gap: 8px; }
.imp-radios :deep(.n-radio) { align-items: flex-start; }
.imp-radios :deep(.n-radio__label) { font-size: 12.5px; line-height: 1.5; white-space: normal; }
.imp-cmd-cb { margin-top: 4px; }
.imp-footer { display: flex; align-items: center; justify-content: flex-end; gap: 10px; }
.session-list {
  overscroll-behavior: none;
  flex: 1 1 0;
  overflow-y: auto;
  padding: 8px;
  background: var(--xb-surface);
  min-height: 0;
}
.session-item {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 54px;
  position: relative;
  box-sizing: border-box;
  padding: 0 10px;
  border-radius: 8px;
  cursor: pointer;
  margin-bottom: 4px;
  border: 1px solid transparent;
  min-width: 0;
  transition: background 0.15s;
}
.session-item:hover {
  background: var(--xb-surface-inset);
}
.session-item.active {
  background: var(--xb-primary-soft);
  border-color: var(--xb-primary-border);
}
.session-icon {
  flex-shrink: 0;
  margin-right: 4px;
  width: 30px;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background: var(--xb-surface-inset);
}
.conn-dot {
  position: absolute;
  top: 35px;
  left: 35px;
  outline: 2px solid var(--xb-surface);
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #d1d5db;
  flex-shrink: 0;
}
.conn-dot.on {
  background: #10b981;
  box-shadow: 0 0 0 2px rgba(16, 185, 129, 0.3);
}
.session-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.session-name {
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--xb-text);
}
.session-host {
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11px;
  color: var(--xb-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.session-actions {
  display: none;
  align-items: center;
  flex-shrink: 0;
}
.session-item:hover .session-actions {
  display: flex;
}
.conn-empty {
  padding: 28px 10px;
  text-align: center;
  font-size: 12px;
  color: var(--xb-text-muted);
  cursor: pointer;
  border-radius: 8px;
}
.conn-empty:hover {
  background: var(--xb-surface-inset);
}
</style>
