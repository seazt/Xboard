<script setup lang="ts">
defineOptions({ name: 'SoftwareView' })

import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  CheckmarkCircleOutline,
  ChevronForwardOutline,
  LayersOutline,
  CloudDownloadOutline,
  DesktopOutline,
  DocumentTextOutline,
  FolderOpenOutline,
  GlobeOutline,
  PlayOutline,
  RefreshOutline,
  SaveOutline,
  SearchOutline,
  SettingsOutline,
  StopOutline,
  TrashOutline,
} from '@vicons/ionicons5'
import {
  NButton,
  NCheckbox,
  NDrawer,
  NDrawerContent,
  NEmpty,
  NIcon,
  NInput,
  NModal,
  NPopconfirm,
  NProgress,
  NSelect,
  NSpin,
  NSwitch,
  NTag,
  NTooltip,
  useMessage,
} from 'naive-ui'
import { open as openExternal } from '@tauri-apps/plugin-shell'
import type { UnlistenFn } from '@tauri-apps/api/event'
import WorkspaceLayout from '@/components/WorkspaceLayout.vue'
import {
  api,
  type CloudSoftVersion,
  type SoftInstallProgress,
  type SoftModuleInfo,
  type SoftVersionInfo,
} from '@/api'

import { SOFT_ICON_META } from '@/utils/softIconMeta'
import { useSessionsStore } from '@/stores/sessions'
import { useRemoteEnvTasksStore } from '@/stores/remoteEnvTasks'
import { REMOTE_APP_MAP, defaultPortFor, defaultVersionFor } from '@/utils/remoteEnvCatalog'
import {
  XB_DEFAULT_INSTALL_ROOT,
  isArchiveApp,
  type RemoteArchiveVersion,
} from '@/utils/remoteArchive'

const CATEGORIES: Array<{ key: string; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'web', label: 'Web 服务器' },
  { key: 'database', label: '数据库服务器' },
  { key: 'cache_mq', label: '缓存 & 消息队列' },
  { key: 'runtime', label: '语言 & 运行时' },
  { key: 'ai_coding', label: 'AI 编码' },
  { key: 'storage', label: '对象存储' },
]

const ICON_META = SOFT_ICON_META
const message = useMessage()
const sessions = useSessionsStore()
const remoteTasks = useRemoteEnvTasksStore()

const CACHE_KEY = 'xb-soft-modules-v1'
function readCachedModules(): SoftModuleInfo[] {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed
    }
  } catch {
    /* ignore */
  }
  return []
}

const modules = ref<SoftModuleInfo[]>(readCachedModules())
const loading = ref(false)
const category = ref('all')
const status = ref('all')
const keyword = ref('')
const VIEW_TARGET_KEY = 'xb-soft-view-target-v1'
const viewTarget = ref<string>((localStorage.getItem(VIEW_TARGET_KEY) || '').replace(/^__all__$/, ''))

const drawerOpen = ref(false)
const selectedId = ref('')
// 抽屉始终跟随页面顶部选中的「当前机器」，不再单独维护目标
const drawerTarget = computed(() => viewTarget.value)
const activeTab = ref<'service' | 'versions' | 'config' | 'logs'>('versions')
const busyMap = ref<Record<string, boolean>>({})
const progressMap = ref<Record<string, SoftInstallProgress>>({})
const remoteInstallKeys = ref<Record<string, boolean>>({})

const configText = ref('')
const configLoading = ref(false)
const configSaving = ref(false)

const selectedLogName = ref('')
const logText = ref('')
const logLoading = ref(false)

const authUser = ref('')
const authPass = ref('')
const authSaving = ref(false)

let unlistenProgress: UnlistenFn | null = null

// ---------------- 统一目标模型：本机实例与远程实例共用同一份卡片与抽屉数据 ----------------
const KNOWN_REMOTE_KEY = 'xb-remote-known-installs-v1'
type KnownMap = Record<string, Record<string, { version: string; updatedAt: number }>>
function loadKnownRemote(): KnownMap {
  try {
    return JSON.parse(localStorage.getItem(KNOWN_REMOTE_KEY) || '{}')
  } catch {
    return {}
  }
}
const knownRemote = ref<KnownMap>(loadKnownRemote())
function persistKnownRemote() {
  try {
    localStorage.setItem(KNOWN_REMOTE_KEY, JSON.stringify(knownRemote.value))
  } catch { /* ignore */ }
}
const remoteCfgPaths = ref<Record<string, string>>({})

function verSelKey(ver: SoftVersionInfo): string {
  if (!ver.target_id) return ver.version
  return `ssh:${ver.target_id}:${ver.remote_version || ver.version}`
}

function remoteAppIdFor(softId: string): string | null {
  if (REMOTE_APP_MAP[softId]) return softId
  if (softId === 'golang') return 'go'
  return null
}

function shortRemoteVersion(raw: string, fallback: string): string {
  const m = raw.match(/\d+(?:\.\d+)+/)
  if (m) return m[0]!
  const t = raw.trim().replace(/^v/, '')
  return t && t.length <= 16 ? t : fallback
}

function remoteInstancesOf(mod: SoftModuleInfo): SoftVersionInfo[] {
  const appId = remoteAppIdFor(mod.id)
  if (!appId) return []
  const app = REMOTE_APP_MAP[appId]!
  const pids = new Set<string>(Object.keys(knownRemote.value[appId] || {}))
  for (const [pid, rec] of Object.entries(remoteTasks.detectMap)) {
    if (rec[appId]?.installed) pids.add(pid)
  }
  const out: SoftVersionInfo[] = []
  for (const pid of pids) {
    const profile = sessions.ftpProfiles.find((p) => p.id === pid)
    if (!profile && !remoteTasks.detectMap[pid]) continue
    const det = remoteTasks.detectMap[pid]?.[appId]
    const known = knownRemote.value[appId]?.[pid]
    // 有明确体检结果且显示未安装的，不画出来
    if (det && !det.installed && !known) continue
    // 压缩包模式同一台服务器可能同时装了多个版本：注册表里能列出多个版本，逐一生成实例
    const rawList: string[] = []
    if (det?.installed) {
      if (det.versions?.length) rawList.push(...det.versions)
      else if (det.version) rawList.push(det.version)
    }
    if (!rawList.length && known?.version) rawList.push(known.version)
    if (!rawList.length) rawList.push(defaultVersionFor(app))
    const entries: Array<{ raw: string; short: string }> = []
    for (const raw of rawList) {
      const short = shortRemoteVersion(raw, String(defaultVersionFor(app)))
      if (!entries.some((e) => e.short === short)) entries.push({ raw, short })
    }
    const svc = remoteTasks.serviceStatusCache[`${pid}:${appId}`]
    const svcActive = svc?.active === 'active'
    const activeRaw = svc?.activeVersion || ''
    const svcPort = Object.keys(svc?.ports || {}).map(Number).find((k) => k > 0 && svc?.ports[String(k)])
    const defPort = svcPort || defaultPortFor(app)
    for (let idx = 0; idx < entries.length; idx += 1) {
      const entry = entries[idx]!
      const isRunning = app.services?.length
        ? svcActive && (
          entries.length === 1
            ? true
            : activeRaw
              ? entry.raw === activeRaw || entry.short === shortRemoteVersion(activeRaw, activeRaw)
              : idx === 0
        )
        : Boolean(det?.installed)
      out.push({
        version: entry.short,
        label: entry.short,
        url: '',
        installed: true,
        active: false,
        running: isRunning,
        port: entries.length > 1 && !isRunning ? null : (defPort || null),
        config_path: remoteCfgPaths.value[`${pid}:${appId}`] || '',
        install_dir: `${profile?.host || pid}（SSH 远程服务器）`,
        bin_path: '',
        target_id: pid,
        target_label: profile?.name || profile?.host || pid,
        remote_app_id: appId,
        remote_version: entry.short,
      })
    }
  }
  return out
}

function localVersionsOf(mod: SoftModuleInfo): SoftVersionInfo[] {
  return mod.versions.filter((v) => !v.target_id)
}
function hasLocalInstalled(mod: SoftModuleInfo): boolean {
  return localVersionsOf(mod).some((v) => v.installed)
}

function matchesTargetScope(ver: SoftVersionInfo, scope: string): boolean {
  if (scope === '') return !ver.target_id
  return ver.target_id === scope
}

function installedVersionsForScope(mod: SoftModuleInfo, scope = viewTarget.value): SoftVersionInfo[] {
  return mod.versions.filter((v) => v.installed && matchesTargetScope(v, scope))
}

function isInstalledInScope(mod: SoftModuleInfo): boolean {
  return installedVersionsForScope(mod).length > 0
}

function isRunningInScope(mod: SoftModuleInfo): boolean {
  return Boolean(mod.is_service && installedVersionsForScope(mod).some((v) => v.running))
}

function formatVersionText(raw?: string | null): string {
  if (!raw) return ''
  const label = raw.replace(/^system:/, '')
  if (label === 'system' || !label) return '系统版本'
  const short = shortRemoteVersion(label, label)
  return short.replace(/^(?=\d)/, 'v')
}

function cardVersionLabel(mod: SoftModuleInfo): string {
  const inst = installedVersionsForScope(mod)
  if (!inst.length) return ''
  const pick = mod.is_service
    ? inst.find((v) => v.running) || inst[0]!
    : inst.find((v) => v.active) || inst[0]!
  return formatVersionText(pick.target_id ? pick.remote_version || pick.version : pick.version)
}

function cardStatusText(mod: SoftModuleInfo): string {
  if (!isInstalledInScope(mod)) return '未安装'
  if (mod.is_service) return isRunningInScope(mod) ? '运行中' : '已停止'
  return mod.versions.some((v) => !v.target_id && v.active && matchesTargetScope(v, viewTarget.value)) ? '当前默认' : '已安装'
}

function runningPortsForScope(mod: SoftModuleInfo): string {
  const running = installedVersionsForScope(mod).filter((v) => v.running)
  const ports = Array.from(new Set(running.map((v) => v.port).filter((p): p is number => typeof p === 'number' && p > 0)))
  if (ports.length) return ports.map((p) => `:${p}`).join(' ')
  return ''
}

function canToggleOnCard(mod: SoftModuleInfo): boolean {
  return Boolean(mod.is_service) && installedVersionsForScope(mod).length === 1
}

function installBaseVerFor(mod: SoftModuleInfo): SoftVersionInfo {
  return (
    mod.versions.find((v) => !v.installed && !v.target_id) ||
    mod.versions.find((v) => !v.target_id) ||
    mod.versions[0]
  )
}

function makeRemoteOnlyBaseVer(appId: string, label: string, val: string): SoftVersionInfo {
  return { version: val, label, url: '', installed: false, active: false, running: false, install_dir: '', bin_path: '', remote_app_id: appId }
}

const displayModules = computed<SoftModuleInfo[]>(() => {
  const list = modules.value.map((m) => {
    const appId = remoteAppIdFor(m.id)
    if (!appId) return m
    const app = REMOTE_APP_MAP[appId]!
    const remInst = remoteInstancesOf(m)
    const localInst = localVersionsOf(m).filter((v) => v.installed)
    const versions = [...localVersionsOf(m), ...remInst]
    const runningInst = versions.filter((v) => v.installed && v.running)
    const running = runningInst.length > 0
    return {
      ...m,
      running,
      versions,
      active_version: m.active_version || (localInst[0] ? localInst[0].version : remInst[0]?.version || null),
      running_version: m.running_version || (runningInst[0] ? runningInst[0].version : null),
      default_port: m.default_port || defaultPortFor(app) || null,
      is_service: m.is_service || Boolean(app.services?.length),
      has_config: m.has_config || Boolean(app.configPaths?.length) || Boolean(app.archive),
      remote_app_id: appId,
    } as SoftModuleInfo & { remote_app_id?: string }
  })

  // 本机目录没有的远程常用容器软件（如 Docker），也直接用同一套 SoftModuleInfo 卡片与抽屉呈现
  if (!list.some((m) => m.id === 'docker')) {
    const app = REMOTE_APP_MAP['docker']!
    const pseudo: SoftModuleInfo = {
      id: 'docker',
      name: 'Docker',
      category: 'web',
      description: '容器引擎与应用容器编排运行环境（支持安装到远程服务器）',
      website: 'https://www.docker.com',
      is_service: true,
      default_port: null,
      running: false,
      active_version: null,
      running_version: null,
      has_config: true,
      log_files: [],
      versions: [
        makeRemoteOnlyBaseVer('docker', '最新稳定版', 'latest'),
        ...remoteInstancesOf({ id: 'docker' } as SoftModuleInfo),
      ],
    }
    void app
    list.push(pseudo)
  }
  return list
})

function isRemoteOnlyMod(mod: SoftModuleInfo): boolean {
  return !modules.value.some((m) => m.id === mod.id)
}

// 远程服务器视角：软件目录以「后台同步下来的 Linux 可下载版本」为准（当前服务器架构），
// 再并上该服务器实际已检测到的已安装软件。
const isRemoteView = computed(() => viewTarget.value !== '')
const currentTargetArch = computed<'x86' | 'arm'>(() =>
  viewTarget.value && remoteTasks.serverInfoMap[viewTarget.value]?.arch === 'arm' ? 'arm' : 'x86',
)
const linuxVersionMap = ref<Record<string, CloudSoftVersion[]>>({})
const remoteCatalogLoading = ref(false)
const remoteCatalogError = ref('')
let linuxCatalogReqSeq = 0

