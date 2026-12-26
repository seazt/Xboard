<script setup lang="ts">
defineOptions({ name: 'ConnQuickSwitch' })

import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { NEmpty, NIcon, NInput, NModal, NScrollbar, type InputInst } from 'naive-ui'
import { DesktopOutline, HardwareChipOutline, SearchOutline } from '@vicons/ionicons5'
import DbEngineIcon from '@/components/DbEngineIcon.vue'
import MqttIcon from '@/components/MqttIcon.vue'
import { useSessionsStore } from '@/stores/sessions'
import { useMqttSessionsStore } from '@/stores/mqttSessions'
import { useCommSessionsStore } from '@/stores/commSessions'
import { useConnOrganizerStore } from '@/stores/connOrganizer'
import { buildCommConnItems, buildConnList, groupLabelOf, matchesConnSearch, sortConnItems, type ConnListItem } from '@/utils/connListModel'

const router = useRouter()
const sessions = useSessionsStore()
const organizer = useConnOrganizerStore()
const mqttSessions = useMqttSessionsStore()
const commStore = useCommSessionsStore()

const query = ref('')
const activeIndex = ref(0)
const inputRef = ref<InputInst | null>(null)
const listRef = ref<HTMLElement | null>(null)

const allItems = computed(() => [...buildConnList(sessions), ...buildCommConnItems(commStore)])
const results = computed(() => {
  const matched = allItems.value.filter((item) =>
    matchesConnSearch(item, groupLabelOf(item, organizer.groupNameOf(item.id)), query.value),
  )
  return sortConnItems(matched, organizer)
})

const show = computed({
  get: () => organizer.quickSwitchVisible,
  set: (v: boolean) => {
    organizer.quickSwitchVisible = v
  },
})

watch(
  () => organizer.quickSwitchVisible,
  (open) => {
    if (!open) return
    query.value = ''
    activeIndex.value = 0
    if (!sessions.loaded) void sessions.init()
    nextTick(() => {
      inputRef.value?.focus()
      window.setTimeout(() => inputRef.value?.focus(), 80)
    })
  },
)

watch(query, () => {
  activeIndex.value = 0
})

function scrollActiveIntoView() {
  nextTick(() => {
    const root = listRef.value
    if (!root) return
    const el = root.querySelectorAll<HTMLElement>('.qs-item')[activeIndex.value]
    el?.scrollIntoView({ block: 'nearest' })
  })
}

function close() {
  organizer.quickSwitchVisible = false
}

function openItem(item: ConnListItem | undefined) {
  if (!item) return
  organizer.touchLastUsed(item.id)
  localStorage.setItem('xb-home-selected-id', item.id)
  close()
  if (item.kind === 'mqtt') {
    mqttSessions.openSession(item.id)
    router.push({ name: 'mqtt' })
    return
  }
  if (item.kind === 'comm') {
    commStore.requestOpen(item.id)
    router.push({ name: 'comm' })
    return
  }
  sessions.requestOpen(item.id)
  if (item.kind === 'ssh') router.push({ name: 'ftp' })
  else router.push({ name: 'database' })
}

function onInputKeydown(e: KeyboardEvent) {
  const total = results.value.length
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    e.stopPropagation()
    if (!total) return
    activeIndex.value = (activeIndex.value + 1) % total
    scrollActiveIntoView()
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    e.stopPropagation()
    if (!total) return
    activeIndex.value = (activeIndex.value - 1 + total) % total
    scrollActiveIntoView()
  } else if (e.key === 'Enter') {
    e.preventDefault()
    e.stopPropagation()
    openItem(results.value[activeIndex.value] || results.value[0])
  } else if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    close()
  }
}

function onGlobalKeydown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
    if (e.repeat) {
      e.preventDefault()
      return
    }
    e.preventDefault()
    e.stopPropagation()
    organizer.quickSwitchVisible = !organizer.quickSwitchVisible
  }
}

onMounted(() => {
  window.addEventListener('keydown', onGlobalKeydown, true)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onGlobalKeydown, true)
})
</script>

