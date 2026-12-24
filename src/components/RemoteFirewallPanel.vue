<script lang="ts">
import type { FirewallSnapshot } from '@/utils/remoteFirewall'

/** 按 SSH 会话缓存最近一次快照，切回防火墙标签页立即渲染、后台静默更新 */
const snapshotCache = new Map<string, FirewallSnapshot>()
</script>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import {
  NAlert,
  NButton,
  NCheckbox,
  NForm,
  NFormItem,
  NIcon,
  NInput,
  NModal,
  NPopconfirm,
  NPopover,
  NRadioButton,
  NRadioGroup,
  NSelect,
  NSpace,
  NSpin,
  NTag,
  useDialog,
  useMessage,
} from 'naive-ui'
import {
  BanOutline,
  CheckmarkCircleOutline,
  CubeOutline,
  InformationCircleOutline,
  SearchOutline,
  ShieldHalfOutline,
  TrashOutline,
} from '@vicons/ionicons5'
import { api } from '@/api'
import OpsEmpty from '@/components/ftp/OpsEmpty.vue'
import { resolveDefaultServiceIcon } from '@/utils/serviceIcons'
import {
  buildRichRuleText,
  describeRuleService,
  firewallAddRuleCommand,
  firewallAllowPortCommand,
  firewallAllowPortsCommand,
  firewallRemoveRulesCommand,
  firewallSnapshotCommand,
  firewallStartCommand,
  parseFirewallSnapshot,
  type FirewallRule,
  type ListeningPort,
} from '@/utils/remoteFirewall'

type FwView = 'rules-all' | 'rules-allow' | 'rules-deny' | 'listeners'

const props = defineProps<{ connected: boolean; sessionId: string }>()
const message = useMessage()
const dialog = useDialog()
const loading = ref(false)
const refreshing = ref(false)
const busy = ref('')
const showAdd = ref(false)
const view = ref<FwView>('rules-all')
const query = ref('')
const autoRefresh = ref(false)
const checkedKeys = ref<string[]>([])
const snapshot = ref<FirewallSnapshot>(snapshotCache.get(props.sessionId) || { installed: false, running: false, zone: '', target: '', rules: [], listeners: [] })
const form = ref({ action: 'allow' as 'allow' | 'deny', source: '', ports: '', protocol: 'tcp' as 'tcp' | 'udp', note: '' })
let seq = 0
let timer: ReturnType<typeof setInterval> | null = null

const allowCount = computed(() => snapshot.value.rules.filter((r) => r.action === 'allow').length)
const denyCount = computed(() => snapshot.value.rules.filter((r) => r.action === 'deny').length)
const isRuleView = computed(() => view.value !== 'listeners')

const filteredRules = computed(() => {
  const kw = query.value.trim().toLowerCase()
  return snapshot.value.rules.filter((rule) => {
    if (view.value === 'rules-allow' && rule.action !== 'allow') return false
    if (view.value === 'rules-deny' && rule.action !== 'deny') return false
    if (!kw) return true
    return `${rule.source} ${rule.ports} ${rule.protocol} ${rule.note}`.toLowerCase().includes(kw)
  })
})
interface ListenerGroup {
  key: string
  sample: ListeningPort
  items: ListeningPort[]
  name: string
  process: string
  desc: string
  protocol: 'tcp' | 'udp'
  deniedCount: number
  otherProtocolAllowed: boolean
  partialAllowed: boolean
  bindText: string
  bindTitle: string
}

const filteredListeners = computed<ListenerGroup[]>(() => {
  const kw = query.value.trim().toLowerCase()
  const map = new Map<string, ListeningPort[]>()
  for (const item of snapshot.value.listeners) {
    const groupKey = `${iconKey(item)}:${item.protocol}`
    const list = map.get(groupKey) || []
    list.push(item)
    map.set(groupKey, list)
  }
  const groups: ListenerGroup[] = []
  for (const [key, items] of map) {
    items.sort((a, b) => a.port - b.port)
    const sample = items[0]
    if (kw && !items.some((i) => `${i.port} ${i.protocol} ${i.name} ${i.process} ${i.desc}`.toLowerCase().includes(kw))) continue
    const binds = [...new Set(items.map((i) => (i.bind === '*' ? '0.0.0.0' : i.bind)))]
    groups.push({
      key,
      sample,
      items,
      name: sample.name,
      process: sample.process,
      desc: sample.desc,
      protocol: sample.protocol,
      deniedCount: items.filter((i) => i.denied).length,
      otherProtocolAllowed: items.some((i) => i.otherProtocolAllowed),
      partialAllowed: items.some((i) => i.partialAllowed),
      bindText: binds.length > 1 ? `${binds[0]} 等` : binds[0],
      bindTitle: binds.join(', '),
    })
  }
  return groups.sort((a, b) => a.items[0].port - b.items[0].port || a.protocol.localeCompare(b.protocol))
})
const selectedRules = computed(() => snapshot.value.rules.filter((r) => checkedKeys.value.includes(r.id)))
const allChecked = computed(() => filteredRules.value.length > 0 && filteredRules.value.every((r) => checkedKeys.value.includes(r.id)))
const allowAllCount = computed(() => filteredListeners.value.reduce((sum, g) => sum + g.items.filter((i) => !i.denied).length, 0))