function errText(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e || '')
  return raw.replace(/^Error:\s*/i, '').slice(0, 160) || '未知错误'
}

async function loadRemoteLinuxCatalog() {
  if (!viewTarget.value) {
    linuxCatalogReqSeq += 1
    linuxVersionMap.value = {}
    remoteCatalogError.value = ''
    remoteCatalogLoading.value = false
    return
  }
  const seq = ++linuxCatalogReqSeq
  linuxVersionMap.value = {}
  remoteCatalogError.value = ''
  remoteCatalogLoading.value = true
  try {
    const map = await api.cloudSoftVersionMap('linux', currentTargetArch.value)
    if (seq !== linuxCatalogReqSeq) return
    linuxVersionMap.value = map || {}
  } catch (e) {
    if (seq !== linuxCatalogReqSeq) return
    linuxVersionMap.value = {}
    remoteCatalogError.value = errText(e)
  } finally {
    if (seq === linuxCatalogReqSeq) remoteCatalogLoading.value = false
  }
}

watch([viewTarget, currentTargetArch], () => {
  void loadRemoteLinuxCatalog()
}, { immediate: true })

const remoteSyncedIds = computed(
  () => new Set(Object.keys(linuxVersionMap.value).filter((k) => (linuxVersionMap.value[k]?.length || 0) > 0)),
)

const REMOTE_OFFICIAL_SITES: Record<string, string> = {
  mysql: 'https://www.mysql.com',
  mariadb: 'https://mariadb.org',
  postgresql: 'https://www.postgresql.org',
  mongodb: 'https://www.mongodb.com',
  redis: 'https://redis.io',
  memcached: 'https://memcached.org',
  rabbitmq: 'https://www.rabbitmq.com',
  nginx: 'https://nginx.org',
  apache: 'https://httpd.apache.org',
  caddy: 'https://caddyserver.com',
  tomcat: 'https://tomcat.apache.org',
  docker: 'https://www.docker.com',
  node: 'https://nodejs.org',
  python: 'https://www.python.org',
  php: 'https://www.php.net',
  java: 'https://openjdk.org',
  maven: 'https://maven.apache.org',
  go: 'https://go.dev',
  golang: 'https://go.dev',
  erlang: 'https://www.erlang.org',
  git: 'https://git-scm.com',
}

function remoteCatalogModuleId(syncedId: string): string {
  return syncedId === 'go' || syncedId === 'golang' ? 'golang' : syncedId
}

function remoteCategoryToLocal(appId: string): string {
  const cat = REMOTE_APP_MAP[appId]?.category
  if (cat === 'db') return 'database'
  if (cat === 'web') return 'web'
  if (cat === 'runtime') return 'runtime'
  return 'web'
}

function makeRemoteCatalogModule(syncedId: string): (SoftModuleInfo & { remote_app_id?: string }) | null {
  const modId = remoteCatalogModuleId(syncedId)
  const appId = remoteAppIdFor(modId) || (syncedId === 'go' ? 'go' : null)
  if (!appId) return null
  const app = REMOTE_APP_MAP[appId]
  if (!app) return null
  const baseVer = String(defaultVersionFor(app) || 'default')
  return {
    id: modId,
    name: app.name,
    category: remoteCategoryToLocal(appId),
    description: app.sub || app.name,
    website: REMOTE_OFFICIAL_SITES[appId] || '',
    is_service: Boolean(app.services?.length || app.archive),
    default_port: defaultPortFor(app) || null,
    running: false,
    active_version: null,
    running_version: null,
    has_config: Boolean(app.configPaths?.length || app.archive),
    log_files: [],
    versions: [
      makeRemoteOnlyBaseVer(appId, '最新稳定版', baseVer),
      ...remoteInstancesOf({ id: modId } as SoftModuleInfo),
    ],
    remote_app_id: appId,
  }
}

function isSyncedForRemote(mod: SoftModuleInfo): boolean {
  const ids = remoteSyncedIds.value
  if (!ids.size) return false
  const appId = (mod as SoftModuleInfo & { remote_app_id?: string }).remote_app_id || remoteAppIdFor(mod.id)
  if (ids.has(mod.id)) return true
  if (appId && ids.has(appId)) return true
  if (appId === 'go' && ids.has('golang')) return true
  if (mod.id === 'golang' && ids.has('go')) return true
  return false
}

// 远程视角下把后台已同步、但本机目录没有的 Linux 软件也补成同款卡片/抽屉模型
const catalogModules = computed<SoftModuleInfo[]>(() => {
  const list: SoftModuleInfo[] = [...displayModules.value]
  if (!isRemoteView.value) return list
  for (const sid of remoteSyncedIds.value) {
    const modId = remoteCatalogModuleId(sid)
    const appId = remoteAppIdFor(modId) || (sid === 'go' ? 'go' : null)
    if (!appId) continue
    const exists = list.some(
      (m) => m.id === modId || ((m as SoftModuleInfo & { remote_app_id?: string }).remote_app_id || remoteAppIdFor(m.id)) === appId,
    )
    if (exists) continue
    const extra = makeRemoteCatalogModule(sid)
    if (extra) list.push(extra)
  }
  return list
})

const scopeBaseModules = computed<SoftModuleInfo[]>(() => {
  if (!isRemoteView.value) return displayModules.value
  return catalogModules.value.filter((m) => isInstalledInScope(m) || isSyncedForRemote(m))
})

const statusOptions = computed(() => [
  { key: 'all', label: '全部软件', count: scopeBaseModules.value.length },
  { key: 'installed', label: '已安装', count: catalogModules.value.filter(isInstalledInScope).length },
  { key: 'running', label: '运行中', count: catalogModules.value.filter(isRunningInScope).length },
])

const filteredModules = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  return scopeBaseModules.value.filter((m) => {
    if (status.value === 'installed' && !isInstalledInScope(m)) return false
    if (status.value === 'running' && !isRunningInScope(m)) return false
    if (category.value !== 'all' && m.category !== category.value) return false
    return !q || m.name.toLowerCase().includes(q) || m.description.toLowerCase().includes(q)
  })
})

async function refreshRemoteTarget(mod: SoftModuleInfo, profileId: string) {
  const appId = remoteAppIdFor(mod.id)
  const profile = sessions.getProfile('ftp', profileId)
  if (!appId || !profile) return
  const rapp = REMOTE_APP_MAP[appId]!
  await Promise.all([
    remoteTasks.detectProfile(profile, true).catch(() => undefined),
    rapp.services?.length
      ? remoteTasks.fetchServiceStatus(profile, rapp).catch(() => undefined)
      : Promise.resolve(undefined),
  ])
}

function refreshRemoteInstancesForModule(mod: SoftModuleInfo) {
  for (const inst of remoteInstancesOf(mod)) {
    if (inst.target_id) void refreshRemoteTarget(mod, inst.target_id)
  }
}

function isSvcBusy(mod: SoftModuleInfo): boolean {
  const prefix = 'svc:' + mod.id
  return Object.keys(busyMap.value).some((k) => (k === prefix || k.startsWith(prefix + '@')) && busyMap.value[k])
}

function resetFilters() {
  keyword.value = ''
  category.value = 'all'
  status.value = 'all'
}

const current = computed(() => catalogModules.value.find((m) => m.id === selectedId.value) || null)
const installedVersions = computed(() =>
  (current.value?.versions ?? []).filter((v) => v.installed && matchesTargetScope(v, drawerTarget.value)),
)
const drawerRunningVers = computed(() => installedVersions.value.filter((v) => v.running))
const tabVersions = computed(() => (current.value?.versions ?? []).filter((v) => !v.target_id))
const isRemoteDrawerTarget = computed(() => drawerTarget.value !== '')
const selectedConfigVersion = ref('')
const selectedLogVersion = ref('')

const selectedConfigVerObj = computed(() => {
  const list = installedVersions.value
  return list.find((v) => verSelKey(v) === selectedConfigVersion.value) || list[0] || null
})

const drawerTabs = computed(() => {
  const mod = current.value
  if (!mod) return []
  const list: Array<{ key: 'service' | 'versions' | 'config' | 'logs'; label: string }> = [
    { key: 'service', label: mod.is_service ? '服务' : '已安装' },
    { key: 'versions', label: '版本管理' },
  ]
  if (mod.has_config) list.push({ key: 'config', label: '配置文件' })
  if (mod.is_service && (mod.log_files.length > 0 || installedVersions.value.some((v) => v.target_id))) list.push({ key: 'logs', label: '日志' })
  return list
})

function iconOf(id: string) {
  return ICON_META[id] || { svg: '', bg: 'var(--xb-primary-soft)', fg: 'var(--xb-primary)' }
}

function isModInstalled(mod: SoftModuleInfo) {
  return mod.versions.some((v) => v.installed)
}

function activeProgressOf(mod: SoftModuleInfo): SoftInstallProgress | null {
  for (const v of mod.versions) {
    const p = progressMap.value[progressKey(mod.id, v.version)]
    if (p && !p.done) return p
  }
  return null
}

function progressKey(softId: string, version: string) {
  return `${softId}@${version}`
}

function isBusy(key: string) {
  return !!busyMap.value[key]
}

async function refreshList(silent = false) {
  if (!silent) loading.value = true
  try {
    const list = await api.softListAll()
    modules.value = list
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(list))
    } catch {
      /* ignore */
    }
  } catch (e) {
    message.error(String(e))
  } finally {
    if (!silent) loading.value = false
  }
}

function openDrawer(mod: SoftModuleInfo, tab?: 'service' | 'versions' | 'config' | 'logs', version?: string) {
  selectedId.value = mod.id
  const scopedInstalled = mod.versions.filter((v) => v.installed && matchesTargetScope(v, drawerTarget.value))
  const hit = version ? mod.versions.find((v) => verSelKey(v) === version && matchesTargetScope(v, drawerTarget.value)) : undefined
  const firstRunning = scopedInstalled.find((v) => v.running)
  const fallbackVer = (hit ? verSelKey(hit) : '') || (firstRunning ? verSelKey(firstRunning) : '') || (scopedInstalled[0] ? verSelKey(scopedInstalled[0]) : '') || ''
  selectedConfigVersion.value = fallbackVer
  selectedLogVersion.value = fallbackVer
  refreshRemoteInstancesForModule(mod)
  if (drawerTarget.value) {
    void refreshRemoteServerOverview(drawerTarget.value, false)
  }
  void loadDrawerRemoteVersions()
  if (tab) {
    activeTab.value = tab
  } else {
    activeTab.value = scopedInstalled.length ? 'service' : 'versions'
  }
  drawerOpen.value = true
}

function openVersionConfig(ver: string) {
  selectedConfigVersion.value = ver
  activeTab.value = 'config'
}

const currentConfigPath = computed(() => {
  const sel = selectedConfigVerObj.value
  if (sel?.target_id) {
    const appId = sel.remote_app_id || remoteAppIdFor(current.value?.id || '') || ''
    return remoteCfgPaths.value[`${sel.target_id}:${appId}`] || sel.config_path || ''
  }
  return sel?.config_path || current.value?.config_path || ''
})

const selectedRemoteLogInst = computed(() => {
  const found = installedVersions.value.find((v) => verSelKey(v) === selectedLogVersion.value)
  if (found) return found.target_id ? found : null
  return selectedLogVersion.value ? null : (installedVersions.value.find((v) => v.target_id) || null)
})

async function loadConfig() {
  const mod = current.value
  if (!mod || !mod.has_config) return
  const sel = selectedConfigVerObj.value
  if (sel?.target_id) {
    const profile = sessions.getProfile('ftp', sel.target_id)
    const rapp = REMOTE_APP_MAP[sel.remote_app_id || remoteAppIdFor(mod.id) || '']
    if (!profile || !rapp) return
    configLoading.value = true
    try {
      const res = await remoteTasks.readConfig(profile, rapp, sel.remote_version)
      configText.value = res.content
      if (res.path) remoteCfgPaths.value[`${sel.target_id}:${rapp.id}`] = res.path
      if (!res.path) message.warning('未自动定位到配置文件路径')
    } catch (e) {
      message.error(String(e instanceof Error ? e.message : e))
    } finally {
      configLoading.value = false
    }
    return
  }
  const ver = mod.is_service ? (selectedConfigVersion.value || undefined) : undefined
  configLoading.value = true
  try {
    configText.value = await api.softReadConfig(mod.id, ver)
  } catch (e) {
    message.error(String(e))
  } finally {
    configLoading.value = false
  }
}

