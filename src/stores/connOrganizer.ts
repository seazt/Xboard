import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'

export type ConnFilterKey = 'all' | 'server' | 'database' | 'mqtt' | 'redis' | 'serial' | 'comm'
export type ConnSortMode = 'default' | 'recent' | 'name'

export interface EnvColorPreset {
  key: string
  label: string
  color: string
}

export const ENV_COLOR_PRESETS: EnvColorPreset[] = [
  { key: 'red', label: '生产环境', color: '#ef4444' },
  { key: 'blue', label: '测试环境', color: '#3b82f6' },
  { key: 'green', label: '本地 / 个人', color: '#10b981' },
]

export const GROUP_NAME_MAX = 30

interface PersistedOrganizer {
  pinnedIds?: unknown
  lastUsed?: unknown
  groupById?: unknown
  envColorById?: unknown
  collapsedKeys?: unknown
  customGroups?: unknown
  sortMode?: unknown
}

const STORAGE_KEY = 'xb-conn-organizer-v1'

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function loadPersisted(): PersistedOrganizer {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
    return isPlainRecord(raw) ? raw : {}
  } catch {
    return {}
  }
}

function readStringRecord(v: unknown): Record<string, string> {
  if (!isPlainRecord(v)) return {}
  const out: Record<string, string> = {}
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === 'string') out[k] = val
  }
  return out
}

function readNumberRecord(v: unknown): Record<string, number> {
  if (!isPlainRecord(v)) return {}
  const out: Record<string, number> = {}
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === 'number' && Number.isFinite(val)) out[k] = val
  }
  return out
}

export const useConnOrganizerStore = defineStore('connOrganizer', () => {
  const saved = loadPersisted()

  const pinnedIds = ref<string[]>(
    Array.isArray(saved.pinnedIds) ? saved.pinnedIds.filter((x): x is string => typeof x === 'string') : [],
  )
  const lastUsed = ref<Record<string, number>>(readNumberRecord(saved.lastUsed))
  const groupById = ref<Record<string, string>>(readStringRecord(saved.groupById))
  const envColorById = ref<Record<string, string>>(readStringRecord(saved.envColorById))
  const collapsedKeys = ref<string[]>(
    Array.isArray(saved.collapsedKeys) ? saved.collapsedKeys.filter((x): x is string => typeof x === 'string') : [],
  )
  const customGroups = ref<string[]>(
    Array.isArray(saved.customGroups)
      ? saved.customGroups.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
      : [],
  )
  const sortMode = ref<ConnSortMode>(
    saved.sortMode === 'default' || saved.sortMode === 'name' || saved.sortMode === 'recent' ? saved.sortMode : 'recent',
  )
  const quickSwitchVisible = ref(false)

  const collapsedSet = computed(() => new Set(collapsedKeys.value))

  watch(
    [pinnedIds, lastUsed, groupById, envColorById, collapsedKeys, customGroups, sortMode],
    () => {
      try {
        const payload = {
          pinnedIds: pinnedIds.value,
          lastUsed: lastUsed.value,
          groupById: groupById.value,
          envColorById: envColorById.value,
          collapsedKeys: collapsedKeys.value,
          customGroups: customGroups.value,
          sortMode: sortMode.value,
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
      } catch {
        // localStorage 写入失败时不影响界面操作
      }
    },
    { deep: true },
  )

  function isPinned(id: string) {
    return pinnedIds.value.includes(id)
  }

  function togglePin(id: string) {
    const idx = pinnedIds.value.indexOf(id)
    if (idx >= 0) pinnedIds.value.splice(idx, 1)
    else pinnedIds.value.push(id)
  }

  function touchLastUsed(id: string) {
    lastUsed.value[id] = Date.now()
  }

  function envColorPresetOf(id: string): EnvColorPreset | null {
    const key = envColorById.value[id]
    if (!key) return null
    return ENV_COLOR_PRESETS.find((p) => p.key === key) || null
  }

  function setEnvColor(id: string, key: string) {
    if (!key) delete envColorById.value[id]
    else envColorById.value[id] = key
  }

  function groupNameOf(id: string): string {
    return groupById.value[id] || ''
  }

  function ensureGroupExpanded(groupKey: string) {
    const idx = collapsedKeys.value.indexOf(groupKey)
    if (idx >= 0) collapsedKeys.value.splice(idx, 1)
  }

  function addCustomGroup(name: string): string {
    const clean = name.trim().slice(0, GROUP_NAME_MAX)
    if (!clean) return ''
    const existing = customGroups.value.find((g) => g.toLowerCase() === clean.toLowerCase())
    if (existing) return existing
    customGroups.value.push(clean)
    return clean
  }

  function setGroup(id: string, groupName: string) {
    const clean = groupName.trim()
    if (!clean) {
      delete groupById.value[id]
      return
    }
    const finalName = addCustomGroup(clean)
    if (!finalName) return
    groupById.value[id] = finalName
    ensureGroupExpanded(`custom:${finalName}`)
  }

  function removeCustomGroup(name: string) {
    customGroups.value = customGroups.value.filter((g) => g !== name)
    for (const [id, group] of Object.entries(groupById.value)) {
      if (group === name) delete groupById.value[id]
    }
    collapsedKeys.value = collapsedKeys.value.filter((k) => k !== `custom:${name}`)
  }

  function toggleGroupCollapsed(key: string) {
    const idx = collapsedKeys.value.indexOf(key)
    if (idx >= 0) collapsedKeys.value.splice(idx, 1)
    else collapsedKeys.value.push(key)
  }

  function openQuickSwitch() {
    quickSwitchVisible.value = true
  }

  // 首页右侧内嵌工作标签：'ai' 或某个 MQTT 连接的 profileId（仅内存状态，不持久化）
  const homeMqttTabIds = ref<string[]>([])
  const activeHomeRightTab = ref<string>('ai')

  function openHomeMqttTab(profileId: string) {
    if (!homeMqttTabIds.value.includes(profileId)) homeMqttTabIds.value.push(profileId)
    activeHomeRightTab.value = profileId
  }

  function closeHomeMqttTab(profileId: string) {
    const idx = homeMqttTabIds.value.indexOf(profileId)
    if (idx < 0) return
    homeMqttTabIds.value.splice(idx, 1)
    if (activeHomeRightTab.value === profileId) {
      const next = homeMqttTabIds.value[idx] || homeMqttTabIds.value[idx - 1]
      activeHomeRightTab.value = next || 'ai'
    }
  }

  return {
    pinnedIds,
    lastUsed,
    groupById,
    envColorById,
    collapsedKeys,
    customGroups,
    sortMode,
    quickSwitchVisible,
    collapsedSet,
    isPinned,
    togglePin,
    touchLastUsed,
    envColorPresetOf,
    setEnvColor,
    groupNameOf,
    addCustomGroup,
    setGroup,
    removeCustomGroup,
    toggleGroupCollapsed,
    openQuickSwitch,
    homeMqttTabIds,
    activeHomeRightTab,
    openHomeMqttTab,
    closeHomeMqttTab,
  }
})