watch(query, () => { checkedKeys.value = [] })
watch(() => snapshot.value.rules.map((r) => r.id).join('|'), () => {
  const ids = new Set(snapshot.value.rules.map((r) => r.id))
  checkedKeys.value = checkedKeys.value.filter((id) => ids.has(id))
})

watch(autoRefresh, (enabled) => {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  if (enabled) {
    timer = setInterval(() => {
      if (document.visibilityState === 'visible' && props.connected && props.sessionId && !busy.value && !refreshing.value) void refresh()
    }, 20000)
  }
})
onUnmounted(() => {
  if (timer) clearInterval(timer)
})

function toggleAll(checked: boolean) {
  if (checked) checkedKeys.value = filteredRules.value.map((r) => r.id)
  else checkedKeys.value = []
}
function toggleOne(id: string, checked: boolean) {
  if (checked) {
    if (!checkedKeys.value.includes(id)) checkedKeys.value = [...checkedKeys.value, id]
  } else {
    checkedKeys.value = checkedKeys.value.filter((k) => k !== id)
  }
}

const quickPorts = ['22', '80', '443', '3306', '6379', '8080', '5432', '27017']
function toggleQuickPort(port: string) {
  const list = form.value.ports.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean)
  if (list.includes(port)) form.value.ports = list.filter((p) => p !== port).join(', ')
  else form.value.ports = [...list, port].join(', ')
}

let pendingOps = 0
let refreshAfterOps = false

async function refresh() {
  if (!props.connected || !props.sessionId) return
  const current = ++seq
  const sid = props.sessionId
  const hasData = snapshotCache.has(sid) || snapshot.value.rules.length > 0 || snapshot.value.listeners.length > 0 || snapshot.value.installed
  refreshing.value = true
  if (!hasData) loading.value = true
  try {
    const raw = await api.ftpExec(sid, firewallSnapshotCommand(), 30)
    if (current !== seq || sid !== props.sessionId) return
    // 有增删操作正在执行时不覆盖本地乐观结果，等操作全部结束后统一校准，避免已删行短暂闪回
    if (pendingOps > 0) {
      refreshAfterOps = true
      return
    }
    const next = parseFirewallSnapshot(raw)
    snapshot.value = next
    snapshotCache.set(sid, next)
  } catch (e) {
    if (current !== seq || sid !== props.sessionId) return
    if (!hasData) message.error(String(e).replace(/^Error:\s*/, ''))
  } finally {
    if (current === seq) {
      loading.value = false
      refreshing.value = false
    }
  }
}

watch(() => [props.connected, props.sessionId] as const, ([connected, sid], prev) => {
  if (connected && sid) {
    const cached = snapshotCache.get(sid)
    if (cached && sid !== prev?.[1]) snapshot.value = cached
    void refresh()
  }
}, { immediate: true })

// 规则备注仅本地持久化（firewalld rich rule 本身不存备注字段），按会话+规则内容关联
const RULE_NOTES_KEY = 'xb-fw-rule-notes'
const ruleNotes = ref<Record<string, string>>(loadRuleNotes())
function loadRuleNotes(): Record<string, string> {
  try {
    const obj = JSON.parse(localStorage.getItem(RULE_NOTES_KEY) || '{}')
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {}
  } catch {
    return {}
  }
}
function ruleNote(item: FirewallRule): string {
  const custom = (ruleNotes.value[`${props.sessionId}:${item.raw}`] || '').trim()
  const serviceDesc = describeRuleService(item)
  if (serviceDesc && custom) return `${serviceDesc} · ${custom}`
  if (serviceDesc) return serviceDesc
  if (custom) return custom
  return item.kind === 'service' ? `系统服务 ${item.raw}` : (item.source === '所有 IP' ? '自定义端口（所有 IP）' : '自定义端口（限定来源）')
}

async function run(key: string, command: string, success: string, applyLocal?: () => void): Promise<boolean> {
  busy.value = key
  pendingOps += 1
  try {
    const output = (await api.ftpExec(props.sessionId, command, 60)).trim()
    if (/already enabled|ALREADY_ENABLED/i.test(output)) {
      message.warning('规则已存在，无需重复添加')
      applyLocal?.()
      void refresh()
      return true
    }
    if (/error|invalid|failed|denied|not running|permission|not permitted|超时|timed out|需要 root 或 sudo/i.test(output)) {
      throw new Error(output)
    }
    message.success(success)
    applyLocal?.()
    // 后台静默校准快照，不阻塞界面操作完成
    void refresh()
    return true
  } catch (e) {
    message.error(String(e).replace(/^Error:\s*/, ''), { duration: 9000 })
    // 部分命令失败时也拉一次真实状态，避免界面残留已删除或未生效的旧数据
    void refresh()
    return false
  } finally {
    busy.value = ''
    pendingOps -= 1
    if (pendingOps === 0 && refreshAfterOps) {
      refreshAfterOps = false
      void refresh()
    }
  }
}