async function saveConfig(andRestart = false) {
  const mod = current.value
  if (!mod) return
  const sel = selectedConfigVerObj.value
  if (sel?.target_id) {
    const profile = sessions.getProfile('ftp', sel.target_id)
    const rapp = REMOTE_APP_MAP[sel.remote_app_id || remoteAppIdFor(mod.id) || '']
    const path = currentConfigPath.value
    if (!profile || !rapp || !path) {
      message.warning('未找到远程配置文件路径')
      return
    }
    configSaving.value = true
    try {
      await remoteTasks.writeConfig(profile, rapp, path, configText.value)
      message.success('配置已保存（已自动备份原文件）')
      if (andRestart && sel.running) {
        const r = await remoteTasks.doServiceAction(profile, rapp, 'restart', undefined, sel.remote_version)
        if (r.ok) message.success('已重启远程服务使配置生效')
        else message.warning(r.message)
        await refreshRemoteTarget(mod, profile.id)
      }
    } catch (e) {
      message.error(String(e instanceof Error ? e.message : e))
    } finally {
      configSaving.value = false
    }
    return
  }
  const ver = mod.is_service ? (selectedConfigVersion.value || undefined) : undefined
  configSaving.value = true
  try {
    await api.softSaveConfig(mod.id, configText.value, ver)
    const targetRunning = ver
      ? mod.versions.some((v) => v.version === ver && v.running)
      : mod.running
    if (andRestart && targetRunning) {
      const tip = await api.softRestart(mod.id, ver || mod.running_version || mod.active_version || undefined)
      message.success(tip)
      await refreshList(true)
    } else {
      message.success('配置已保存')
      await refreshList(true)
    }
  } catch (e) {
    message.error(String(e))
  } finally {
    configSaving.value = false
  }
}

async function resetConfig() {
  const mod = current.value
  if (!mod) return
  const ver = mod.is_service ? (selectedConfigVersion.value || undefined) : undefined
  configSaving.value = true
  try {
    configText.value = await api.softResetConfig(mod.id, ver)
    message.success('已恢复默认配置')
    await refreshList(true)
  } catch (e) {
    message.error(String(e))
  } finally {
    configSaving.value = false
  }
}

async function loadLog() {
  const mod = current.value
  if (!mod) return
  const remInst = selectedRemoteLogInst.value
  if (remInst && remInst.target_id) {
    const profile = sessions.getProfile('ftp', remInst.target_id)
    const rapp = REMOTE_APP_MAP[remInst.remote_app_id || remoteAppIdFor(mod.id) || '']
    if (!profile || !rapp) return
    logLoading.value = true
    try {
      logText.value = await remoteTasks.readLogs(profile, rapp, remInst.remote_version)
      if (!logText.value) logText.value = '暂无服务日志'
    } catch (e) {
      message.error(String(e instanceof Error ? e.message : e))
    } finally {
      logLoading.value = false
    }
    return
  }
  if (!mod.log_files.length) return
  if (!mod.log_files.some((l) => l.name === selectedLogName.value)) {
    selectedLogName.value = mod.log_files[0].name
  }
  const ver = mod.is_service ? (selectedLogVersion.value || undefined) : undefined
  logLoading.value = true
  try {
    logText.value = await api.softReadLog(mod.id, selectedLogName.value, ver)
  } catch (e) {
    message.error(String(e))
  } finally {
    logLoading.value = false
  }
}

async function clearLog() {
  const mod = current.value
  if (selectedRemoteLogInst.value) return
  if (!mod || !selectedLogName.value) return
  const ver = mod.is_service ? (selectedLogVersion.value || undefined) : undefined
  try {
    await api.softClearLog(mod.id, selectedLogName.value, ver)
    logText.value = ''
    message.success('日志已清空')
  } catch (e) {
    message.error(String(e))
  }
}

const cancelledKeys = ref<Record<string, boolean>>({})
const defaultInstallRoot = ref('')
const installModalOpen = ref(false)
const installTarget = ref<{ mod: SoftModuleInfo; ver: SoftVersionInfo } | null>(null)
const installPathInput = ref('')
const saveAsDefaultRoot = ref(false)

function buildDefaultInstallPath(root: string, softId: string, version: string) {
  const base = root.replace(/[\\/]+$/, '')
  return base ? `${base}\\${softId}\\${version}` : `${softId}\\${version}`
}

async function loadInstallRoot() {
  try {
    defaultInstallRoot.value = await api.softGetInstallRoot()
  } catch {
    /* ignore */
  }
}

async function changeDefaultRoot() {
  try {
    const picked = await api.pickFolder()
    if (!picked) return
    defaultInstallRoot.value = await api.softSetInstallRoot(picked)
    message.success(`默认安装目录已设为：${defaultInstallRoot.value}`)
  } catch (e) {
    message.error(String(e))
  }
}

// ---------------- 远程服务器默认安装目录（按服务器记忆，供压缩包模式安装使用） ----------------
const REMOTE_ROOTS_KEY = 'xb-remote-install-roots-v1'
function loadRemoteRoots(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(REMOTE_ROOTS_KEY) || '{}')
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}
const remoteInstallRoots = ref<Record<string, string>>(loadRemoteRoots())
function persistRemoteRoots() {
  try { localStorage.setItem(REMOTE_ROOTS_KEY, JSON.stringify(remoteInstallRoots.value)) } catch { /* ignore */ }
}
function remoteRootFor(profileId: string): string {
  const v = (remoteInstallRoots.value[profileId] || '').trim()
  return v || XB_DEFAULT_INSTALL_ROOT
}
function persistRemoteInstallRoot(profileId: string, root: string) {
  const clean = root.trim() || XB_DEFAULT_INSTALL_ROOT
  if (remoteInstallRoots.value[profileId] === clean) return
  remoteInstallRoots.value = { ...remoteInstallRoots.value, [profileId]: clean }
  persistRemoteRoots()
}
const remoteRootDialogOpen = ref(false)
const remoteRootInput = ref(XB_DEFAULT_INSTALL_ROOT)
const remoteRootProfile = computed(() => sshProfiles.value.find((p) => p.id === currentTargetProfileId.value))

function openInstallRootSetting() {
  if (currentTargetProfileId.value) {
    remoteRootInput.value = remoteRootFor(currentTargetProfileId.value)
    remoteRootDialogOpen.value = true
    return
  }
  void changeDefaultRoot()
}

function saveRemoteInstallRoot() {
  const pid = currentTargetProfileId.value
  const val = remoteRootInput.value.trim()
  if (!val || !val.startsWith('/')) {
    message.warning('请输入以 / 开头的绝对路径，例如 /opt/xboard/softs')
    return
  }
  persistRemoteInstallRoot(pid, val)
  if (installModalOpen.value && installTargetProfileId.value === pid) installRemoteRoot.value = val
  remoteRootDialogOpen.value = false
  message.success(`该服务器默认安装目录已设为：${val}`)
}

const installTargetProfileId = computed(() => viewTarget.value)
const installRemoteVer = ref('')
const installSudoPass = ref('')
const installDetectError = ref('')
const installRemoteRoot = ref(XB_DEFAULT_INSTALL_ROOT)
const installRemoteVersions = ref<RemoteArchiveVersion[]>([])
const installRemoteVersionsLoading = ref(false)
const installRemoteVersionsError = ref('')
let remoteVerReqSeq = 0

const installRemoteArch = computed<'x86' | 'arm'>(() =>
  remoteTasks.serverInfoMap[installTargetProfileId.value]?.arch === 'arm' ? 'arm' : 'x86',
)
const installSelectedArchiveMeta = computed<RemoteArchiveVersion | undefined>(() =>
  installRemoteVersions.value.find((v) => v.version === installRemoteVer.value),
)
const isArchiveInstall = computed(() => {
  const app = installRemoteApp.value
  return Boolean(app && isArchiveApp(app.id))
})

const installRemoteApp = computed(() => {
  const mod = installTarget.value?.mod
  if (!mod) return null
  const appId = (mod as SoftModuleInfo & { remote_app_id?: string }).remote_app_id || remoteAppIdFor(mod.id)
  return appId ? REMOTE_APP_MAP[appId] || null : null
})

const sshProfiles = computed(() => sessions.ftpProfiles.filter((p) => !p.kind || p.kind === 'ssh'))

// ---------------- 当前机器筛选上下文（本机 / 单台远程服务器） ----------------
const currentTargetProfileId = computed(() => viewTarget.value)
const targetOverviewLoading = ref(false)
const remoteOverviewLoading = computed(() =>
  Boolean(currentTargetProfileId.value && remoteTasks.detectLoading[currentTargetProfileId.value]),
)

const viewTargetOptions = computed(() => {
  const opts: Array<{ label: string; value: string }> = [{ label: '本机（当前电脑）', value: '' }]
  for (const p of sshProfiles.value) {
    opts.push({ label: `${p.name || p.host}`, value: p.id })
  }
  return opts
})

const drawerTargetArch = computed<'x86' | 'arm'>(() => currentTargetArch.value)
const drawerRemoteVersions = ref<RemoteArchiveVersion[]>([])
const drawerRemoteVersionsLoading = ref(false)
const drawerRemoteVersionsError = ref('')
let drawerVerReqSeq = 0

async function loadDrawerRemoteVersions() {
  const mod = current.value
  const pid = drawerTarget.value
  drawerRemoteVersionsError.value = ''
  if (!mod || !pid) {
    drawerRemoteVersions.value = []
    return
  }
  const appId = (mod as SoftModuleInfo & { remote_app_id?: string }).remote_app_id || remoteAppIdFor(mod.id)
  if (!appId || !isArchiveApp(appId)) {
    drawerRemoteVersions.value = []
    return
  }
  const seq = ++drawerVerReqSeq
  const arch = drawerTargetArch.value
  drawerRemoteVersionsLoading.value = true
  try {
    const cloud = (await api.cloudSoftVersions('linux', arch, appId)) as RemoteArchiveVersion[]
    if (seq !== drawerVerReqSeq) return
    drawerRemoteVersions.value = (cloud || []).filter((v) => v && v.url)
  } catch (e) {
    if (seq !== drawerVerReqSeq) return
    drawerRemoteVersions.value = []
    drawerRemoteVersionsError.value = errText(e)
  } finally {
    if (seq === drawerVerReqSeq) drawerRemoteVersionsLoading.value = false
  }
}

const remoteVersionChoices = computed(() => {
  const mod = current.value
  if (!mod || !isRemoteDrawerTarget.value) return []
  const appId = (mod as SoftModuleInfo & { remote_app_id?: string }).remote_app_id || remoteAppIdFor(mod.id)
  const rapp = appId ? REMOTE_APP_MAP[appId] : null
  if (!rapp) return []
  if (isArchiveApp(rapp.id)) {
    return drawerRemoteVersions.value.map((v) => ({
      version: v.version,
      label: v.mVersion && !String(v.version).startsWith(String(v.mVersion)) ? `${v.version}（${v.mVersion}）` : v.version,
      installed: installedVersions.value.some((iv) => iv.version === v.version || iv.remote_version === v.version),
    }))
  }
  const base = rapp.versions?.length
    ? rapp.versions.map((v) => ({ version: v.value, label: v.label }))
    : [{ version: 'default', label: '官方源默认稳定版（推荐）' }]
  return base.map((b) => ({ ...b, installed: false }))
})

async function refreshRemoteServerOverview(pid: string, forceDetect = true) {
  const profile = sessions.getProfile('ftp', pid)
  if (!profile || !pid) return
  try {
    const det = await remoteTasks.detectProfile(profile, forceDetect)
    const appsMap = det?.apps || remoteTasks.detectMap[pid] || {}
    let knownDirty = false
    for (const [appId, m] of Object.entries(knownRemote.value)) {
      const rec = m[pid]
      if (rec && appsMap[appId] && !appsMap[appId].installed) {
        delete m[pid]
        knownDirty = true
      }
    }
    if (knownDirty) persistKnownRemote()
    const svcApps = Object.values(REMOTE_APP_MAP).filter(
      (app) => app.services?.length && (appsMap[app.id]?.installed || knownRemote.value[app.id]?.[pid]),
    )
    await Promise.all(svcApps.map((app) => remoteTasks.fetchServiceStatus(profile, app).catch(() => undefined)))
  } catch {
    /* 连接失败时保持已有缓存，卡片显示缓存状态 */
  }
}

async function refreshCurrentView() {
  await refreshList()
  if (!viewTarget.value) return
  targetOverviewLoading.value = true
  try {
    await refreshRemoteServerOverview(viewTarget.value, true)
  } finally {
    targetOverviewLoading.value = false
  }
}

function openInstallForDrawerTarget() {
  const mod = current.value
  if (!mod) return
  void openInstallModal(mod, installBaseVerFor(mod))
}

watch(viewTarget, (val) => {
  try { localStorage.setItem(VIEW_TARGET_KEY, val) } catch { /* ignore */ }
  drawerOpen.value = false
  status.value = 'all'
  category.value = 'all'
  keyword.value = ''
  if (val) void refreshRemoteServerOverview(val, true)
})

watch(sshProfiles, (list) => {
  if (viewTarget.value && !list.some((p) => p.id === viewTarget.value)) {
    viewTarget.value = ''
  }
})

watch(drawerTarget, async () => {
  const prevCfgKey = selectedConfigVersion.value
  const prevLogKey = selectedLogVersion.value
  const inst = installedVersions.value
  const running = inst.find((v) => v.running)
  const firstKey = running ? verSelKey(running) : inst[0] ? verSelKey(inst[0]) : ''
  selectedConfigVersion.value = firstKey
  selectedLogVersion.value = firstKey
  if (drawerTarget.value) {
    void refreshRemoteServerOverview(drawerTarget.value, false)
  }
  void loadDrawerRemoteVersions()
  if (drawerOpen.value) {
    await nextTick()
    if (activeTab.value === 'config' && selectedConfigVersion.value === prevCfgKey) void loadConfig()
    if (activeTab.value === 'logs' && selectedLogVersion.value === prevLogKey) void loadLog()
  }
})

