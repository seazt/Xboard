<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  NButton,
  NDropdown,
  NIcon,
  NInput,
  NPopconfirm,
  type DropdownOption,
} from 'naive-ui'
import { AddOutline, CreateOutline, SearchOutline, TrashOutline } from '@vicons/ionicons5'
import MqttIcon from '@/components/MqttIcon.vue'
import { menuIcon } from '@/components/icons/lucideIcons'
import { useMessage } from 'naive-ui'
import { mqttAddressLabel, type MqttProfile } from '@/utils/mqttConfig'

const props = defineProps<{
  profiles: MqttProfile[]
  activeProfileId: string | null
  openIds: string[]
  connectedIds: string[]
}>()

const emit = defineEmits<{
  open: [profileId: string]
  create: []
  edit: [profile: MqttProfile]
  connect: [profileId: string]
  disconnect: [profileId: string]
  remove: [profileId: string]
}>()

const message = useMessage()
const search = ref('')
const ctxMenu = ref({ show: false, x: 0, y: 0, profileId: '' })

const visibleProfiles = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return props.profiles
  return props.profiles.filter(
    (p) =>
      p.name.toLowerCase().includes(q) ||
      hostLine(p).toLowerCase().includes(q) ||
      mqttAddressLabel(p).toLowerCase().includes(q),
  )
})

function hostLine(p: MqttProfile) {
  return `${p.mqtt.protocol || 'mqtt'}://${p.host}:${p.port}`
}

const ctxOptions = computed<DropdownOption[]>(() => {
  const id = ctxMenu.value.profileId
  const connected = props.connectedIds.includes(id)
  return [
    { label: '打开调试标签', key: 'open', icon: menuIcon('zap') },
    connected
      ? { label: '断开连接', key: 'disconnect', icon: menuIcon('unplug') }
      : { label: '立即连接', key: 'connect', icon: menuIcon('zap') },
    { type: 'divider', key: 'd-1' },
    { label: '编辑配置', key: 'edit', icon: menuIcon('settings-2') },
    { label: '复制地址', key: 'copy', icon: menuIcon('copy') },
    { type: 'divider', key: 'd-2' },
    { label: '删除连接', key: 'remove', icon: menuIcon('trash-2', '#d03050') },
  ]
})

function openCtxMenu(e: MouseEvent, p: MqttProfile) {
  const x = Math.max(8, Math.min(e.clientX, window.innerWidth - 200))
  const y = Math.max(8, Math.min(e.clientY, window.innerHeight - 280))
  ctxMenu.value = { show: true, x, y, profileId: p.id }
}

async function copyAddress(p: MqttProfile) {
  try {
    await navigator.clipboard.writeText(mqttAddressLabel(p))
    message.success('已复制连接地址')
  } catch {
    message.error('复制失败')
  }
}

function onCtxSelect(key: string) {
  const id = ctxMenu.value.profileId
  const profile = props.profiles.find((p) => p.id === id)
  ctxMenu.value.show = false
  if (!profile) return
  if (key === 'open') emit('open', id)
  else if (key === 'connect') emit('connect', id)
  else if (key === 'disconnect') emit('disconnect', id)
  else if (key === 'edit') emit('edit', profile)
  else if (key === 'copy') void copyAddress(profile)
  else if (key === 'remove') emit('remove', id)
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
      <NButton secondary type="primary" size="small" title="新建 MQTT 连接" @click="emit('create')">
        <template #icon><NIcon><AddOutline /></NIcon></template>
        新建
      </NButton>
    </div>

    <div v-if="profiles.length" class="list-summary">
      <span>连接列表 · {{ visibleProfiles.length }}</span>
      <span>{{ connectedIds.length }} 已连接</span>
    </div>

    <div class="session-list">
      <div v-if="!profiles.length" class="conn-empty" @click="emit('create')">
        <span>点击新建添加 MQTT 连接</span>
      </div>
      <div v-else-if="!visibleProfiles.length" class="conn-empty">
        <span>没有匹配的连接</span>
      </div>
      <template v-else>
        <div
          v-for="p in visibleProfiles"
          :key="p.id"
          class="session-item"
          title="单击打开调试标签，右键管理"
          :class="{
            active: activeProfileId === p.id,
            connected: connectedIds.includes(p.id),
            opened: openIds.includes(p.id),
          }"
          @click="emit('open', p.id)"
          @dblclick.stop="emit('open', p.id)"
          @contextmenu.prevent.stop="openCtxMenu($event, p)"
        >
          <div class="session-icon">
            <MqttIcon :size="22" />
          </div>
          <span
            class="conn-dot"
            :class="{ on: connectedIds.includes(p.id) }"
          />
          <div class="session-info">
            <span class="session-name" :title="p.name">{{ p.name }}</span>
            <span class="session-host" :title="hostLine(p)">
              {{ (p.mqtt.version || '3.1.1').startsWith('5') ? 'MQTT5' : 'MQTT' }} · {{ p.host }}:{{ p.port }}
            </span>
          </div>
          <div class="session-actions" @click.stop>
            <NButton quaternary circle size="tiny" title="编辑配置" @click="emit('edit', p)">
              <template #icon><NIcon><CreateOutline /></NIcon></template>
            </NButton>
            <NPopconfirm to="body" @positive-click="emit('remove', p.id)">
              <template #trigger>
                <NButton quaternary circle size="tiny" title="删除连接">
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
.session-sidebar {
  height: 100%;
  display: flex;
  flex-direction: column;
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
  justify-content: space-between;
  padding: 12px 14px 2px;
  font-size: 11px;
  color: var(--xb-text-secondary);
}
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
  font-family: ui-monospace, monospace;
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