async function addRule() {
  const submitted = { ...form.value }
  let command = ''
  try {
    command = firewallAddRuleCommand(submitted.action, submitted.source, submitted.ports, submitted.protocol, submitted.note)
  } catch (e) {
    message.warning(String(e).replace(/^Error:\s*/, ''))
    return
  }
  const ok = await run('add', command, '规则已新增并生效', () => {
    const portTokens = submitted.ports.split(/[,，\s]+/).filter((p) => /^\d+(?:-\d+)?$/.test(p))
    const nextNotes = { ...ruleNotes.value }
    const newRules: FirewallRule[] = []
    for (const p of portTokens) {
      const raw = buildRichRuleText(submitted.action, submitted.source, p, submitted.protocol)
      if (submitted.note.trim()) nextNotes[`${props.sessionId}:${raw}`] = submitted.note.trim()
      const family = submitted.source.trim() ? (submitted.source.includes(':') ? 'ipv6' : 'ipv4') : ''
      const src = submitted.source.trim() || '所有 IP'
      newRules.push({
        id: `rich:${raw}`,
        action: submitted.action,
        source: family && src !== '所有 IP' ? `${src} (${family})` : src,
        ports: p,
        protocol: submitted.protocol.toUpperCase(),
        note: submitted.note.trim() || 'rich rule',
        kind: 'rich',
        raw,
      })
    }
    ruleNotes.value = nextNotes
    try { localStorage.setItem(RULE_NOTES_KEY, JSON.stringify(nextNotes)) } catch { /* 忽略 */ }
    const map = new Map(snapshot.value.rules.map((r) => [r.id, r]))
    for (const r of newRules) map.set(r.id, r)
    snapshot.value.rules = [...map.values()]
  })
  if (ok) {
    showAdd.value = false
    form.value = { action: 'allow', source: '', ports: '', protocol: 'tcp', note: '' }
  }
}

function allowListener(item: ListeningPort) {
  const removeLocally = () => {
    snapshot.value.listeners = snapshot.value.listeners.filter((l) => !(l.port === item.port && l.protocol === item.protocol))
  }
  const exec = () => void run(`allow:${item.key}`, firewallAllowPortCommand(item.port, item.protocol), `端口 ${item.key} 已放行`, removeLocally)
  if (item.denied) {
    dialog.warning({
      title: '该端口存在拒绝规则',
      content: `${item.port}/${item.protocol.toUpperCase()} 已被 drop/reject 规则拦截，仅添加放行规则可能不生效，确定继续？`,
      positiveText: '仍然放行',
      negativeText: '取消',
      onPositiveClick: exec,
    })
    return
  }
  exec()
}

function allowGroup(group: ListenerGroup) {
  if (group.items.length === 1) {
    allowListener(group.items[0])
    return
  }
  const ports = group.items.map((i) => ({ port: i.port, protocol: i.protocol }))
  const exec = () => void run(`allow-group:${group.key}`, firewallAllowPortsCommand(ports), `已放行 ${ports.length} 个端口`, () => {
    const keys = new Set(group.items.map((i) => i.key))
    snapshot.value.listeners = snapshot.value.listeners.filter((l) => !keys.has(l.key))
  })
  if (group.deniedCount) {
    dialog.warning({
      title: `${group.name} 部分端口存在拒绝规则`,
      content: `该组有 ${group.deniedCount} 个端口已被 drop/reject 规则拦截，继续放行可能不生效，确定放行全部 ${ports.length} 个端口？`,
      positiveText: '仍然放行',
      negativeText: '取消',
      onPositiveClick: exec,
    })
    return
  }
  exec()
}

function allowAllListeners() {
  const items = filteredListeners.value.flatMap((g) => g.items.filter((item) => !item.denied))
  if (!items.length) return
  dialog.warning({
    title: `一次性放行 ${items.length} 个端口？`,
    content: (query.value.trim() ? '当前筛选结果：' : '') + items.map((i) => `${i.port}/${i.protocol.toUpperCase()}`).join('、') + '。云服务器安全组仍需另行放行。',
    positiveText: '确认放行',
    negativeText: '取消',
    onPositiveClick: () => void run('allow-all', firewallAllowPortsCommand(items), '端口已全部放行', () => {
      const keys = new Set(items.map((i) => i.key))
      snapshot.value.listeners = snapshot.value.listeners.filter((l) => !keys.has(l.key))
    }),
  })
}

function removeOne(rule: FirewallRule) {
  void run(`remove:${rule.id}`, firewallRemoveRulesCommand([rule]), `已删除 ${rule.ports}/${rule.protocol}`, () => {
    snapshot.value.rules = snapshot.value.rules.filter((r) => r.id !== rule.id)
  })
}