watch(drawerTargetArch, () => {
  if (drawerOpen.value && isRemoteDrawerTarget.value) void loadDrawerRemoteVersions()
})

const installRemoteVersionOptions = computed(() => {
  const app = installRemoteApp.value
  if (!app) return []
  if (isArchiveApp(app.id)) {
    if (installRemoteVersions.value.length) {
      return installRemoteVersions.value.map((v) => ({
        label: v.mVersion && !String(v.version).startsWith(String(v.mVersion)) ? `${v.version}（${v.mVersion}）` : v.version,
        value: v.version,
      }))
    }
    if (installRemoteVersionsLoading.value) return [{ label: '正在读取后台版本列表…', value: '' }]
    if (installRemoteVersionsError.value) return [{ label: '后台版本读取失败，请重试', value: '' }]
    return [{ label: '后台暂无可用 Linux 版本', value: '' }]
  }
  if (!app.versions?.length) return [{ label: '官方源默认稳定版（推荐）', value: 'default' }]
  return app.versions.map((v) => ({ label: v.label, value: v.value }))
})

const installConfirmDisabled = computed(() => {
  if (!isRemoteInstallModal.value) return false
  if (!installRemoteApp.value) return true
  if (isArchiveInstall.value) {
    return !(
      !installRemoteVersionsLoading.value &&
      installRemoteVer.value &&
      installRemoteVersions.value.some((v) => v.version === installRemoteVer.value && v.url)
    )
  }
  return false
})

async function loadInstallRemoteVersions() {
  const rapp = installRemoteApp.value
  const pid = installTargetProfileId.value
  if (!rapp || !isArchiveApp(rapp.id) || !pid) return
  const seq = ++remoteVerReqSeq
  const arch = installRemoteArch.value
  installRemoteVersionsLoading.value = true
  installRemoteVersionsError.value = ''
  try {
    const cloud = (await api.cloudSoftVersions('linux', arch, rapp.id)) as RemoteArchiveVersion[]
    if (seq !== remoteVerReqSeq) return
    installRemoteVersions.value = (cloud || []).filter((v) => v && v.url)
    if (!installRemoteVersions.value.some((v) => v.version === installRemoteVer.value)) {
      installRemoteVer.value = installRemoteVersions.value[0]?.version || ''
    }
    if (!installRemoteVersions.value.length) installRemoteVer.value = ''
  } catch (e) {
    if (seq !== remoteVerReqSeq) return
    installRemoteVersions.value = []
    installRemoteVer.value = ''
    installRemoteVersionsError.value = errText(e)
  } finally {
    if (seq === remoteVerReqSeq) installRemoteVersionsLoading.value = false
  }
}

const installTargetProfile = computed(() =>
  sshProfiles.value.find((p) => p.id === installTargetProfileId.value),
)
const installTargetInfo = computed(() =>
  installTargetProfileId.value ? remoteTasks.serverInfoMap[installTargetProfileId.value] : undefined,
)
const installDetectLoading = computed(() =>
  Boolean(installTargetProfileId.value && remoteTasks.detectLoading[installTargetProfileId.value]),
)
const showInstallSudoPass = computed(() => installTargetInfo.value?.sudoState === 'sudo_need')
const isRemoteInstallModal = computed(() =>
  Boolean(installTargetProfileId.value) || Boolean(installTarget.value && isRemoteOnlyMod(installTarget.value.mod)),
)

function detectInstallTarget() {
  const p = installTargetProfile.value
  if (!p) return
  installDetectError.value = ''
  remoteTasks.detectProfile(p, true).catch((e) => {
    installDetectError.value = String(e instanceof Error ? e.message : e).slice(0, 90)
  })
}

watch(installRemoteArch, () => {
  if (installModalOpen.value && isArchiveInstall.value && installTargetProfileId.value) {
    void loadInstallRemoteVersions()
  }
})

async function openInstallModal(mod: SoftModuleInfo, ver: SoftVersionInfo, opts?: { remoteVer?: string }) {
  const appId = (mod as SoftModuleInfo & { remote_app_id?: string }).remote_app_id || remoteAppIdFor(mod.id)
  const rapp = appId ? REMOTE_APP_MAP[appId] : undefined
  const key = progressKey(mod.id, ver.version)
  if (busyMap.value[key]) return
  if (!defaultInstallRoot.value) {
    await loadInstallRoot()
  }
  installTarget.value = { mod, ver }
  installPathInput.value = buildDefaultInstallPath(defaultInstallRoot.value, mod.id, ver.version)
  saveAsDefaultRoot.value = false
  installSudoPass.value = ''
  installDetectError.value = ''
  installRemoteVersions.value = []
  installRemoteVersionsError.value = ''
  remoteVerReqSeq += 1
  const archiveApp = Boolean(rapp && isArchiveApp(rapp.id))
  installRemoteVer.value = archiveApp ? '' : (rapp ? (defaultVersionFor(rapp) || rapp.versions?.[0]?.value || 'default') : '')
  if (isRemoteOnlyMod(mod) && !installTargetProfileId.value) {
    message.warning('请先在顶部选择一台远程服务器，再安装该软件')
    return
  }
  installRemoteRoot.value = installTargetProfileId.value ? remoteRootFor(installTargetProfileId.value) : XB_DEFAULT_INSTALL_ROOT
  if (installTargetProfileId.value) detectInstallTarget()
  if (installTargetProfileId.value && archiveApp && rapp) {
    void loadInstallRemoteVersions()
  }
  if (opts?.remoteVer) installRemoteVer.value = opts.remoteVer
  installModalOpen.value = true
}

async function installRemoteVersion(
  mod: SoftModuleInfo,
  ver: SoftVersionInfo,
  rappId: string,
  remoteVer: string,
  archiveMeta?: RemoteArchiveVersion,
) {
  const profile = installTargetProfile.value
  if (!profile) {
    message.warning('请先选择要安装到哪台服务器')
    return
  }
  const rapp = REMOTE_APP_MAP[rappId]
  if (!rapp) return
  if (showInstallSudoPass.value && !installSudoPass.value.trim() && !remoteTasks.getSudoPassword(profile.id)) {
    message.warning('该服务器账号需要 sudo 密码授权，请先填写 sudo 密码')
    installModalOpen.value = true
    return
  }
  if (isArchiveApp(rappId)) {
    if (installRemoteVersionsLoading.value) {
      message.warning('正在读取后台版本列表，请稍候')
      installModalOpen.value = true
      return
    }
    if (!remoteVer || !archiveMeta?.url) {
      message.warning(installRemoteVersionsError.value ? `读取后台版本失败：${installRemoteVersionsError.value}` : '请选择后台已同步的可用 Linux 版本')
      installModalOpen.value = true
      return
    }
  }

  installModalOpen.value = false
  const key = progressKey(mod.id, ver.version)
  remoteInstallKeys.value[key] = true
  busyMap.value[key] = true
  progressMap.value[key] = {
    soft_id: mod.id,
    version: ver.version,
    stage: 'installing',
    percent: 2,
    done: false,
    success: false,
    message: `准备安装到 ${profile.name || profile.host}...`,
  }

  const cleanupTimer = () => {
    delete remoteInstallKeys.value[key]
    setTimeout(() => {
      delete progressMap.value[key]
    }, 3500)
  }

  if (isArchiveApp(rappId)) {
    persistRemoteInstallRoot(profile.id, installRemoteRoot.value)
  }
  try {
    const taskId = await remoteTasks.startInstallTask(profile, [rappId], {
      title: `${mod.name} 远程安装`,
      versions: { [rappId]: remoteVer },
      versionUrls: archiveMeta?.url ? { [rappId]: { url: archiveMeta.url, mirrorUrl: archiveMeta.mirrorUrl } } : undefined,
      portOverrides: {},
      mirrorAccel: true,
      verify: true,
      failPolicy: 'continue',
      sudoPass: installSudoPass.value.trim() || undefined,
      installRoot: isArchiveApp(rappId) ? (installRemoteRoot.value.trim() || XB_DEFAULT_INSTALL_ROOT) : undefined,
    })
    const stopWatch = watch(
      () => remoteTasks.tasks.find((t) => t.taskId === taskId),
      (t) => {
        if (!t) return
        const p = progressMap.value[key]
        if (p && t.state === 'running') {
          p.percent = Math.max(2, t.percent)
          p.message = `${t.message || '安装中'}（${t.percent}%）`
        }
        if (t.state !== 'running') {
          stopWatch()
          delete busyMap.value[key]
          const st = t.itemStates[rappId]
          if (st?.state === 'ok') {
            const km = (knownRemote.value[rappId] = knownRemote.value[rappId] || {})
            km[profile.id] = { version: st.version || remoteVer, updatedAt: Date.now() }
            persistKnownRemote()
            if (progressMap.value[key]) {
              progressMap.value[key]!.percent = 100
              progressMap.value[key]!.done = true
              progressMap.value[key]!.success = true
              progressMap.value[key]!.message = '安装完成'
            }
            message.success(`${mod.name} 已在 ${profile.name || profile.host} 安装成功`)
          } else {
            const reason = t.errors?.[rappId] || t.message || '远程安装未完成，请检查网络或稍后重试'
            if (progressMap.value[key]) {
              progressMap.value[key]!.done = true
              progressMap.value[key]!.success = false
              progressMap.value[key]!.message = reason
            }
            message.error(`${mod.name} 远程安装失败：${reason}`)
          }
          cleanupTimer()
          void refreshRemoteTarget(mod, profile.id)
        }
      },
      { deep: true },
    )
  } catch (e) {
    delete busyMap.value[key]
    delete progressMap.value[key]
    delete remoteInstallKeys.value[key]
    const err = e as { code?: string; message?: string }
    message.error(err?.code === 'NEED_SUDO_PASS' ? '该服务器需要 sudo 密码，请重新点击安装并在弹窗中填写' : (err?.message || '远程安装启动失败'))
  }
}

async function pickInstallFolder() {
  const target = installTarget.value
  if (!target) return
  try {
    const picked = await api.pickFolder()
    if (!picked) return
    const cleaned = picked.replace(/[\\/]+$/, '')
    const lower = cleaned.toLowerCase()
    if (lower.endsWith(`\\${target.mod.id}\\${target.ver.version}`.toLowerCase()) || lower.endsWith(`\\${target.ver.version}`.toLowerCase())) {
      installPathInput.value = cleaned
    } else {
      installPathInput.value = buildDefaultInstallPath(cleaned, target.mod.id, target.ver.version)
    }
  } catch (e) {
    message.error(String(e))
  }
}

async function confirmInstall() {
  const target = installTarget.value
  if (!target) return
  if (isRemoteInstallModal.value) {
    const rapp = installRemoteApp.value
    if (!rapp) return
    if (installTargetInfo.value?.sudoState === 'sudo_need' && !installSudoPass.value.trim() && !remoteTasks.getSudoPassword(installTargetProfileId.value)) {
      message.warning('请先填写 sudo 密码')
      return
    }
    await installRemoteVersion(
      target.mod,
      target.ver,
      rapp.id,
      installRemoteVer.value || defaultVersionFor(rapp),
      installSelectedArchiveMeta.value,
    )
    return
  }
  const dir = installPathInput.value.trim()
  if (!dir) {
    message.warning('请先设置安装路径')
    return
  }
  if (saveAsDefaultRoot.value) {
    const suffix = `\\${target.mod.id}\\${target.ver.version}`
    let root = dir
    if (dir.toLowerCase().endsWith(suffix.toLowerCase())) {
      root = dir.slice(0, dir.length - suffix.length)
    } else {
      const idx = Math.max(dir.lastIndexOf('\\'), dir.lastIndexOf('/'))
      if (idx > 2) root = dir.slice(0, idx)
    }
    if (root && root.length > 2) {
      try {
        defaultInstallRoot.value = await api.softSetInstallRoot(root)
      } catch {
        /* ignore */
      }
    }
  }
  if (!installPathInput.value.trim()) return
  installModalOpen.value = false
  await installVersion(target.mod, target.ver, dir)
}

async function cancelInstall(softId: string, version: string) {
  const key = progressKey(softId, version)
  cancelledKeys.value[key] = true
  try {
    await api.softCancelInstall(softId, version)
  } catch (e) {
    message.error(String(e))
  }
  delete busyMap.value[key]
  delete progressMap.value[key]
  message.info('已取消下载')
}

