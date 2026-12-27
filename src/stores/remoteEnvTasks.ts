import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api from '@/api'
import type { FtpProfile } from '@/stores/sessions'
import { sshConnectFields } from '@/utils/sshConfig'
import {
  REMOTE_APP_MAP,
  b64Utf8,
  buildRecoverTasksCommand,
  buildRemoteDetectCommand,
  buildTaskFiles,
  buildTaskLaunchCommand,
  buildTaskPollCommand,
  defaultPortFor,
  defaultVersionFor,
  generateStrongPassword,
  parseRemoteDetect,
  parseRemoteTaskPoll,
  readRemoteConfigCommand,
  readRemoteLogsCommand,
  resolveInstallOrder,
  serviceActionCommand,
  serviceStatusCommand,
  uninstallRemoteCommand,
  writeRemoteConfigCommand,
  type RemoteAppMeta,
  type RemoteDetectResult,
  type RemoteItemStatus,
  type RemoteServerInfo,
  type RemoteTaskOptions,
  type RemoteTaskItemSpec,
} from '@/utils/remoteEnvCatalog'
import {
  XB_DEFAULT_INSTALL_ROOT,
  isArchiveApp,
  type RemoteArchiveVersion,
} from '@/utils/remoteArchive'

export interface RemoteTrackedTask {
  taskId: string
  profileId: string
  serverLabel: string
  serverHost: string
  title: string
  createdAt: number
  state: 'running' | 'done' | 'done_partial' | 'fail'
  percent: number
  currentItem: string
  message: string
  itemIds: string[]
  itemVersions: Record<string, string>
  itemStates: Record<string, RemoteItemStatus>
  errors: Record<string, string>
  log: string
  passSaved: boolean
  dbPassword: string
  notified?: boolean
}

export interface RemoteInstallHistoryItem {
  id: string
  taskId: string
  profileId: string
  serverLabel: string
  serverHost: string
  title: string
  itemIds: string[]
  itemVersions: Record<string, string>
  state: 'done' | 'done_partial' | 'fail'
  startedAt: number
  finishedAt: number
}

export interface RemoteDbCredential {
  username: string
  password: string
  port?: number
  updatedAt: number
}

export interface RemoteServiceStatus {
  unit: string
  active: string
  enabled: string
  memMb: number
  ports: Record<string, boolean>
  /** 压缩包模式当前正在运行的版本（来自 unit=archive:<version>） */
  activeVersion?: string
}

const HISTORY_KEY = 'xb-remote-install-history-v1'
const CREDS_KEY = 'xb-remote-db-creds-v1'

const execSessions = new Map<string, string>()
const connectPromises = new Map<string, Promise<string>>()
const execQueues = new Map<string, Promise<unknown>>()
const sudoPasswords = new Map<string, string>()
const pollingFlags = new Map<string, boolean>()
let pollTimer: ReturnType<typeof setInterval> | null = null

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

async function rawConnectExec(profile: FtpProfile): Promise<string> {
  const fields = sshConnectFields(profile)
  const res = await api.ftpConnect(fields)
  const sid = String(res.session_id || '')
  if (!sid) throw new Error(res.message || 'SSH 连接失败')
  execSessions.set(profile.id, sid)
  return sid
}

function enqueue<T>(profileId: string, job: () => Promise<T>): Promise<T> {
  const prev = execQueues.get(profileId) || Promise.resolve()
  const next = prev.then(job, job)
  execQueues.set(
    profileId,
    next.then(
      () => undefined,
      () => undefined,
    ),
  )
  return next
}