function removeSelected() {
  const rules = selectedRules.value
  if (!rules.length) return
  dialog.warning({
    title: `删除选中的 ${rules.length} 条规则？`,
    content: rules.map((r) => `${r.action === 'allow' ? '允许' : '拒绝'} ${r.ports}/${r.protocol}（${r.source}）`).join('；'),
    positiveText: '全部删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      const ok = await run('batch-remove', firewallRemoveRulesCommand(rules), `已删除 ${rules.length} 条规则`, () => {
        const ids = new Set(rules.map((r) => r.id))
        snapshot.value.rules = snapshot.value.rules.filter((r) => !ids.has(r.id))
        checkedKeys.value = []
      })
      if (ok) checkedKeys.value = []
    },
  })
}

function selectView(next: FwView) {
  view.value = next
  query.value = ''
  checkedKeys.value = []
}

const ipLoading = ref(false)
const isValidIp = (v: string) => /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-fA-F:]+)$/.test(v) && v.length <= 45

async function fillCurrentSourceIp() {
  if (!props.sessionId || ipLoading.value) return
  ipLoading.value = true
  try {
    // 1) 优先取当前 SSH 会话的来源 IP（服务器视角看到的本机 IP，内网/公网直连都准确，无需公网请求）
    const sshClient = (await api.ftpExec(props.sessionId, 'echo $SSH_CLIENT', 15)).trim()
    const peer = sshClient.split(/\s+/)[0] || ''
    if (isValidIp(peer) && peer !== '::1' && !peer.startsWith('127.')) {
      form.value.source = peer.includes(':') ? `${peer}/128` : `${peer}/32`
      message.success(`已填入当前连接来源 IP：${peer}`)
      return
    }
    // 2) 兜底（如隧道/本地转发导致 $SSH_CLIENT 为回环）：通过后端 HTTP 查询本机公网出口 IP
    for (const url of ['https://4.ipw.cn', 'https://api.ipify.org', 'https://ip.3322.net']) {
      try {
        const res = await api.httpRequest({ method: 'GET', url, timeoutMs: 6000 })
        const ip = (res.body || '').trim().split(/\s+/)[0] || ''
        if (res.status >= 200 && res.status < 300 && isValidIp(ip)) {
          form.value.source = ip.includes(':') ? `${ip}/128` : `${ip}/32`
          message.success(`已填入本机公网 IP：${ip}`)
          return
        }
      } catch {
        // 尝试下一个查询源
      }
    }
    message.warning('获取本机 IP 失败，请手动填写')
  } catch {
    message.warning('获取本机 IP 失败，请手动填写')
  } finally {
    ipLoading.value = false
  }
}

function iconKey(item: ListeningPort): string {
  if (item.service === 'generic') return (item.process || item.name || 'generic').toLowerCase()
  if (item.service === 'docker' && item.container) return `docker:${item.container.toLowerCase()}`
  return item.service
}
function serviceIcon(item: ListeningPort): string {
  return `/service-icons/${resolveDefaultServiceIcon(item.service, item.process)}.svg`
}

const targetLabel = computed(() => {
  const t = (snapshot.value.target || '').trim().toLowerCase()
  if (!t) return '-'
  if (t === 'default') return '默认'
  if (t === 'accept') return '全部放行'
  if (t === 'drop' || t.includes('reject')) return '拒绝入站'
  return snapshot.value.target
})
</script>