async function installVersion(mod: SoftModuleInfo, ver: SoftVersionInfo, installDir?: string) {
  const key = progressKey(mod.id, ver.version)
  if (busyMap.value[key]) return
  delete cancelledKeys.value[key]
  busyMap.value[key] = true
  progressMap.value[key] = {
    soft_id: mod.id,
    version: ver.version,
    stage: 'downloading',
    percent: 2,
    done: false,
    success: false,
    message: '准备下载...',
  }
  try {
    await api.softInstall(mod.id, ver.version, installDir)
    if (cancelledKeys.value[key] || progressMap.value[key]?.stage === 'cancelled') {
      return
    }
    message.success(`${mod.name} ${ver.version} 安装成功`)
    await refreshList(true)
  } catch (e) {
    if (!cancelledKeys.value[key]) {
      message.error(String(e))
    }
  } finally {
    delete busyMap.value[key]
    if (cancelledKeys.value[key]) {
      delete progressMap.value[key]
      delete cancelledKeys.value[key]
    } else {
      setTimeout(() => {
        if (progressMap.value[key]?.done) {
          delete progressMap.value[key]
        }
      }, 2500)
    }
  }
}

async function installBrew(mod: SoftModuleInfo) {
  const key = 'brew:' + mod.id
  if (isBusy(key)) return
  busyMap.value[key] = true
  try {
    await api.softInstallBrew(mod.id)
    await refreshList(true)
    message.success(`Homebrew 已完成 ${mod.name} 安装`)
  } catch (e) {
    message.error(String(e))
  } finally {
    delete busyMap.value[key]
  }
}

async function uninstallVersion(mod: SoftModuleInfo, ver: SoftVersionInfo) {
  if (ver.target_id) {
    const profile = sessions.getProfile('ftp', ver.target_id)
    const rapp = REMOTE_APP_MAP[ver.remote_app_id || remoteAppIdFor(mod.id) || '']
    if (!profile || !rapp) return
    const key = `rm:${mod.id}@${verSelKey(ver)}`
    busyMap.value[key] = true
    try {
      const res = await remoteTasks.uninstallApp(profile, rapp, false, ver.remote_version)
      if (res.ok) {
        message.success(`${res.message}（${ver.target_label || profile.name}）`)
        const km = knownRemote.value[rapp.id]
        if (km && km[profile.id]) {
          delete km[profile.id]
          persistKnownRemote()
        }
        await remoteTasks.detectProfile(profile, true).catch(() => undefined)
      } else {
        message.warning(res.message)
      }
    } catch (e) {
      message.error(String(e instanceof Error ? e.message : e))
    } finally {
      delete busyMap.value[key]
    }
    return
  }
  const key = `rm:${mod.id}@${ver.version}`
  busyMap.value[key] = true
  try {
    await api.softUninstall(mod.id, ver.version)
    message.success(`已卸载 ${mod.name} ${ver.version}`)
    await refreshList(true)
  } catch (e) {
    message.error(String(e))
  } finally {
    delete busyMap.value[key]
  }
}

function onCardSwitch(mod: SoftModuleInfo, targetRunning: boolean) {
  const inst = installedVersionsForScope(mod)
  if (inst.length !== 1) {
    openDrawer(mod, 'service')
    return
  }
  void toggleService(mod, targetRunning, verSelKey(inst[0]!))
}

async function toggleService(mod: SoftModuleInfo, targetRunning: boolean, version?: string) {
  if (!mod.is_service) return
  const verObj = version ? mod.versions.find((v) => verSelKey(v) === version) : undefined
  if (verObj?.target_id || (!version && !hasLocalInstalled(mod) && remoteInstancesOf(mod).length)) {
    const inst = verObj?.target_id ? verObj : remoteInstancesOf(mod)[0]!
    const profile = inst.target_id ? sessions.getProfile('ftp', inst.target_id) : undefined
    const rapp = REMOTE_APP_MAP[inst.remote_app_id || remoteAppIdFor(mod.id) || '']
    if (!profile || !rapp) return
    const key = `svc:${mod.id}@${verSelKey(inst)}`
    busyMap.value[key] = true
    try {
      const res = await remoteTasks.doServiceAction(profile, rapp, targetRunning ? 'start' : 'stop', undefined, inst.remote_version)
      if (res.ok) message.success(`${mod.name} ${targetRunning ? '已启动' : '已停止'}（${inst.target_label}）`)
      else message.warning(res.message)
      await refreshRemoteTarget(mod, profile.id)
    } catch (e) {
      message.error(String(e instanceof Error ? e.message : e))
    } finally {
      delete busyMap.value[key]
    }
    return
  }
  if (targetRunning && !isModInstalled(mod)) {
    openDrawer(mod, 'versions')
    message.warning(`请先安装 ${mod.name}`)
    return
  }
  const key = version ? `svc:${mod.id}@${version}` : `svc:${mod.id}`
  busyMap.value[key] = true
  try {
    const tip = targetRunning
      ? await api.softStart(mod.id, version || mod.active_version || undefined)
      : await api.softStop(mod.id, version)
    message.success(tip)
    await refreshList(true)
  } catch (e) {
    message.error(String(e))
    await refreshList(true)
  } finally {
    delete busyMap.value[key]
  }
}

async function restartService(mod: SoftModuleInfo, version?: string) {
  const verObj = version ? mod.versions.find((v) => verSelKey(v) === version) : undefined
  if (verObj?.target_id) {
    const profile = sessions.getProfile('ftp', verObj.target_id)
    const rapp = REMOTE_APP_MAP[verObj.remote_app_id || remoteAppIdFor(mod.id) || '']
    if (!profile || !rapp) return
    const key = `svc:${mod.id}@${verSelKey(verObj)}`
    busyMap.value[key] = true
    try {
      const res = await remoteTasks.doServiceAction(profile, rapp, 'restart', undefined, verObj.remote_version)
      if (res.ok) message.success(`${mod.name} 已重启（${verObj.target_label}）`)
      else message.warning(res.message)
      await refreshRemoteTarget(mod, profile.id)
    } catch (e) {
      message.error(String(e instanceof Error ? e.message : e))
    } finally {
      delete busyMap.value[key]
    }
    return
  }
  const key = version ? `svc:${mod.id}@${version}` : `svc:${mod.id}`
  busyMap.value[key] = true
  try {
    const tip = await api.softRestart(mod.id, version || mod.running_version || mod.active_version || undefined)
    message.success(tip)
    await refreshList(true)
  } catch (e) {
    message.error(String(e))
    await refreshList(true)
  } finally {
    delete busyMap.value[key]
  }
}

async function useVersion(mod: SoftModuleInfo, ver: SoftVersionInfo) {
  const key = `use:${mod.id}@${ver.version}`
  busyMap.value[key] = true
  try {
    const tip = await api.softUseVersion(mod.id, ver.version)
    message.success(tip)
    await refreshList(true)
  } catch (e) {
    message.error(String(e))
  } finally {
    delete busyMap.value[key]
  }
}

async function openDir(path: string) {
  try {
    await api.softOpenDir(path)
  } catch (e) {
    message.error(String(e))
  }
}

async function openWebsite(url: string) {
  try {
    await openExternal(url)
  } catch {
    window.open(url, '_blank')
  }
}

function syncAuthFields() {
  const mod = current.value
  if (!mod) return
  const verObj = selectedConfigVerObj.value
  authUser.value = verObj?.auth_user ?? mod.auth_user ?? ''
  authPass.value = verObj?.auth_pass ?? mod.auth_pass ?? ''
}

async function saveAuth() {
  const mod = current.value
  if (!mod) return
  const ver = mod.is_service ? (selectedConfigVersion.value || undefined) : undefined
  authSaving.value = true
  try {
    const tip = await api.softSaveCredentials(mod.id, authUser.value, authPass.value, ver)
    message.success(tip)
    await refreshList(true)
    syncAuthFields()
    if (activeTab.value === 'config') {
      await loadConfig()
    }
  } catch (e) {
    message.error(String(e))
  } finally {
    authSaving.value = false
  }
}

function copyCred(text: string, label: string) {
  if (!text) return
  void navigator.clipboard.writeText(text).then(() => message.success(`已复制${label}`))
}

watch([drawerOpen, () => current.value?.id, activeTab], () => {
  if (!drawerOpen.value) return
  const mod = current.value
  if (!mod) return
  syncAuthFields()
  if (activeTab.value === 'config' && !mod.has_config) {
    activeTab.value = 'versions'
    return
  }
  if (activeTab.value === 'logs' && (!mod.is_service || (!mod.log_files.length && !installedVersions.value.some((v) => v.target_id)))) {
    activeTab.value = 'versions'
    return
  }
  if (activeTab.value === 'config') void loadConfig()
  if (activeTab.value === 'logs') void loadLog()
})

watch(selectedLogName, () => {
  if (drawerOpen.value && activeTab.value === 'logs') void loadLog()
})

watch(selectedConfigVersion, () => {
  syncAuthFields()
  if (drawerOpen.value && activeTab.value === 'config') void loadConfig()
})

watch(selectedLogVersion, () => {
  if (drawerOpen.value && activeTab.value === 'logs') void loadLog()
})

let softDisposed = false

onMounted(async () => {
  const fn = await api.listenSoftInstallProgress((payload) => {
    if (softDisposed) return
    const key = progressKey(payload.soft_id, payload.version)
    if (payload.stage === 'cancelled' || cancelledKeys.value[key]) {
      delete progressMap.value[key]
      delete busyMap.value[key]
      return
    }
    progressMap.value[key] = payload
  })
  if (softDisposed) {
    fn()
    return
  }
  unlistenProgress = fn
  void loadInstallRoot()
  remoteTasks.registerProfilesSource(() => sessions.ftpProfiles)
  await refreshList()
  // 后台静默刷新已知远程服务器上软件的真实运行状态（不阻塞界面）
  const knownPids = new Set<string>()
  for (const map of Object.values(knownRemote.value)) {
    for (const pid of Object.keys(map)) knownPids.add(pid)
  }
  for (const pid of [...knownPids].slice(0, 6)) {
    const profile = sessions.getProfile('ftp', pid)
    if (profile) void refreshRemoteServerOverview(pid, false)
  }
  if (viewTarget.value) {
    if (sessions.getProfile('ftp', viewTarget.value)) {
      void refreshRemoteServerOverview(viewTarget.value, false)
    } else {
      viewTarget.value = ''
    }
  }
})

onUnmounted(() => {
  softDisposed = true
  unlistenProgress?.()
  unlistenProgress = null
})
</script>