export const useRemoteEnvTasksStore = defineStore('remoteEnvTasks', () => {
  const tasks = ref<RemoteTrackedTask[]>([])
  const detectMap = ref<Record<string, Record<string, { installed: boolean; version: string; versions?: string[] }>>>({})
  const serverInfoMap = ref<Record<string, RemoteServerInfo>>({})
  const detectLoading = ref<Record<string, boolean>>({})
  const serviceStatusCache = ref<Record<string, RemoteServiceStatus>>({})
  const history = ref<RemoteInstallHistoryItem[]>(
    safeJsonParse<RemoteInstallHistoryItem[]>(localStorage.getItem(HISTORY_KEY), []),
  )
  const credentials = ref<Record<string, RemoteDbCredential>>(
    safeJsonParse<Record<string, RemoteDbCredential>>(localStorage.getItem(CREDS_KEY), {}),
  )

  const runningTasks = computed(() => tasks.value.filter((t) => t.state === 'running'))
  const recentTasks = computed(() =>
    [...tasks.value].sort((a, b) => b.createdAt - a.createdAt),
  )

  function setSudoPassword(profileId: string, pass: string) {
    if (pass) sudoPasswords.set(profileId, pass)
    else sudoPasswords.delete(profileId)
  }

  function getSudoPassword(profileId: string): string {
    return sudoPasswords.get(profileId) || ''
  }

  async function getExecSessionId(profile: FtpProfile, forceNew = false): Promise<string> {
    const cached = execSessions.get(profile.id)
    if (cached && !forceNew) return cached
    let pending = connectPromises.get(profile.id)
    if (!pending || forceNew) {
      pending = rawConnectExec(profile).finally(() => {
        connectPromises.delete(profile.id)
      })
      connectPromises.set(profile.id, pending)
    }
    return pending
  }

  function dropExecSession(profileId: string) {
    execSessions.delete(profileId)
  }

  async function withExec<T>(
    profile: FtpProfile,
    fn: (sessionId: string) => Promise<T>,
  ): Promise<T> {
    return enqueue(profile.id, async () => {
      let sid = await getExecSessionId(profile)
      try {
        return await fn(sid)
      } catch (firstErr) {
        dropExecSession(profile.id)
        sid = await getExecSessionId(profile, true)
        try {
          return await fn(sid)
        } catch {
          throw firstErr
        }
      }
    })
  }

  async function runShell(
    profile: FtpProfile,
    command: string,
    timeoutSecs = 30,
    sudoPrime = false,
  ): Promise<string> {
    let cmd = command
    if (sudoPrime && profile.username !== 'root') {
      const pass = getSudoPassword(profile.id)
      if (pass) {
        cmd = `printf '%s' '${b64Utf8(pass)}' | base64 -d | sudo -S -p '' -v >/dev/null 2>&1; ${cmd}`
      }
    }
    const out = await withExec(profile, (sid) => api.ftpExec(sid, cmd, timeoutSecs))
    return String(out || '')
  }

  async function detectProfile(profile: FtpProfile, force = false): Promise<RemoteDetectResult> {
    if (!force && detectMap.value[profile.id] && serverInfoMap.value[profile.id]) {
      return {
        server: serverInfoMap.value[profile.id]!,
        apps: detectMap.value[profile.id]!,
      }
    }
    detectLoading.value[profile.id] = true
    try {
      const out = await runShell(profile, buildRemoteDetectCommand(), 30)
      const parsed = parseRemoteDetect(out)
      detectMap.value[profile.id] = parsed.apps
      if (parsed.server) serverInfoMap.value[profile.id] = parsed.server
      return parsed
    } finally {
      detectLoading.value[profile.id] = false
    }
  }

  function saveHistoryRecord(task: RemoteTrackedTask) {
    history.value = [
      {
        id: `${task.taskId}-${Date.now()}`,
        taskId: task.taskId,
        profileId: task.profileId,
        serverLabel: task.serverLabel,
        serverHost: task.serverHost,
        title: task.title,
        itemIds: task.itemIds,
        itemVersions: { ...task.itemVersions },
        state: task.state === 'running' ? 'done' : task.state,
        startedAt: task.createdAt,
        finishedAt: Date.now(),
      },
      ...history.value.filter((h) => h.taskId !== task.taskId),
    ].slice(0, 40)
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history.value))
    } catch {
      /* ignore storage quota */
    }
  }

  function saveCredentialsForTask(task: RemoteTrackedTask) {
    for (const appId of task.itemIds) {
      const app = REMOTE_APP_MAP[appId]
      if (!app || app.linkKind !== 'db' || !app.dbKind) continue
      if (!task.passSaved && app.dbKind !== 'mongodb') continue
      if (!task.dbPassword && app.dbKind !== 'mongodb') continue
      const itemSt = task.itemStates[appId]
      if (!itemSt || itemSt.state !== 'ok') continue
      const isRedis = app.dbKind === 'redis'
      const password = app.dbKind === 'mongodb' ? '' : task.dbPassword
      const username = isRedis || app.dbKind === 'mongodb' ? '' : app.dbUser || 'root'
      const port = defaultPortFor(app)
      const rec: RemoteDbCredential = { username, password, port, updatedAt: Date.now() }
      credentials.value[`${task.profileId}:${appId}`] = rec
      credentials.value[`host:${task.serverHost}:${app.dbKind}`] = rec
    }
    try {
      localStorage.setItem(CREDS_KEY, JSON.stringify(credentials.value))
    } catch {
      /* ignore */
    }
  }

  function getDbCredential(profileId: string, serverHost: string, app: RemoteAppMeta): RemoteDbCredential | null {
    if (!app.dbKind) return null
    return (
      credentials.value[`${profileId}:${app.id}`] ||
      credentials.value[`host:${serverHost}:${app.dbKind}`] ||
      null
    )
  }

  function saveManualDbCredential(
    profileId: string,
    serverHost: string,
    app: RemoteAppMeta,
    cred: RemoteDbCredential,
  ) {
    credentials.value[`${profileId}:${app.id}`] = cred
    if (app.dbKind) credentials.value[`host:${serverHost}:${app.dbKind}`] = cred
    try {
      localStorage.setItem(CREDS_KEY, JSON.stringify(credentials.value))
    } catch {
      /* ignore */
    }
  }

  function applyPoll(taskArg: RemoteTrackedTask, poll: ReturnType<typeof parseRemoteTaskPoll>, profile?: FtpProfile) {
    const task = tasks.value.find((t) => t.taskId === taskArg.taskId) || taskArg
    task.percent = Math.max(0, Math.min(100, poll.percent || task.percent))
    task.currentItem = poll.currentItem
    task.message = poll.message
    task.itemStates = { ...task.itemStates, ...poll.itemStates }
    task.errors = poll.errors
    if (poll.log) task.log = poll.log
    task.passSaved = task.passSaved || poll.passSaved
    for (const [id, st] of Object.entries(task.itemStates)) {
      if (st.state === 'ok' && st.version) task.itemVersions[id] = st.version
    }
    const finished = poll.state !== 'running' && !poll.processAlive
    const failedState = poll.state === 'fail' && !poll.processAlive
    if (finished || failedState) {
      task.state = poll.state === 'done' ? 'done' : poll.state === 'done_partial' ? 'done_partial' : 'fail'
      if (task.state === 'done') task.percent = 100
      saveHistoryRecord(task)
      saveCredentialsForTask(task)
      if (profile) void detectProfile(profile, true).catch(() => undefined)
      ensurePolling()
    }
  }

  async function pollOneTask(task: RemoteTrackedTask, profiles: FtpProfile[]) {
    if (pollingFlags.get(task.taskId)) return
    const profile = profiles.find((p) => p.id === task.profileId)
    if (!profile) return
    pollingFlags.set(task.taskId, true)
    try {
      const out = await runShell(profile, buildTaskPollCommand(task.taskId, true), 20)
      if (!out.includes('XB_STATE_BEGIN')) return
      const poll = parseRemoteTaskPoll(out)
      applyPoll(task, poll, profile)
    } catch {
      // 网络抖动时保留 running，下一轮会自动重连恢复
    } finally {
      pollingFlags.set(task.taskId, false)
    }
  }

  async function pollTick(profiles: FtpProfile[]) {
    const running = tasks.value.filter((t) => t.state === 'running')
    if (!running.length) {
      ensurePolling()
      return
    }
    await Promise.allSettled(running.map((t) => pollOneTask(t, profiles)))
  }

  let profilesResolver: (() => FtpProfile[]) | null = null

  function registerProfilesSource(fn: () => FtpProfile[]) {
    profilesResolver = fn
  }

  function ensurePolling() {
    const hasRunning = tasks.value.some((t) => t.state === 'running')
    if (hasRunning && !pollTimer) {
      pollTimer = setInterval(() => {
        if (profilesResolver) void pollTick(profilesResolver())
      }, 2000)
    } else if (!hasRunning && pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }

  async function startInstallTask(
    profile: FtpProfile,
    selectedIds: string[],
    options: Omit<RemoteTaskOptions, 'dbPassword' | 'title'> & {
      title?: string
      dbPassword?: string
      versions?: Record<string, string>
      versionUrls?: Record<string, { url: string; mirrorUrl?: string }>
      sudoPass?: string
    },
  ): Promise<string> {
    if (options.sudoPass) setSudoPassword(profile.id, options.sudoPass)
    const ordered = resolveInstallOrder(selectedIds)
    if (!ordered.length) throw new Error('请先勾选要安装的软件')

    const info = await detectProfile(profile, true).catch((err) => {
      throw new Error(err instanceof Error ? err.message : '连接服务器失败，请检查 SSH 连接')
    })
    const sudoState = info.server?.sudoState || (profile.username === 'root' ? 'root' : 'sudo_need')
    if (sudoState === 'sudo_need' && !getSudoPassword(profile.id)) {
      const err = new Error('NEED_SUDO_PASS') as Error & { code?: string }
      err.code = 'NEED_SUDO_PASS'
      throw err
    }

    const dbPassword = options.dbPassword || generateStrongPassword(16)
    const taskId = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    const arch = info.server?.arch === 'arm' ? 'arm' : 'x86'
    const specs: RemoteTaskItemSpec[] = []
    for (const id of ordered) {
      const app = REMOTE_APP_MAP[id]!
      const port = options.portOverrides?.[id] || defaultPortFor(app)
      if (isArchiveApp(id)) {
        let ver = options.versions?.[id] || ''
        let meta: { url: string; mirrorUrl?: string } | undefined = options.versionUrls?.[id]?.url
          ? options.versionUrls[id]
          : undefined
        if (!ver || !meta) {
          let cloud: RemoteArchiveVersion[] = []
          try {
            cloud = (await api.cloudSoftVersions('linux', arch, id)) as RemoteArchiveVersion[]
          } catch (e) {
            throw new Error(`读取后台 ${app.name} Linux 版本失败：${e instanceof Error ? e.message : String(e)}`)
          }
          const list = cloud.filter((v) => v && v.url)
          if (!list.length) throw new Error(`后台暂无 ${app.name} 的 Linux ${arch === 'arm' ? 'ARM64' : 'x64'} 可用版本，请先在管理后台同步或添加`)
          if (!ver) ver = list[0]!.version
          if (!meta) {
            const hit =
              list.find((v) => v.version === ver) ||
              list.find((v) => v.mVersion && ver.startsWith(v.mVersion)) ||
              list[0]
            if (hit) meta = { url: hit.url, mirrorUrl: hit.mirrorUrl }
          }
          if (!meta?.url) throw new Error(`后台未找到 ${app.name} ${ver} 的可用下载地址`)
        }
        specs.push({ id, version: ver, port, url: meta.url, mirrorUrl: meta.mirrorUrl })
      } else {
        specs.push({ id, version: options.versions?.[id] || defaultVersionFor(app), port })
      }
    }

    const title = options.title || (specs.length === 1 ? `${REMOTE_APP_MAP[specs[0]!.id]!.name} 安装` : `${specs.length} 个软件安装`)
    const taskOpts: RemoteTaskOptions = {
      title,
      dbPassword,
      sudoPass: getSudoPassword(profile.id) || undefined,
      mirrorAccel: options.mirrorAccel !== false,
      verify: options.verify !== false,
      failPolicy: options.failPolicy || 'continue',
      portOverrides: options.portOverrides || {},
      installRoot: options.installRoot || XB_DEFAULT_INSTALL_ROOT,
    }
    const files = buildTaskFiles(taskId, specs, taskOpts, sudoState)
    const cmd = buildTaskLaunchCommand(taskId, files)
    const out = await runShell(profile, cmd, 25)
    if (!out.includes('XB_ENV_STARTED')) {
      throw new Error('远程安装任务启动失败，请确认服务器 SSH 通道可用')
    }

    const itemStates: Record<string, RemoteItemStatus> = {}
    const itemVersions: Record<string, string> = {}
    for (const s of specs) {
      const existing = detectMap.value[profile.id]?.[s.id]
      itemStates[s.id] = existing?.installed
        ? { state: 'pending', version: existing.version, message: '' }
        : { state: 'pending', version: '', message: '' }
    }

    const task: RemoteTrackedTask = {
      taskId,
      profileId: profile.id,
      serverLabel: profile.name || profile.host,
      serverHost: profile.host,
      title,
      createdAt: Date.now(),
      state: 'running',
      percent: 0,
      currentItem: specs[0]?.id || '',
      message: '任务已下发，正在远端准备环境…',
      itemIds: specs.map((s) => s.id),
      itemVersions,
      itemStates,
      errors: {},
      log: '',
      passSaved: false,
      dbPassword,
    }
    tasks.value.unshift(task)
    ensurePolling()
    void pollOneTask(tasks.value[0]!, [profile])
    return taskId
  }

  async function resumeRemoteTasks(profiles: FtpProfile[]) {
    // 页面刷新后，找回同主机上还在运行的任务目录（尽力恢复展示）
    const uniq = new Map<string, FtpProfile>()
    for (const p of profiles) uniq.set(p.id, p)
    for (const profile of uniq.values()) {
      try {
        const out = await runShell(profile, buildRecoverTasksCommand(), 12)
        const dirs = out.split('\n').map((s) => s.trim()).filter((s) => s.startsWith('/tmp/.xb-task-'))
        for (const dir of dirs) {
          const taskId = dir.replace('/tmp/.xb-task-', '')
          if (tasks.value.some((t) => t.taskId === taskId && t.profileId === profile.id)) continue
          const pollOut = await runShell(profile, buildTaskPollCommand(taskId, true), 15)
          const poll = parseRemoteTaskPoll(pollOut)
          if (poll.state !== 'running' || !poll.processAlive) continue
          const itemStates: Record<string, RemoteItemStatus> = { ...poll.itemStates }
          tasks.value.push({
            taskId,
            profileId: profile.id,
            serverLabel: profile.name || profile.host,
            serverHost: profile.host,
            title: `后台安装任务（${poll.itemOrder.length} 项）`,
            createdAt: Date.now() - 60_000,
            state: 'running',
            percent: poll.percent,
            currentItem: poll.currentItem,
            message: poll.message,
            itemIds: poll.itemOrder,
            itemVersions: {},
            itemStates,
            errors: poll.errors,
            log: poll.log,
            passSaved: poll.passSaved,
            dbPassword: '',
          })
        }
      } catch {
        /* 单台不可达时跳过 */
      }
    }
    ensurePolling()
  }

  async function fetchServiceStatus(profile: FtpProfile, app: RemoteAppMeta): Promise<RemoteServiceStatus> {
    const out = await runShell(profile, serviceStatusCommand(app), 20, true)
    const metaMatch = out.match(/@@SVC_META_BEGIN([\s\S]*?)@@SVC_META_END/)
    const st: RemoteServiceStatus = { unit: '', active: '', enabled: '', memMb: 0, ports: {} }
    if (metaMatch) {
      for (const line of metaMatch[1]!.split('\n')) {
        const idx = line.indexOf('=')
        if (idx < 0) continue
        const k = line.slice(0, idx).trim()
        const v = line.slice(idx + 1).trim()
        if (k === 'unit') {
          st.unit = v
          if (v.startsWith('archive:') && v.length > 'archive:'.length) st.activeVersion = v.slice('archive:'.length)
        }
        else if (k === 'active') st.active = v
        else if (k === 'enabled') st.enabled = v
        else if (k === 'mem_mb') st.memMb = Number(v) || 0
        else if (k.startsWith('port_')) st.ports[k.slice(5)] = v === '1'
      }
    }
    serviceStatusCache.value[`${profile.id}:${app.id}`] = st
    return st
  }

  async function doServiceAction(
    profile: FtpProfile,
    app: RemoteAppMeta,
    action: 'start' | 'stop' | 'restart' | 'enable' | 'disable',
    sudoPass?: string,
    version?: string,
  ): Promise<{ ok: boolean; message: string }> {
    if (sudoPass) setSudoPassword(profile.id, sudoPass)
    let out = ''
    try {
      out = await runShell(profile, serviceActionCommand(action, app, version, sudoPass), 30, true)
    } catch (e) {
      return { ok: false, message: String(e instanceof Error ? e.message : e).slice(0, 160) }
    }
    if (out.includes('XB_SVC_NO_META') || out.includes('XB_SVC_NO_CTL')) {
      return { ok: false, message: '服务器上未找到该版本的安装记录，请重新安装或刷新后再试' }
    }
    if (out.includes('XB_SVC_NO_UNIT')) {
      return { ok: false, message: '该软件未注册为系统服务，无需启停' }
    }
    if (out.includes('XB_SVC_OK') && !/Failed to|error/i.test(out)) {
      await fetchServiceStatus(profile, app).catch(() => undefined)
      await detectProfile(profile, true).catch(() => undefined)
      return { ok: true, message: '操作成功' }
    }
    return { ok: false, message: out.trim().split('\n').slice(-3).join('；') || '服务操作未完成' }
  }

  async function readConfig(profile: FtpProfile, app: RemoteAppMeta, version?: string) {
    const out = await runShell(profile, readRemoteConfigCommand(app, version), 20, true)
    const path = out.match(/@@CFG_INFO_BEGIN\s*\n([\s\S]*?)\n@@CFG_INFO_END/)?.[1]?.trim() || ''
    const bodyMatch = out.match(/@@CFG_BODY_BEGIN\n([\s\S]*)\n@@CFG_BODY_END/)
    const content = bodyMatch ? bodyMatch[1]! : ''
    return { path, content }
  }

  async function writeConfig(profile: FtpProfile, app: RemoteAppMeta, path: string, content: string) {
    void app
    const out = await runShell(profile, writeRemoteConfigCommand(path, content), 25, true)
    if (!out.includes('XB_WRITE_OK')) throw new Error(out.trim().slice(-200) || '写入配置失败（检查权限）')
    return true
  }

  async function readLogs(profile: FtpProfile, app: RemoteAppMeta, version?: string): Promise<string> {
    try {
      const out = await runShell(profile, readRemoteLogsCommand(app, version), 25, true)
      return out.trim()
    } catch (e) {
      return String(e instanceof Error ? e.message : e)
    }
  }

  async function uninstallApp(
    profile: FtpProfile,
    app: RemoteAppMeta,
    removeData: boolean,
    version?: string,
  ): Promise<{ ok: boolean; message: string }> {
    let out = ''
    try {
      out = await runShell(profile, uninstallRemoteCommand(app, removeData, version), 180, true)
    } catch (e) {
      return { ok: false, message: String(e instanceof Error ? e.message : e).slice(0, 160) }
    }
    const ok = out.includes('XB_UNINSTALL_OK') && !/E: /i.test(out)
    await detectProfile(profile, true).catch(() => undefined)
    return {
      ok,
      message: ok ? (removeData ? '已卸载软件并清理数据目录' : '已卸载软件（数据已保留）') : out.trim().split('\n').slice(-3).join('；') || '卸载未完成',
    }
  }

  function dismissTask(taskId: string) {
    tasks.value = tasks.value.filter((t) => !(t.taskId === taskId && t.state !== 'running'))
  }

  return {
    tasks,
    runningTasks,
    recentTasks,
    detectMap,
    serverInfoMap,
    detectLoading,
    serviceStatusCache,
    history,
    registerProfilesSource,
    getSudoPassword,
    setSudoPassword,
    dropExecSession,
    withExec,
    runShell,
    detectProfile,
    startInstallTask,
    resumeRemoteTasks,
    getDbCredential,
    saveManualDbCredential,
    fetchServiceStatus,
    doServiceAction,
    readConfig,
    writeConfig,
    readLogs,
    uninstallApp,
    dismissTask,
  }
})