<template>
  <div class="fw-panel">
    <template v-if="connected && sessionId">
      <!-- 左侧分类导航：与 RemoteDockerPanel 的 dock-nav 一致 -->
      <aside class="fw-nav">
        <div class="nav-section">防火墙规则</div>
        <button type="button" class="nav-root" :class="{ on: view === 'rules-all' }" @click="selectView('rules-all')">
          <NIcon size="15"><ShieldHalfOutline /></NIcon>
          <span>全部规则</span>
          <em>{{ snapshot.rules.length }}</em>
        </button>
        <div class="nav-children">
          <button type="button" class="nav-item child" :class="{ on: view === 'rules-allow' }" @click="selectView('rules-allow')">
            <NIcon size="13" color="#16a34a"><CheckmarkCircleOutline /></NIcon>
            <span>允许规则</span>
            <em>{{ allowCount }}</em>
          </button>
          <button type="button" class="nav-item child" :class="{ on: view === 'rules-deny' }" @click="selectView('rules-deny')">
            <NIcon size="13" color="#d03050"><BanOutline /></NIcon>
            <span>拒绝规则</span>
            <em>{{ denyCount }}</em>
          </button>
        </div>

        <div class="nav-section">端口放行</div>
        <button type="button" class="nav-root" :class="{ on: view === 'listeners' }" @click="selectView('listeners')">
          <NIcon size="15" color="#2496ed"><CubeOutline /></NIcon>
          <span>监听未放行</span>
          <em :class="{ warn: snapshot.listeners.length > 0 }">{{ snapshot.listeners.length }}</em>
        </button>

        <div class="nav-foot">
          <NPopover trigger="hover" placement="top" :style="{ maxWidth: '260px' }">
            <template #trigger>
              <div class="hint-card">
                <NIcon size="14"><InformationCircleOutline /></NIcon>
                <span>云服务器需同步检查安全组</span>
              </div>
            </template>
            本面板管理系统的 firewalld；腾讯云 / 阿里云等厂商控制台的安全组需单独放行端口，否则公网仍不可达。
          </NPopover>
        </div>
      </aside>

      <!-- 右侧主区域：与 dock-main 一致 -->
      <div class="fw-main">
        <div class="fw-toolbar">
          <template v-if="isRuleView">
            <NButton size="small" type="primary" :disabled="!snapshot.running || !!busy" @click="showAdd = true">新增规则</NButton>
            <NButton size="small" :loading="refreshing" :disabled="!!busy" @click="refresh">刷新</NButton>
            <NPopconfirm v-if="checkedKeys.length" positive-text="删除" negative-text="取消" @positive-click="removeSelected">
              <template #trigger>
                <NButton size="small" type="error" secondary :loading="busy === 'batch-remove'">删除选中 ({{ selectedRules.length }})</NButton>
              </template>
              确认删除选中的 {{ selectedRules.length }} 条规则？
            </NPopconfirm>
          </template>
          <template v-else>
            <NButton size="small" type="primary" :disabled="!snapshot.running || allowAllCount === 0 || !!busy" :loading="busy === 'allow-all'" @click="allowAllListeners">一键放行</NButton>
            <NButton size="small" :loading="refreshing" :disabled="!!busy" @click="refresh">刷新</NButton>
          </template>

          <NButton v-if="snapshot.installed && !snapshot.running" size="small" type="warning" secondary :loading="busy === 'start'" @click="run('start', firewallStartCommand(), 'firewalld 已启动')">
            启动服务
          </NButton>

          <span class="meta-status">
            <span class="badge" :class="snapshot.running ? 'ok' : 'warn'">{{ snapshot.running ? '运行中' : snapshot.installed ? '未运行' : '未安装' }}</span>
            <template v-if="snapshot.running">
              <span class="meta-chip">区域 {{ snapshot.zone }}</span>
              <span class="meta-chip">入站 {{ targetLabel }}</span>
            </template>
          </span>
          <div class="spacer" />
          <NCheckbox v-model:checked="autoRefresh" size="small">自动</NCheckbox>
          <NInput v-model:value="query" size="small" clearable :placeholder="isRuleView ? '搜索来源、端口、备注' : '搜索端口、服务'" class="fw-search">
            <template #prefix><NIcon size="14"><SearchOutline /></NIcon></template>
          </NInput>
        </div>

        <NAlert v-if="!snapshot.running" type="warning" class="inline-alert" :show-icon="true">
          {{ snapshot.installed ? 'firewalld 未运行，规则仅可查看，点击上方「启动服务」后管理。' : '远程服务器未检测到 firewalld。' }}
        </NAlert>

        <NSpin :show="loading" class="fw-spin">
        <div class="table-area">
          <!-- 规则列表 -->
          <div v-if="isRuleView" class="table">
            <div class="head fw-cols">
              <span class="check-cell">
                <input type="checkbox" :checked="allChecked" @change="toggleAll(($event.target as HTMLInputElement).checked)">
              </span>
              <span>动作</span>
              <span>来源</span>
              <span>端口</span>
              <span>协议</span>
              <span>备注</span>
              <span class="col-ops">操作</span>
            </div>
            <div v-if="!filteredRules.length" class="empty-hint compact">{{ query ? '没有匹配的规则' : '暂无规则，点击左上角「新增规则」添加' }}</div>
            <div v-for="item in filteredRules" :key="item.id" class="row fw-cols" :class="{ selected: checkedKeys.includes(item.id) }">
              <span class="check-cell">
                <input type="checkbox" :checked="checkedKeys.includes(item.id)" @change="toggleOne(item.id, ($event.target as HTMLInputElement).checked)">
              </span>
              <span><span class="badge dot-badge" :class="item.action === 'allow' ? 'ok' : 'bad'">{{ item.action === 'allow' ? '允许' : '拒绝' }}</span></span>
              <span :class="{ mono: item.source !== '所有 IP' }" :title="item.source">{{ item.source }}</span>
              <span class="port-wrap"><code class="port-chip" :title="item.ports">{{ item.ports }}</code></span>
              <span class="proto-list">
                <em v-for="p in item.protocol.split('/')" :key="p" class="proto-pill" :class="p.toLowerCase()">{{ p }}</em>
              </span>
              <span class="muted" :title="ruleNote(item)">{{ ruleNote(item) }}</span>
              <span class="ops col-ops">
                <NPopconfirm positive-text="删除" negative-text="取消" @positive-click="removeOne(item)">
                  <template #trigger>
                    <button type="button" class="danger" title="删除规则" :disabled="!!busy"><NIcon size="15"><TrashOutline /></NIcon></button>
                  </template>
                  删除 {{ item.ports }}/{{ item.protocol }}？
                </NPopconfirm>
              </span>
            </div>
          </div>

          <!-- 监听未放行端口列表 -->
          <div v-else class="table">
            <div class="head l-cols">
              <span>服务</span>
              <span>端口</span>
              <span>协议</span>
              <span>监听地址</span>
              <span>说明</span>
              <span class="col-ops">操作</span>
            </div>
            <div v-if="!filteredListeners.length" class="empty-hint compact">{{ query ? '没有匹配的监听端口' : '所有对外监听的端口均已放行' }}</div>
            <div v-for="item in filteredListeners" :key="item.key" class="row l-cols">
              <span class="svc-cell">
                <span class="svc-icon">
                  <img :src="serviceIcon(item.sample)" :alt="item.name">
                </span>
                <span class="svc-name" :title="item.process">{{ item.name }}</span>
                <em v-if="item.items.length > 1" class="group-count" :title="`合并了 ${item.items.length} 个未放行端口`">{{ item.items.length }}</em>
              </span>
              <span class="port-list">
                <button
                  v-for="p in item.items"
                  :key="p.key"
                  type="button"
                  class="port-chip port-chip-btn"
                  :class="{ denied: p.denied }"
                  :title="`点击单独放行 ${p.port}/${p.protocol.toUpperCase()}`"
                  :disabled="!!busy || !snapshot.running"
                  @click="allowListener(p)"
                >{{ p.port }}</button>
              </span>
              <span><em class="proto-pill" :class="item.protocol">{{ item.protocol.toUpperCase() }}</em></span>
              <span class="mono" :title="item.bindTitle">{{ item.bindText }}</span>
              <span class="muted" :title="item.desc">
                {{ item.desc }}
                <em v-if="item.otherProtocolAllowed" class="inline-note">{{ item.protocol === 'udp' ? 'TCP' : 'UDP' }} 已放行</em>
                <em v-if="item.partialAllowed" class="inline-note">部分来源已放行</em>
                <em v-if="item.deniedCount" class="inline-note deny-note">{{ item.deniedCount }} 个有拒绝规则</em>
              </span>
              <span class="ops col-ops">
                <NButton
                  size="tiny"
                  secondary
                  type="primary"
                  :disabled="!snapshot.running || !!busy"
                  :loading="busy === `allow-group:${item.key}` || busy === `allow:${item.sample.key}`"
                  @click="allowGroup(item)"
                >
                  {{ item.items.length > 1 ? `放行 (${item.items.length})` : item.otherProtocolAllowed ? '放行' + item.protocol.toUpperCase() : '放行' }}
                </NButton>
              </span>
            </div>
          </div>
        </div>
        <div class="table-foot">
          <template v-if="isRuleView">
            <span>共 {{ snapshot.rules.length }} 条规则</span>
            <span v-if="filteredRules.length !== snapshot.rules.length">· 当前显示 {{ filteredRules.length }} 条</span>
            <span v-if="selectedRules.length" class="foot-selected">· 已选 {{ selectedRules.length }} 条</span>
          </template>
          <template v-else>
            <span>{{ snapshot.listeners.length }} 个未放行端口</span>
            <span class="foot-dim">同服务端口已合并 · 点端口单独放行，点右侧按钮整组放行</span>
          </template>
        </div>
        </NSpin>
      </div>
    </template>

    <OpsEmpty v-else kind="server" title="防火墙" description="从左侧连接一台 Linux 服务器后，管理 firewalld 规则" />

    <NModal v-model:show="showAdd" preset="card" title="新增防火墙规则" style="width: 560px">
      <NForm label-placement="left" label-width="90">
        <NFormItem label="动作"><NRadioGroup v-model:value="form.action"><NRadioButton value="allow">允许</NRadioButton><NRadioButton value="deny">拒绝</NRadioButton></NRadioGroup></NFormItem>
        <NFormItem label="来源">
          <div class="source-field">
            <NInput v-model:value="form.source" placeholder="留空为所有 IP；例如 103.45.6.7/32" />
            <NButton size="small" :loading="ipLoading" title="获取当前电脑在服务器上显示的来源 IP，一键填入" @click="fillCurrentSourceIp">本机 IP</NButton>
          </div>
        </NFormItem>
        <NFormItem label="端口" required>
          <div class="ports-field">
            <NInput v-model:value="form.ports" placeholder="手动输入或点击下方常用端口，支持 80 或 8000-9000、逗号分隔" />
            <div class="quick-ports">
              <span class="qp-label">常用：</span>
              <NTag
                v-for="p in quickPorts"
                :key="p"
                size="small"
                :type="form.ports.split(/[,，\s]+/).includes(p) ? 'primary' : 'default'"
                :bordered="false"
                class="qp-tag"
                @click="toggleQuickPort(p)"
              >{{ p }}</NTag>
            </div>
          </div>
        </NFormItem>
        <NFormItem label="协议"><NSelect v-model:value="form.protocol" :options="[{ label: 'TCP', value: 'tcp' }, { label: 'UDP', value: 'udp' }]" /></NFormItem>
        <NFormItem label="备注"><NInput v-model:value="form.note" placeholder="可选，例如 办公网来源" /></NFormItem>
      </NForm>
      <template #footer><NSpace justify="end"><NButton @click="showAdd = false">取消</NButton><NButton type="primary" :loading="busy === 'add'" @click="addRule">新增</NButton></NSpace></template>
    </NModal>
  </div>