<template>
  <WorkspaceLayout flat>
    <div class="soft-shell">
      <div class="soft-header">
        <div class="header-left">
          <div class="target-scope-box">
            <NIcon size="15" class="target-scope-icon"><DesktopOutline /></NIcon>
            <NSelect
              v-model:value="viewTarget"
              :options="viewTargetOptions"
              size="medium"
              class="target-scope-select"
              :consistent-menu-width="false"
              aria-label="选择查看哪台机器"
            />
          </div>
          <div class="status-tabs" role="group" aria-label="安装和运行状态">
            <button
              v-for="option in statusOptions"
              :key="option.key"
              type="button"
              :aria-pressed="status === option.key"
              @click="status = option.key"
            >
              <NIcon v-if="option.key === 'all'"><LayersOutline /></NIcon>
              <NIcon v-else-if="option.key === 'installed'"><CheckmarkCircleOutline /></NIcon>
              <i v-else class="dot" :class="{ live: option.count }" />
              {{ option.label }} <span>{{ option.count }}</span>
            </button>
          </div>
        </div>
        <div class="header-right">
          <NInput
            v-model:value="keyword"
            size="small"
            clearable
            placeholder="搜索软件名称或描述"
            class="soft-search"
          >
            <template #prefix>
              <NIcon size="14"><SearchOutline /></NIcon>
            </template>
          </NInput>
          <NTooltip trigger="hover">
            <template #trigger>
              <NButton size="small" quaternary @click="openInstallRootSetting">
                <template #icon><NIcon><FolderOpenOutline /></NIcon></template>
                安装目录
              </NButton>
            </template>
            <template v-if="isRemoteView">远程默认安装目录：{{ remoteRootFor(currentTargetProfileId) }}（点击修改，用于该服务器的压缩包安装）</template>
            <template v-else>默认安装目录：{{ defaultInstallRoot || '默认目录' }}（点击修改）</template>
          </NTooltip>
          <NButton size="small" quaternary :loading="loading || targetOverviewLoading || remoteOverviewLoading" @click="refreshCurrentView">
            <template #icon><NIcon><RefreshOutline /></NIcon></template>
            刷新
          </NButton>
        </div>
      </div>

      <div class="cat-tabs" role="group" aria-label="软件分类">
        <button
          v-for="cat in CATEGORIES"
          :key="cat.key"
          type="button"
          :aria-pressed="category === cat.key"
          @click="category = cat.key"
        >{{ cat.key === 'all' ? '全部分类' : cat.label }}</button>
      </div>

      <div class="soft-body xb-scroll">
        <div v-if="isRemoteView && remoteCatalogError" class="catalog-error" role="alert">
          <span>读取后台 Linux 软件版本库失败：{{ remoteCatalogError }}</span>
          <NButton size="tiny" secondary :loading="remoteCatalogLoading" @click="loadRemoteLinuxCatalog">重试</NButton>
        </div>
        <NSpin :show="(loading && !modules.length) || remoteOverviewLoading || remoteCatalogLoading">
          <div v-if="!loading && !remoteOverviewLoading && !remoteCatalogLoading && filteredModules.length === 0" class="empty-wrap">
            <NEmpty :description="isRemoteView ? (remoteCatalogError ? '后台软件版本库加载失败，请点击重试' : (scopeBaseModules.length ? '暂无匹配的软件服务' : '后台暂未同步可用于这台服务器的 Linux 版本')) : '暂无匹配的软件服务'">
              <template #extra>
                <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap">
                  <NButton v-if="keyword || category !== 'all' || status !== 'all'" size="small" secondary @click="resetFilters">清除筛选</NButton>
                  <NButton v-if="isRemoteView && remoteCatalogError" size="small" secondary type="primary" :loading="remoteCatalogLoading" @click="loadRemoteLinuxCatalog">重试</NButton>
                </div>
              </template>
            </NEmpty>
          </div>

          <div v-else class="soft-grid">
            <div
              v-for="mod in filteredModules"
              :key="mod.id"
              class="soft-card"
              :class="{ running: isRunningInScope(mod) }"
              @click="openDrawer(mod)"
            >
              <div class="card-top">
                <div
                  class="brand-icon"
                  :style="{ background: iconOf(mod.id).bg, color: iconOf(mod.id).fg }"
                  v-html="iconOf(mod.id).svg"
                />

                <div class="card-info">
                  <button type="button" class="card-name" :title="mod.name" @click.stop="openDrawer(mod)">{{ mod.name }}</button>
                  <div class="card-meta">
                    <span class="state" :class="{ live: isRunningInScope(mod) }">
                      <i class="dot" :class="{ live: isRunningInScope(mod) }" />{{ cardStatusText(mod) }}
                      <span v-if="mod.is_service && isRunningInScope(mod) && runningPortsForScope(mod)" class="port-text">{{ runningPortsForScope(mod) }}</span>
                    </span>
                    <span v-if="cardVersionLabel(mod)" class="version">{{ cardVersionLabel(mod) }}</span>
                    <span v-if="installedVersionsForScope(mod).length > 1" class="ver-count">共 {{ installedVersionsForScope(mod).length }} 个版本</span>
                  </div>
                </div>

                <div class="card-top-action" @click.stop>
                  <NSwitch
                    v-if="canToggleOnCard(mod)"
                    size="small"
                    :aria-label="(isRunningInScope(mod) ? '停止 ' : '启动 ') + mod.name"
                    :value="isRunningInScope(mod)"
                    :loading="isSvcBusy(mod)"
                    @update:value="(val) => onCardSwitch(mod, val)"                   />
                  <NTooltip v-else trigger="hover">
                    <template #trigger>
                      <button type="button" class="globe-btn" :aria-label="mod.name + ' 官网'" @click="openWebsite(mod.website)">
                        <NIcon size="15"><GlobeOutline /></NIcon>
                      </button>
                    </template>
                    官网：{{ mod.website }}
                  </NTooltip>
                </div>
              </div>

              <!-- 卡片内联下载进度 -->
              <p class="card-desc" :title="mod.description">{{ mod.description }}</p>
              <div v-if="activeProgressOf(mod)" class="card-progress" @click.stop>
                <NProgress
                  type="line"
                  :percentage="activeProgressOf(mod)!.percent"
                  :height="5"
                  :show-indicator="false"
                />
                <div class="card-progress-row">
                  <span class="card-progress-text">{{ activeProgressOf(mod)!.message }}</span>
                  <NButton
                    size="tiny"
                    text
                    type="error"
                    @click="cancelInstall(mod.id, activeProgressOf(mod)!.version)"
                  >
                    取消
                  </NButton>
                </div>
              </div>

              <!-- 底部快捷操作 -->
              <div class="card-footer" :class="{ available: !isInstalledInScope(mod) }" @click.stop>
                <template v-if="!mod.versions.length">
                  <NPopconfirm v-if="mod.brew_formula" @positive-click="installBrew(mod)">
                    <template #trigger>
                      <NButton size="tiny" secondary type="primary" :loading="isBusy('brew:' + mod.id)">Homebrew 安装</NButton>
                    </template>
                    将运行 brew install {{ mod.brew_formula }}，由 Homebrew 管理软件及依赖。确认安装？
                  </NPopconfirm>
                  <span v-else class="state">暂无适配包</span>
                  <NButton size="tiny" secondary type="primary" @click="openWebsite(mod.website)">前往官网 ↗</NButton>
                </template>
                <template v-else-if="!isInstalledInScope(mod)">
                  <NButton
                    size="tiny"
                    type="primary"
                    secondary
                    :disabled="!mod.versions.length"
                    :loading="!!activeProgressOf(mod)"
                    @click="openInstallModal(mod, installBaseVerFor(mod))"
                  >
                    <template #icon><NIcon><CloudDownloadOutline /></NIcon></template>
                    安装
                  </NButton>
                  <NButton size="tiny" quaternary @click="openDrawer(mod, 'versions')">
                    选择版本 <NIcon size="12"><ChevronForwardOutline /></NIcon>
                  </NButton>
                </template>
                <template v-else>
                  <NButton size="tiny" secondary type="primary" @click="openDrawer(mod, 'service')">
                    管理
                  </NButton>
                  <NButton
                    v-if="mod.has_config"
                    size="tiny"
                    quaternary
                    @click="openDrawer(mod, 'config')"
                  >
                    <template #icon><NIcon><SettingsOutline /></NIcon></template>
                    配置
                  </NButton>
                </template>
              </div>
            </div>
          </div>
        </NSpin>
      </div>
    </div>

    <!-- 右侧滑出管理抽屉：服务 / 版本管理 / 配置文件 / 日志 -->
    <NDrawer v-model:show="drawerOpen" width="min(680px, 100vw)" placement="right">
      <NDrawerContent v-if="current" closable>
        <template #header>
          <div class="drawer-head">
            <div
              class="brand-icon sm"
              :style="{ background: iconOf(current.id).bg, color: iconOf(current.id).fg }"
              v-html="iconOf(current.id).svg"
            />
            <div class="drawer-head-text">
              <div class="drawer-title-row">
                <span>{{ current.name }}</span>
                <NTag v-if="current.is_service && drawerRunningVers.length > 1" size="tiny" type="success" :bordered="false">
                  {{ drawerRunningVers.length }} 个版本运行中
                </NTag>
                <NTag v-else-if="current.is_service && drawerRunningVers.length === 1" size="tiny" type="success" :bordered="false">
                  运行中{{ drawerRunningVers[0].pid ? ' · PID ' + drawerRunningVers[0].pid : '' }}
                </NTag>
                <NTag v-else-if="current.is_service && installedVersions.length" size="tiny" :bordered="false">已停止</NTag>
                <NTag v-else-if="current.is_service" size="tiny" :bordered="false">未安装</NTag>
                <NTag v-else-if="installedVersions.length" size="tiny" type="success" :bordered="false">
                  已安装 {{ installedVersions.length }} 个版本
                </NTag>
                <NTag v-if="current.is_service && drawerRunningVers.length" size="tiny" :bordered="false">
                  端口 {{ drawerRunningVers.map((v) => v.port).filter(Boolean).join(' / ') || current.default_port }}
                </NTag>
              </div>
              <span class="drawer-sub">{{ current.description }}</span>
            </div>
          </div>
        </template>

        <div class="drawer-body">
          <!-- Tab 栏 -->
          <div class="drawer-tabs-row">
            <div class="soft-tabs">
              <button
                v-for="t in drawerTabs"
                :key="t.key"
                type="button"
                class="soft-tab"
                :class="{ active: activeTab === t.key }"
                @click="activeTab = t.key"
              >
                {{ t.label }}
              </button>
            </div>
            <NButton
              v-if="current.console_url && drawerRunningVers.length"
              size="tiny"
              type="primary"
              secondary
              @click="openWebsite(current.console_url)"
            >
              打开控制台
            </NButton>
            <NButton size="tiny" quaternary @click="openWebsite(current.website)">
              <template #icon><NIcon><GlobeOutline /></NIcon></template>
              官网
            </NButton>
          </div>

          <!-- Tab 1: 服务 / 已安装 -->
          <div v-if="activeTab === 'service'" class="tab-section">
            <div v-if="installedVersions.length === 0" class="empty-wrap">
              <NEmpty :description="`当前机器尚未安装任何 ${current.name} 版本`">
                <template #extra>
                  <div style="display:flex;justify-content:center;gap:8px">
                    <NButton type="primary" size="small" @click="openInstallForDrawerTarget">
                      安装此软件
                    </NButton>
                    <NButton size="small" quaternary @click="activeTab = 'versions'">
                      浏览可装版本
                    </NButton>
                  </div>
                </template>
              </NEmpty>
            </div>

            <table v-else class="ver-table">
              <thead>
                <tr>
                  <th>版本</th>
                  <th>状态</th>
                  <th style="text-align: right">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="ver in installedVersions" :key="verSelKey(ver)">
                  <td>
                    <div class="ver-name-cell">
                      <span class="ver-dot" :class="{ on: ver.running }" />
                      <strong>{{ ver.label }}</strong>
                      <NTag v-if="ver.active" size="tiny" type="primary" :bordered="false">默认</NTag>
                      <NTag v-if="current.is_service && ver.port" size="tiny" :type="ver.running ? 'success' : 'default'" :bordered="false">
                        :{{ ver.port }}
                      </NTag>
                    </div>
                    <div class="path-sub" :title="ver.install_dir">{{ ver.install_dir }}</div>
                  </td>
                  <td>
                    <NTag v-if="current.is_service && ver.running" size="small" type="success" :bordered="false">
                      运行中{{ ver.pid ? ` · ${ver.pid}` : '' }}
                    </NTag>
                    <NTag v-else-if="current.is_service" size="small" :bordered="false">未启动</NTag>
                    <NTag v-else-if="ver.active" size="small" type="success" :bordered="false">当前使用</NTag>
                    <NTag v-else size="small" :bordered="false">已安装</NTag>
                  </td>
                  <td class="ops-cell">
                    <template v-if="current.is_service">
                      <NButton
                        v-if="!ver.running"
                        size="tiny"
                        type="primary"
                        secondary
                        :loading="isBusy('svc:' + current.id + '@' + verSelKey(ver))"
                        @click="toggleService(current, true, verSelKey(ver))"
                      >
                        <template #icon><NIcon><PlayOutline /></NIcon></template>
                        启动
                      </NButton>
                      <template v-else>
                        <NButton
                          size="tiny"
                          type="error"
                          secondary
                          :loading="isBusy('svc:' + current.id + '@' + verSelKey(ver))"
                          @click="toggleService(current, false, verSelKey(ver))"
                        >
                          <template #icon><NIcon><StopOutline /></NIcon></template>
                          停止
                        </NButton>
                        <NButton
                          size="tiny"
                          secondary
                          :loading="isBusy('svc:' + current.id + '@' + verSelKey(ver))"
                          @click="restartService(current, verSelKey(ver))"
                        >
                          重启
                        </NButton>
                      </template>
                      <NButton
                        v-if="current.has_config"
                        size="tiny"
                        quaternary
                        @click="openVersionConfig(verSelKey(ver))"
                      >
                        <template #icon><NIcon><SettingsOutline /></NIcon></template>
                        配置
                      </NButton>
                    </template>
                    <template v-else-if="!ver.target_id">
                      <NButton
                        size="tiny"
                        :type="ver.active ? 'default' : 'primary'"
                        secondary
                        :disabled="ver.active"
                        :loading="isBusy(`use:${current.id}@${ver.version}`)"
                        @click="useVersion(current, ver)"
                      >
                        {{ ver.active ? '当前版本' : '设为默认' }}
                      </NButton>
                    </template>
                    <NButton v-if="!ver.target_id" size="tiny" quaternary title="打开安装目录" aria-label="打开安装目录" @click="openDir(ver.install_dir)">
                      <template #icon><NIcon><FolderOpenOutline /></NIcon></template>
                    </NButton>
                    <NPopconfirm v-if="!ver.version.startsWith('system:') && current.id !== 'kimi'" @positive-click="uninstallVersion(current, ver)">
                      <template #trigger>
                        <NButton
                          size="tiny"
                          quaternary
                          type="error"
                          title="卸载"
                          aria-label="卸载"
                          :loading="isBusy('rm:' + current.id + '@' + verSelKey(ver))"
                        >
                          <template #icon><NIcon><TrashOutline /></NIcon></template>
                        </NButton>
                      </template>
                      确定卸载 {{ ver.label }}{{ ver.target_label ? `（${ver.target_label}，默认保留数据）` : '' }} 吗？
                    </NPopconfirm>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Tab 2: 版本管理 -->
          <div v-else-if="activeTab === 'versions'" class="tab-section">
            <template v-if="isRemoteDrawerTarget">
              <NSpin :show="drawerRemoteVersionsLoading">
                <div class="install-modal-hint" style="margin: 0 0 10px">
                  版本列表来自后台软件版本库；点「安装」后在弹窗确认版本与安装目录。
                </div>
                <NEmpty v-if="drawerRemoteVersionsError && !drawerRemoteVersionsLoading" :description="`读取后台版本库失败：${drawerRemoteVersionsError}`">
                  <template #extra>
                    <NButton size="small" secondary @click="loadDrawerRemoteVersions">重试</NButton>
                  </template>
                </NEmpty>
                <NEmpty v-else-if="!remoteVersionChoices.length && !drawerRemoteVersionsLoading" description="暂无可用版本，请先在后台「软件版本」同步或添加" />
                <table v-else class="ver-table">
                  <thead>
                    <tr>
                      <th>可安装版本</th>
                      <th style="width: 110px">状态</th>
                      <th style="width: 90px; text-align: right">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in remoteVersionChoices" :key="row.version">
                      <td>
                        <div class="ver-name-cell">
                          <NIcon size="14" class="muted-icon"><CloudDownloadOutline /></NIcon>
                          <span>{{ row.label }}</span>
                        </div>
                      </td>
                      <td>
                        <span v-if="row.installed" class="installed-flag">
                          <NIcon size="14"><CheckmarkCircleOutline /></NIcon>
                          已安装
                        </span>
                        <span v-else class="not-installed">可安装</span>
                      </td>
                      <td class="ops-cell">
                        <NButton
                          size="tiny"
                          text
                          type="primary"
                          @click="openInstallModal(current, installBaseVerFor(current), { remoteVer: row.version })"
                        >
                          安装
                        </NButton>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </NSpin>
            </template>
            <template v-else>
            <NEmpty v-if="!tabVersions.length" :description="current.brew_formula ? '请在软件卡片上使用 Homebrew 安装。' : '当前系统暂无适配包，可从官网安装后刷新。'" />
            <table v-else class="ver-table">
              <thead>
                <tr>
                  <th>库</th>
                  <th style="width: 110px">版本</th>
                  <th style="width: 150px">是否安装</th>
                  <th style="width: 160px; text-align: right">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="ver in tabVersions" :key="verSelKey(ver)">
                  <td>
                    <div class="ver-name-cell">
                      <NIcon size="14" class="muted-icon"><CloudDownloadOutline /></NIcon>
                      <span>{{ ver.label }}</span>
                    </div>
                  </td>
                  <td class="mono">{{ ver.version }}</td>
                  <td>
                    <template
                      v-if="
                        progressMap[progressKey(current.id, ver.version)] &&
                        !progressMap[progressKey(current.id, ver.version)].done
                      "
                    >
                      <div class="prog-wrap">
                        <NProgress
                          type="line"
                          :percentage="progressMap[progressKey(current.id, ver.version)].percent"
                          :height="6"
                          :show-indicator="false"
                        />
                        <span class="prog-msg">
                          {{ progressMap[progressKey(current.id, ver.version)].message }}
                        </span>
                      </div>
                    </template>
                    <span v-else-if="ver.installed" class="installed-flag">
                      <NIcon size="15"><CheckmarkCircleOutline /></NIcon>
                      已安装
                    </span>
                    <span v-else class="not-installed">—</span>
                  </td>
                  <td class="ops-cell">
                    <template v-if="!ver.installed">
                      <NButton
                        v-if="isBusy(progressKey(current.id, ver.version)) && !remoteInstallKeys[progressKey(current.id, ver.version)]"
                        size="tiny"
                        text
                        type="error"
                        @click="cancelInstall(current.id, ver.version)"
                      >
                        取消
                      </NButton>
                      <NButton
                        v-else
                        size="tiny"
                        text
                        type="primary"
                        @click="openInstallModal(current, ver)"
                      >
                        安装
                      </NButton>
                    </template>
                    <template v-else>
                      <NButton v-if="!ver.target_id" size="tiny" text @click="openDir(ver.install_dir)">目录</NButton>
                      <NPopconfirm v-if="!ver.version.startsWith('system:') && current.id !== 'kimi'" @positive-click="uninstallVersion(current, ver)">
                        <template #trigger>
                          <NButton
                            size="tiny"
                            text
                            type="error"
                            :loading="isBusy('rm:' + current.id + '@' + verSelKey(ver))"
                          >
                            卸载
                          </NButton>
                        </template>
                        确定卸载 {{ ver.label }}{{ ver.target_label ? `（${ver.target_label}，默认保留数据）` : '' }} 吗？
                      </NPopconfirm>
                    </template>
                  </td>
                </tr>
              </tbody>
            </table>
            </template>
          </div>

          <!-- Tab 3: 配置文件 -->
          <div v-else-if="activeTab === 'config'" class="tab-section editor-body">
            <div v-if="current.is_service && installedVersions.length > 1" class="ver-switcher">
              <button
                v-for="ver in installedVersions"
                :key="verSelKey(ver)"
                type="button"
                class="log-pill"
                :class="{ active: selectedConfigVersion === verSelKey(ver) }"
                @click="selectedConfigVersion = verSelKey(ver)"
              >
                <span class="ver-dot" :class="{ on: ver.running }" />
                {{ ver.label }}{{ ver.port ? ` (:${ver.port})` : '' }}
              </button>
            </div>

            <!-- 当前版本的账号密码配置 -->
            <div v-if="current.supports_auth && !selectedConfigVerObj?.target_id" class="auth-box config-auth-box">
              <div class="auth-head">
                <strong>
                  登录账号与密码{{ selectedConfigVerObj ? `（${selectedConfigVerObj.label}）` : '' }}
                </strong>
                <span v-if="current.console_url" class="auth-url" @click="openWebsite(current.console_url)">
                  控制台：{{ current.console_url }}
                </span>
              </div>
              <div class="auth-grid">
                <div v-if="current.id !== 'redis'" class="auth-field">
                  <span class="auth-label">账号</span>
                  <NInput v-model:value="authUser" size="small" placeholder="账号" />
                </div>
                <div class="auth-field">
                  <span class="auth-label">密码</span>
                  <NInput
                    v-model:value="authPass"
                    size="small"
                    type="password"
                    show-password-on="click"
                    :placeholder="current.id === 'redis' ? '留空表示无密码' : '密码（MinIO/RustFS 至少 8 位）'"
                  />
                </div>
              </div>
              <div class="auth-actions">
                <NButton size="tiny" type="primary" :loading="authSaving" @click="saveAuth">
                  {{ (current.is_service ? selectedConfigVerObj?.running : current.running) ? '保存并重启生效' : '保存账号密码' }}
                </NButton>
                <NButton v-if="authUser" size="tiny" quaternary @click="copyCred(authUser, '账号')">
                  复制账号
                </NButton>
                <NButton v-if="authPass" size="tiny" quaternary @click="copyCred(authPass, '密码')">
                  复制密码
                </NButton>
              </div>
            </div>

            <div class="editor-toolbar">
              <span class="path-pill" :title="currentConfigPath">
                {{ currentConfigPath || '未找到配置文件' }}
              </span>
              <div class="editor-actions">
                <NButton
                  v-if="!selectedConfigVerObj?.target_id"
                  size="tiny"
                  quaternary
                  @click="(selectedConfigVerObj?.config_path || current.config_path) && openDir((selectedConfigVerObj?.config_path || current.config_path)!)"
                >
                  <template #icon><NIcon><FolderOpenOutline /></NIcon></template>
                  目录
                </NButton>
                <NPopconfirm v-if="!selectedConfigVerObj?.target_id" @positive-click="resetConfig">
                  <template #trigger>
                    <NButton size="tiny" quaternary :disabled="configSaving">恢复默认</NButton>
                  </template>
                  将覆盖当前配置文件为默认模板，确定吗？
                </NPopconfirm>
                <NButton size="tiny" type="primary" :loading="configSaving" @click="saveConfig(false)">
                  <template #icon><NIcon><SaveOutline /></NIcon></template>
                  保存
                </NButton>
                <NButton
                  v-if="current.is_service ? selectedConfigVerObj?.running : current.running"
                  size="tiny"
                  type="primary"
                  secondary
                  :loading="configSaving"
                  @click="saveConfig(true)"
                >
                  保存并重启
                </NButton>
              </div>
            </div>
            <NSpin :show="configLoading">
              <NInput
                v-model:value="configText"
                type="textarea"
                :autosize="{ minRows: 18, maxRows: 28 }"
                class="code-area"
                placeholder="配置文件内容..."
              />
            </NSpin>
          </div>

          <!-- Tab 4: 日志 -->
          <div v-else-if="activeTab === 'logs'" class="tab-section editor-body">
            <div v-if="current.is_service && installedVersions.length > 1" class="ver-switcher">
              <button
                v-for="ver in installedVersions"
                :key="verSelKey(ver)"
                type="button"
                class="log-pill"
                :class="{ active: selectedLogVersion === verSelKey(ver) }"
                @click="selectedLogVersion = verSelKey(ver)"
              >
                <span class="ver-dot" :class="{ on: ver.running }" />
                {{ ver.label }}{{ ver.port ? ` (:${ver.port})` : '' }}
              </button>
            </div>
            <div class="editor-toolbar">
              <div class="log-switcher">
                <button v-if="selectedRemoteLogInst" type="button" class="log-pill active">
                  <NIcon size="12"><DocumentTextOutline /></NIcon>
                  服务日志
                </button>
                <button v-else
                  v-for="lf in current.log_files"
                  :key="lf.name"
                  type="button"
                  class="log-pill"
                  :class="{ active: selectedLogName === lf.name }"
                  @click="selectedLogName = lf.name"
                >
                  <NIcon size="12"><DocumentTextOutline /></NIcon>
                  {{ lf.label }}
                </button>
              </div>
              <div class="editor-actions">
                <NButton size="tiny" quaternary :loading="logLoading" @click="loadLog">
                  <template #icon><NIcon><RefreshOutline /></NIcon></template>
                  刷新
                </NButton>
                <NButton v-if="!selectedRemoteLogInst" size="tiny" quaternary @click="clearLog">
                  <template #icon><NIcon><TrashOutline /></NIcon></template>
                  清空
                </NButton>
                <NButton
                  v-if="!selectedRemoteLogInst && current.log_files[0]"
                  size="tiny"
                  quaternary
                  @click="openDir(current.log_files[0].path)"
                >
                  <template #icon><NIcon><FolderOpenOutline /></NIcon></template>
                  目录
                </NButton>
              </div>
            </div>
            <NSpin :show="logLoading">
              <pre class="log-viewer">{{ logText || '暂无日志输出' }}</pre>
            </NSpin>
          </div>
        </div>
      </NDrawerContent>
    </NDrawer>

    <!-- 安装路径确认弹窗（本机安装保持原样；支持远程的软件多一行「安装到」选择服务器） -->
    <NModal
      v-model:show="installModalOpen"
      preset="card"
      :title="installTarget ? (isRemoteInstallModal ? `安装 ${installTarget.mod.name} 到远程服务器` : `安装 ${installTarget.mod.name} ${installTarget.ver.version}`) : '设置安装路径'"
      style="width: 520px; max-width: 92vw"
      :bordered="false"
    >
      <div class="install-modal-body">
        <template v-if="!isRemoteInstallModal">
          <div class="install-modal-label" style="margin-top: 12px">安装路径</div>
          <div class="install-path-row">
            <NInput
              v-model:value="installPathInput"
              size="small"
              placeholder="请输入或选择安装目录（例如 D:\Softwares\java\17.0.14）"
            />
            <NButton size="small" secondary @click="pickInstallFolder">
              <template #icon><NIcon><FolderOpenOutline /></NIcon></template>
              选择目录
            </NButton>
          </div>
          <div class="install-modal-hint">
            软件将直接解压安装到此目录，后续启动、切换默认版本与卸载均关联该路径。
          </div>
          <NCheckbox v-model:checked="saveAsDefaultRoot" size="small">
            同时将该目录的上级目录设为所有软件的默认安装根目录
          </NCheckbox>
        </template>

        <template v-else-if="installRemoteApp">
          <template v-if="isArchiveInstall">
            <div class="install-modal-label" style="margin-top: 14px">安装目录</div>
            <NInput v-model:value="installRemoteRoot" size="small" placeholder="/opt/xboard/softs" />
            <div class="install-modal-hint">
              每个版本会安装到该目录下的「软件名/版本号」子目录，配置、日志与数据存放在 /opt/xboard/runtime 对应目录。
            </div>
          </template>

          <div class="install-modal-label" style="margin-top: 14px">软件版本</div>
          <NSelect
            v-model:value="installRemoteVer"
            :options="installRemoteVersionOptions"
            :loading="installRemoteVersionsLoading"
            size="small"
          />
          <div v-if="isArchiveInstall && installRemoteVersionsError" class="install-modal-hint install-error">
            <span>读取后台版本失败：{{ installRemoteVersionsError }}</span>
            <NButton size="tiny" text type="primary" :loading="installRemoteVersionsLoading" @click="loadInstallRemoteVersions">重试</NButton>
          </div>

          <div class="install-modal-hint" style="margin-top: 12px">
            <template v-if="!installTargetProfileId">
              请先在页面顶部选择一台云服务器
            </template>
            <span v-else-if="installDetectLoading">正在连接服务器并检测系统环境…</span>
            <template v-else-if="installTargetInfo">
              {{ installTargetInfo.osPretty }} · {{ installTargetProfile?.username || 'root' }} 登录
              <template v-if="installTargetInfo.diskFreeMb > 0"> · 磁盘可用 {{ (Math.round(installTargetInfo.diskFreeMb / 102.4) / 10).toFixed(1) }}G</template>
            </template>
            <span v-else-if="installDetectError">
              连接检测失败：{{ installDetectError }}
              <NButton size="tiny" text type="primary" @click="detectInstallTarget">重试</NButton>
            </span>
          </div>

          <NInput
            v-if="showInstallSudoPass"
            v-model:value="installSudoPass"
            type="password"
            show-password-on="click"
            size="small"
            placeholder="请输入 sudo 密码（仅用于本次安装提权，不写入日志）"
            style="margin-top: 10px"
          />
          <div class="install-modal-hint" style="margin-top: 10px">
            <template v-if="isArchiveInstall">
              将下载官方 Linux 压缩包并解压到所选目录，直接运行二进制（不依赖系统软件源与 systemd）；数据库默认仅监听本机并自动生成密码，安装后可在详情页启停、修改配置和查看日志。
            </template>
            <template v-else>
              将通过 SSH 在目标服务器后台安装，自动处理依赖顺序、开机自启与国内镜像加速；数据库默认仅监听本机并自动生成密码，安装后可在「服务」页签直接启停与配置。
            </template>
          </div>
        </template>
      </div>
      <template #footer>
        <div class="install-modal-footer">
          <NButton size="small" @click="installModalOpen = false">取消</NButton>
          <NButton size="small" type="primary" :disabled="installConfirmDisabled" @click="confirmInstall">
            <template #icon><NIcon><CloudDownloadOutline /></NIcon></template>
            开始安装
          </NButton>
        </div>
      </template>
    </NModal>

    <!-- 远程服务器默认安装目录 -->
    <NModal v-model:show="remoteRootDialogOpen" preset="card" title="远程安装目录" style="width: 450px; max-width: 92vw" :bordered="false">
      <div class="install-modal-body">
        <div class="install-modal-label">服务器</div>
        <div class="remote-root-target">{{ remoteRootProfile?.name || remoteRootProfile?.host || '远程服务器' }}（{{ remoteRootProfile?.host || '' }}）</div>
        <div class="install-modal-label" style="margin-top: 12px">默认安装根目录</div>
        <NInput v-model:value="remoteRootInput" size="small" placeholder="/opt/xboard/softs" />
        <div class="install-modal-hint">
          适用于该服务器上的压缩包安装（MySQL、Nginx、Node 等软件），实际会安装到「根目录/软件名/版本号」。仅对远程 Linux 压缩包模式生效。
        </div>
      </div>
      <template #footer>
        <div class="install-modal-footer">
          <NButton size="small" @click="remoteRootDialogOpen = false">取消</NButton>
          <NButton size="small" type="primary" @click="saveRemoteInstallRoot">保存</NButton>
        </div>
      </template>
    </NModal>
  </WorkspaceLayout>