<template>
  <NModal
    :show="show"
    :auto-focus="true"
    :close-on-esc="true"
    :style="{ width: '640px', maxWidth: 'calc(100vw - 32px)' }"
    @update:show="(v: boolean) => { if (!v) close() }"
  >
    <div class="qs-panel">
      <div class="qs-input-wrap">
        <NInput
          ref="inputRef"
          v-model:value="query"
          size="large"
          clearable
          placeholder="搜索名称、IP、类型或分组…"
          @keydown="onInputKeydown"
        >
          <template #prefix>
            <NIcon :size="18" color="var(--xb-primary)"><SearchOutline /></NIcon>
          </template>
          <template #suffix>
            <span class="qs-esc">ESC</span>
          </template>
        </NInput>
      </div>

      <div class="qs-list-area">
        <NScrollbar v-if="results.length" style="max-height: 360px">
          <div ref="listRef" class="qs-list">
            <div
              v-for="(item, idx) in results"
              :key="item.id"
              class="qs-item"
              :class="{ on: idx === activeIndex }"
              @mouseenter="activeIndex = idx"
              @click="openItem(item)"
            >
              <span class="qs-ico">
                <MqttIcon v-if="item.kind === 'mqtt'" :size="22" />
                <NIcon v-else-if="item.kind === 'comm'" :size="20" color="var(--xb-primary)"><HardwareChipOutline /></NIcon>
                <DbEngineIcon v-else-if="item.engine" :engine="item.engine" :size="22" />
                <NIcon v-else :size="19" color="var(--xb-primary)"><DesktopOutline /></NIcon>
              </span>
              <div class="qs-meta">
                <div class="qs-name-row">
                  <span class="qs-name">{{ item.name }}</span>
                  <span
                    v-if="organizer.envColorPresetOf(item.id)"
                    class="qs-env-tag"
                    :style="{
                      color: organizer.envColorPresetOf(item.id)!.color,
                      background: organizer.envColorPresetOf(item.id)!.color + '1a',
                    }"
                  >
                    {{ organizer.envColorPresetOf(item.id)!.label }}
                  </span>
                </div>
                <div class="qs-sub">
                  {{ item.kindLabel }} · {{ item.subtitle }} · {{ groupLabelOf(item, organizer.groupNameOf(item.id)) }}
                </div>
              </div>
              <span v-if="item.connected" class="qs-connected"><i />已连接</span>
              <span v-if="idx === activeIndex" class="qs-enter">回车打开 ↵</span>
            </div>
          </div>
        </NScrollbar>
        <div v-else class="qs-empty">
          <NEmpty size="small" description="没有匹配的连接" />
        </div>
      </div>

      <div class="qs-foot">
        <span><b>↑ ↓</b> 选择</span>
        <span><b>↵</b> 连接并进入工作台</span>
        <span><b>ESC</b> 关闭</span>
        <span class="qs-foot-right">Ctrl K 随时唤起</span>
      </div>
    </div>
  </NModal>
</template>

<style scoped>
.qs-panel {
  width: 640px;
  max-width: calc(100vw - 32px);
  background: var(--xb-surface, #fff);
  color: var(--xb-text);
  border: 1px solid var(--xb-border, #e6e8f0);
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 20px 50px rgba(15, 23, 42, 0.22);
}
.qs-input-wrap { padding: 12px 12px 10px; border-bottom: 1px solid var(--xb-border, #eef0f5); }
.qs-esc {
  font-size: 11px;
  color: var(--xb-text-muted);
  background: var(--xb-surface-inset, #f4f5f8);
  border: 1px solid var(--xb-border, #e2e5ec);
  border-radius: 4px;
  padding: 1px 6px;
}
.qs-list-area { min-height: 160px; max-height: 372px; }
.qs-list { padding: 6px; }
.qs-item {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 9px 11px;
  border-radius: 8px;
  cursor: pointer;
}
.qs-item.on { background: var(--xb-primary-soft, #f1eeff); }
.qs-ico {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  background: var(--xb-surface-inset, #f4f5f8);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.qs-meta { flex: 1; min-width: 0; }
.qs-name-row { display: flex; align-items: center; gap: 7px; min-width: 0; }
.qs-name { font-size: 13.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qs-env-tag { font-size: 10.5px; font-weight: 500; border-radius: 4px; padding: 1px 6px; flex-shrink: 0; }
.qs-sub {
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--xb-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.qs-connected {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: #10b981;
  flex-shrink: 0;
}
.qs-connected i { width: 6px; height: 6px; border-radius: 50%; background: #10b981; }
.qs-enter { font-size: 11.5px; font-weight: 600; color: var(--xb-primary); flex-shrink: 0; }
.qs-empty { padding: 34px 0; display: flex; justify-content: center; }
.qs-foot {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 8px 14px;
  background: var(--xb-surface-inset, #f8f9fc);
  border-top: 1px solid var(--xb-border, #eef0f5);
  font-size: 11.5px;
  color: var(--xb-text-secondary);
}
.qs-foot b {
  font-weight: 600;
  color: var(--xb-text);
  background: var(--xb-surface, #fff);
  border: 1px solid var(--xb-border, #e2e5ec);
  border-radius: 4px;
  padding: 0 5px;
  margin-right: 4px;
  font-size: 11px;
}
.qs-foot-right { margin-left: auto; color: var(--xb-text-muted); }
</style>