</template>

<style scoped>
/* 与 RemoteDockerPanel / RemoteSitesPanel 同一套扁平桌面工具语言：无阴影、surface 底色、border 分隔 */
.fw-panel {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  overflow: hidden;
  background: var(--xb-surface);
}
.fw-nav {
  width: clamp(172px, 18vw, 220px);
  flex-shrink: 0;
  border-right: 1px solid var(--xb-border);
  overflow: auto;
  padding: 8px 6px;
  display: flex;
  flex-direction: column;
  overscroll-behavior: none;
}
.nav-section {
  padding: 8px 10px 5px;
  font-size: 11px;
  color: var(--xb-text-muted);
}
.nav-root,
.nav-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--xb-text);
  text-align: left;
  cursor: pointer;
  padding: 7px 8px;
  border-radius: 6px;
  font-size: 13px;
  transition: background-color .15s, color .15s;
}
.nav-item { font-size: 12px; color: var(--xb-text-secondary); }
.nav-children { margin-left: 13px; border-left: 1px solid var(--xb-border-soft); padding-left: 4px; margin-top: 1px; }
.nav-item.child { padding-left: 8px; }
.nav-root span,
.nav-item span { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nav-root:hover,
.nav-item:hover { background: var(--xb-surface-inset); color: var(--xb-text); }
.nav-root.on,
.nav-item.on { background: var(--xb-primary-soft); color: var(--xb-primary); font-weight: 600; }
.nav-root.on::before,
.nav-item.on::before {
  content: '';
  position: absolute;
  left: 2px;
  top: 7px;
  bottom: 7px;
  width: 3px;
  border-radius: 2px;
  background: var(--xb-primary);
}
.nav-root em,
.nav-item em {
  margin-left: auto;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--xb-surface-inset);
  color: var(--xb-text-muted);
  font-style: normal;
  font-size: 11px;
  text-align: center;
  line-height: 18px;
}
.nav-root em.warn { background: rgba(217, 119, 6, .12); color: #d97706; }
.nav-foot { margin-top: auto; padding: 10px 4px 4px; }
.hint-card {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 9px;
  border-radius: 6px;
  font-size: 11px;
  color: var(--xb-text-muted);
  background: var(--xb-surface-inset);
  border: 1px solid var(--xb-border-soft);
  cursor: help;
  transition: border-color .15s, color .15s;
}
.hint-card:hover { border-color: rgba(32, 128, 240, .35); color: var(--xb-text-secondary); }

.fw-main {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  container-type: inline-size;
}
.fw-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 12px;
  flex-shrink: 0;
}
.fw-search { width: min(220px, 100%); min-width: 140px; }
.meta { font-size: 12px; color: var(--xb-text-muted); }
.spacer { flex: 1; min-width: 8px; }
.inline-alert { margin: 0 12px 10px; flex-shrink: 0; }