</template>

<style scoped>
.soft-shell {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--xb-bg);
  color: var(--xb-text);
  overflow: hidden;
}

.soft-header, .header-right, .status-tabs, .cat-tabs, .status-tabs button {
  display: flex;
  align-items: center;
}
.soft-header {
  flex-wrap: wrap;
  justify-content: space-between;
  padding: 14px 20px 6px;
  gap: 10px;
  background: var(--xb-surface);
}
.status-tabs {
  background: var(--xb-surface-inset);
  padding: 3px;
  gap: 2px;
  border-radius: 10px;
  border: 1px solid var(--xb-border-soft);
  max-width: 100%;
  overflow-x: auto;
}
.status-tabs button, .cat-tabs button {
  white-space: nowrap;
  color: var(--xb-text-secondary);
  background: transparent;
  border: 0;
  cursor: pointer;
  font-size: 13px;
  font-weight: 500;
}
.status-tabs button {
  height: 30px;
  padding: 0 12px;
  gap: 7px;
  border-radius: 7px;
}
.header-left { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; }
.target-scope-box {
  height: 38px;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding-left: 9px;
  border: 1px solid var(--xb-border-soft);
  border-radius: 9px;
  background: var(--xb-surface-raised);
}
.target-scope-icon { color: var(--xb-text-secondary); flex-shrink: 0; }
.target-scope-select { width: 216px; }
.target-scope-select :deep(.n-base-selection) { border: 0; box-shadow: none !important; background: transparent; }
.remote-root-target { font-size: 13px; color: var(--xb-text); }
.ver-count { font-size: 11px; color: var(--xb-text-muted); }
.port-text { font-family: ui-monospace, monospace; color: var(--xb-text-secondary); }
.status-tabs .n-icon { font-size: 15px; }
.status-tabs span { font-size: 12px; font-variant-numeric: tabular-nums; opacity: .8; }
.status-tabs button[aria-pressed=true] {
  color: var(--xb-primary);
  background: var(--xb-surface-raised);
  font-weight: 600;
  box-shadow: 0 1px 4px #0001, 0 0 0 1px var(--xb-border-soft);
}
.header-right { gap: 8px; max-width: 100%; }
.soft-search { width: clamp(155px, 21vw, 300px); min-width: 0; }
.cat-tabs {
  flex-shrink: 0;
  gap: clamp(16px, 2vw, 32px);
  padding: 0 22px;
  overflow-x: auto;
  background: var(--xb-surface);
  border-bottom: 1px solid var(--xb-border);
}
.cat-tabs button { padding: 12px 0 10px; border-bottom: 2px solid transparent; }
.cat-tabs button[aria-pressed=true] { border-color: currentColor; font-weight: 600; }
.cat-tabs button[aria-pressed=true], .cat-tabs button:hover, .status-tabs button:hover { color: var(--xb-primary); }
.soft-body {
  flex: 1;
  min-height: 0;
  padding: 16px 20px 24px;
  background: var(--xb-surface-inset);
}
.empty-wrap { padding: 12vh 0; }
.catalog-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  padding: 8px 12px;
  border-radius: 9px;
  border: 1px solid #fecaca;
  background: #fef2f2;
  color: #b91c1c;
  font-size: 12.5px;
}
.catalog-error span { min-width: 0; overflow-wrap: anywhere; }
.soft-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 276px), 1fr));
  gap: 14px;
}
.soft-card {
  background: var(--xb-surface);
  border: 1px solid var(--xb-border);
  border-radius: 14px;
  box-shadow: 0 2px 4px #00000004;
  padding: 14px 16px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  cursor: pointer;
  transition: border-color .16s, box-shadow .16s;
}
.soft-card.running { border-color: #10b98159; }
.soft-card:hover, .soft-card:focus-within {
  border-color: color-mix(in srgb, var(--xb-primary) 32%, var(--xb-border));
  box-shadow: 0 5px 16px #0000000a;
}
.card-top { display: flex; align-items: center; gap: 12px; }
@media (max-width: 820px) {
  .soft-header { padding: 10px 12px 2px; }
  .soft-body { padding: 12px; }
  .cat-tabs { padding: 0 12px; }
  .header-right { flex: 1 1 300px; }
  .soft-search { flex: 1; }
  .status-tabs button { padding: 0 8px; }
}

.brand-icon {
  width: 42px;
  height: 42px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.brand-icon.sm {
  width: 34px;
  height: 34px;
  border-radius: 8px;
}

.brand-icon :deep(svg) {
  width: 24px;
  height: 24px;
  fill: currentColor;
  display: block;
}

.brand-icon.sm :deep(svg) {
  width: 20px;
  height: 20px;
}

.card-info {
  flex: 1;
  min-width: 0;
}

.card-name {
  display: block;
  max-width: 100%;
  background: none;
  border: 0;
  padding: 0;
  font-size: 15px;
  font-weight: 650;
  color: var(--xb-text);
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.card-meta, .state { display: flex; align-items: center; gap: 6px; }
.card-meta {
  flex-wrap: wrap;
  margin-top: 3px;
  font-size: 11px;
  color: var(--xb-text-secondary);
  overflow-wrap: anywhere;
}
.version { font-family: ui-monospace, monospace; }
.state + .version { padding-left: 7px; border-left: 1px solid var(--xb-border); }
.dot { width: 7px; height: 7px; flex: none; border-radius: 50%; background: var(--xb-text-muted); }
.dot.live { background: #10b981; box-shadow: 0 0 0 3px #10b9811c; }
.state.live { color: #07845c; }
:global(html.dark .soft-card .state.live) { color: #34d399; }

.card-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--xb-text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.card-top-action {
  flex-shrink: 0;
  display: flex;
  align-items: center;
}

.globe-btn {
  border: none;
  background: transparent;
  color: var(--xb-text-muted);
  cursor: pointer;
  padding: 4px;
  border-radius: 6px;
  display: inline-flex;
}

.globe-btn:hover {
  color: var(--xb-primary);
  background: var(--xb-primary-soft);
}

.card-progress {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.card-progress-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.card-progress-text {
  font-size: 11px;
  color: var(--xb-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-footer.available { justify-content: space-between; }
.card-footer :deep(.n-button) { height: 26px; border-radius: 7px; }
.card-footer :deep(.n-button:first-child) {
  padding: 0 10px;
  background: var(--xb-primary-soft);
  color: var(--xb-primary);
  font-weight: 600;
}
.card-footer :deep(.n-button:first-child:not(.n-button--disabled):hover) {
  background: var(--xb-primary);
  color: var(--xb-on-primary);
}
.card-footer {
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  gap: 6px;
  padding-top: 9px;
  border-top: 1px solid var(--xb-border-soft);
  margin-top: auto;
}

.drawer-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.drawer-head-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.drawer-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 600;
}

.drawer-sub {
  font-size: 12px;
  color: var(--xb-text-muted);
  font-weight: 400;
}

.drawer-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.drawer-tabs-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.soft-tabs {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border-radius: 8px;
  background: var(--xb-surface-inset);
  border: 1px solid var(--xb-border);
}

.soft-tab {
  border: none;
  background: transparent;
  color: var(--xb-text-secondary);
  font-size: 12px;
  font-weight: 500;
  padding: 5px 14px;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.14s ease;
}

.soft-tab:hover {
  color: var(--xb-text);
}

.soft-tab.active {
  background: var(--xb-primary);
  color: var(--xb-on-primary);
}

.tab-section {
  width: 100%;
}

.ver-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.ver-table th {
  text-align: left;
  font-size: 12px;
  font-weight: 600;
  color: var(--xb-text-secondary);
  padding: 8px 6px;
  border-bottom: 1px solid var(--xb-border);
}

.ver-table td {
  padding: 11px 6px;
  border-bottom: 1px solid var(--xb-border-soft);
  color: var(--xb-text);
  vertical-align: middle;
}

.ver-table tr:last-child td {
  border-bottom: none;
}

.ver-name-cell {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.ver-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--xb-text-muted);
  opacity: 0.45;
}

.ver-dot.on {
  background: #10b981;
  opacity: 1;
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.2);
}

.path-sub {
  margin-top: 3px;
  font-size: 11px;
  color: var(--xb-text-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  max-width: 280px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.muted-icon {
  color: var(--xb-text-muted);
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}

.ops-cell {
  text-align: right;
  white-space: nowrap;
}

.ops-cell > * + * {
  margin-left: 8px;
}

.auth-box {
  margin-top: 16px;
  padding: 12px 14px;
  border-radius: 9px;
  background: var(--xb-surface-inset);
  border: 1px solid var(--xb-border);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.auth-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
}

.auth-url {
  font-size: 12px;
  color: var(--xb-primary);
  cursor: pointer;
  font-family: ui-monospace, Consolas, monospace;
}

.auth-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 10px;
}

.auth-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.auth-label {
  font-size: 11px;
  color: var(--xb-text-muted);
}

.auth-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.installed-flag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #10b981;
  font-size: 12px;
  font-weight: 500;
}

.not-installed {
  color: var(--xb-text-muted);
}

.prog-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.prog-msg {
  font-size: 11px;
  color: var(--xb-text-muted);
}

.editor-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.editor-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.path-pill {
  font-size: 11px;
  color: var(--xb-text-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  max-width: 340px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.editor-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.code-area :deep(textarea) {
  font-family: 'Cascadia Code', 'JetBrains Mono', Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
}

.ver-switcher {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
}

.config-auth-box {
  margin-top: 0 !important;
  margin-bottom: 12px;
}

.log-switcher {
  display: inline-flex;
  gap: 6px;
}

.log-pill {
  border: 1px solid var(--xb-border);
  background: transparent;
  color: var(--xb-text-secondary);
  font-size: 12px;
  padding: 3px 10px;
  border-radius: 6px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.log-pill.active {
  background: var(--xb-primary-soft);
  color: var(--xb-primary);
  border-color: var(--xb-primary-border);
}

.log-viewer {
  margin: 0;
  padding: 12px 14px;
  min-height: 360px;
  max-height: 520px;
  overflow: auto;
  background: var(--xb-surface-inset);
  border: 1px solid var(--xb-border-soft);
  border-radius: 8px;
  font-family: 'Cascadia Code', 'JetBrains Mono', Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  color: var(--xb-text);
  white-space: pre-wrap;
  word-break: break-all;
}

.install-modal-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.install-modal-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--xb-text);
}

.install-path-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.install-modal-hint {
  font-size: 12px;
  color: var(--xb-text-muted);
  line-height: 1.5;
}
.install-modal-hint.install-error {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  color: #b91c1c;
  overflow-wrap: anywhere;
}

.install-modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