.fw-spin { flex: 1 1 0; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
.fw-spin :deep(.n-spin-content) { flex: 1 1 0; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
.table-area { flex: 1 1 0; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
.table-foot {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 14px 10px;
  font-size: 11px;
  color: var(--xb-text-secondary);
}
.foot-dim { margin-left: auto; color: var(--xb-text-muted); }
.foot-selected { color: var(--xb-primary); font-weight: 600; margin-left: 4px; }
.meta-status { display: inline-flex; align-items: center; gap: 6px; margin-left: 4px; font-size: 12px; color: var(--xb-text-muted); }
.meta-chip { padding: 1px 7px; border-radius: 4px; background: var(--xb-surface-inset); border: 1px solid var(--xb-border-soft); font-size: 11px; color: var(--xb-text-secondary); }
.table {
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
  overflow: auto;
  margin: 0 12px 12px;
  border-radius: 8px;
  border: 1px solid var(--xb-border);
}
.head,
.row {
  display: grid;
  gap: 8px;
  align-items: center;
  padding: 8px 10px;
  font-size: 12px;
  min-width: 700px;
  box-sizing: border-box;
}
.fw-cols { grid-template-columns: 28px 62px minmax(120px, 1.2fr) minmax(96px, 1fr) 74px minmax(120px, 1.3fr) 60px; }
.l-cols { grid-template-columns: minmax(160px, 1.3fr) minmax(160px, 1.3fr) 60px minmax(90px, .8fr) minmax(140px, 1.3fr) 92px; }
.row { position: relative; transition: background-color .12s; }
.row:hover { background: var(--xb-surface-inset); box-shadow: inset 2px 0 0 var(--xb-primary); }
.row:hover .col-ops { background: var(--xb-surface-inset); }
.row.selected,
.row.selected:hover { background: var(--xb-primary-soft); box-shadow: inset 2px 0 0 var(--xb-primary); }
.row.selected .col-ops,
.row.selected:hover .col-ops { background: var(--xb-primary-soft); }
.head {
  color: var(--xb-text-secondary);
  font-weight: 600;
  position: sticky;
  top: 0;
  background: var(--xb-surface-inset);
  z-index: 2;
}
.row { border-top: 1px solid var(--xb-border-soft); }
.check-cell { display: flex; align-items: center; justify-content: center; }
.check-cell input { accent-color: var(--xb-primary); cursor: pointer; margin: 0; }
.col-ops {
  position: sticky;
  right: 0;
  background: var(--xb-surface);
  padding-left: 6px;
  text-align: right;
  z-index: 1;
}
.head .col-ops { z-index: 3; background: var(--xb-surface-inset); }

.mono { font-family: ui-monospace, Consolas, monospace; color: var(--xb-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.port-text { color: var(--xb-text); font-weight: 600; }
.muted { color: var(--xb-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.badge { display: inline-flex; justify-content: center; align-items: center; gap: 5px; border-radius: 999px; padding: 1px 8px; font-size: 11px; font-weight: 500; white-space: nowrap; }
.dot-badge { padding-left: 7px; }
.dot-badge::before { content: ''; width: 5px; height: 5px; border-radius: 50%; background: currentColor; opacity: .9; }
.badge.ok { background: rgba(22, 163, 74, .11); color: #16a34a; }
.badge.warn { background: rgba(217, 119, 6, .12); color: #d97706; }
.badge.bad { background: rgba(208, 48, 80, .11); color: #d03050; }

.port-wrap { min-width: 0; overflow: hidden; }
.port-list { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; }
.port-chip-btn { cursor: pointer; transition: color .12s, border-color .12s, background-color .12s; }
.port-chip-btn:hover:not(:disabled) { color: var(--xb-primary); border-color: var(--xb-primary); background: var(--xb-primary-soft); }
.port-chip-btn.denied { color: #d03050; }
.group-count {
  flex-shrink: 0;
  font-style: normal;
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
  padding: 0 5px;
  border-radius: 8px;
  background: var(--xb-surface-inset);
  color: var(--xb-text-muted);
}
.inline-note.deny-note { color: #d03050; margin-left: 4px; }
.port-chip {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: middle;
  font-family: ui-monospace, Consolas, monospace;
  font-size: 12px;
  font-weight: 600;
  line-height: 19px;
  padding: 0 6px;
  border-radius: 4px;
  background: var(--xb-surface-inset);
  border: 1px solid var(--xb-border-soft);
  color: var(--xb-text);
}
.proto-list { display: flex; gap: 4px; flex-wrap: wrap; }
.proto-pill {
  font-style: normal;
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
  padding: 0 6px;
  border-radius: 4px;
  background: var(--xb-surface-inset);
  color: var(--xb-text-secondary);
}
.proto-pill.tcp { background: rgba(32, 128, 240, .1); color: #2080f0; }
.proto-pill.udp { background: rgba(124, 58, 237, .1); color: #7c3aed; }

.kind-pill {
  font-style: normal;
  font-size: 10px;
  padding: 0 5px;
  border-radius: 4px;
  margin-right: 4px;
  background: var(--xb-surface-inset);
  color: var(--xb-text-secondary);
  border: 1px solid var(--xb-border-soft);
}
.inline-note { font-style: normal; font-size: 11px; color: #d97706; margin-left: 4px; }

.svc-cell { display: flex; align-items: center; gap: 8px; min-width: 0; }
.svc-icon {
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border: 1px solid var(--xb-border-soft);
  border-radius: 7px;
  background: var(--xb-surface);
  padding: 4px;
}
.svc-icon img { width: 100%; height: 100%; object-fit: contain; }
.svc-name { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.ops { display: flex; gap: 2px; justify-content: flex-end; align-items: center; min-width: 0; }
.ops button.danger {
  border: 0;
  background: transparent;
  color: #d03050;
  cursor: pointer;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.ops button.danger:hover:not(:disabled) { background: rgba(208, 48, 80, .08); }
.ops button:disabled { opacity: 0.32; cursor: not-allowed; }

.empty-hint { flex: 1; display: flex; align-items: center; justify-content: center; color: var(--xb-text-muted); }
.empty-hint.compact { min-height: 160px; padding: 24px; }

.ports-field { display: flex; flex-direction: column; gap: 8px; width: 100%; }
.source-field { display: flex; align-items: center; gap: 8px; width: 100%; }
.source-field :deep(.n-button) { flex-shrink: 0; }
.quick-ports { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.qp-label { font-size: 12px; color: var(--xb-text-muted); }
.qp-tag { cursor: pointer; font-family: Consolas, Menlo, monospace; }
</style>
