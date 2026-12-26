import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import type { DropdownOption } from 'naive-ui'
import type { AiChipItem, AiDomain, AiQuickPrompt } from '@/components/SqlAiChat.vue'
import type { AiQueryTable } from '@/utils/aiConversations'
import type { AiRunMode } from '@/utils/aiSkills'

export interface AiPageBinding {
  prepareContext?: (question: string) => Promise<string>
  context: string
  connected: boolean
  requireSession?: boolean
  connectionName?: string
  connectionId?: string
  database?: string
  tables?: string[]
  selectedTable?: string
  currentSql?: string
  lastError?: string
  domain?: AiDomain
  hostAddress?: string
  defaultMode?: AiRunMode
  chips?: AiChipItem[]
  connectionOptions?: DropdownOption[]
  databaseOptions?: DropdownOption[]
  placeholder?: string
  quickPrompts?: AiQuickPrompt[]
  executeReadonly?: (sql: string) => Promise<string | { text: string; table?: AiQueryTable }>
  exportMarkdown?: () => string
  onApplySql?: (sql: string) => void
  onRunSql?: (sql: string) => void
  onApplyPublish?: (text: string, format: 'json' | 'text' | 'hex') => void
  canApplyPublish?: boolean
  onApplySubscribe?: (topics: string[]) => void
  canApplySubscribe?: boolean
  onPickConnection?: (key: string) => void
  onPickDatabase?: (key: string) => void
}

const DEFAULT_PAGE_BINDINGS: Record<string, () => AiPageBinding> = {
  database: () => ({
    domain: 'sql', connected: false, requireSession: true,
    context: '数据库工作台尚未就绪', placeholder: '请先选择数据库连接',
  }),
  home: () => ({
    domain: 'sql',
    connected: false,
    requireSession: false,
    context: '当前位于 Xboard 首页。用户可能咨询数据库 SQL、Linux 服务器运维、API 调试或工具使用问题。',
    placeholder: '问任何开发或运维问题，我来帮你分析…',
    quickPrompts: [
      { id: 'home-sql', label: '优化慢 SQL', text: '帮我分析一条 MySQL 慢查询的常见优化思路和索引设计建议' },
      { id: 'home-linux', label: 'Linux 排查', text: '给出排查 Linux 服务器 CPU 和内存占用过高的常用命令' },
      { id: 'home-api', label: '接口调试', text: '如何快速定位 HTTP 502 / 504 网关超时问题？' },
    ],
  }),
  mqtt: () => ({
    domain: 'mqtt',
    connected: false,
    requireSession: false,
    context:
      '当前位于 MQTT 页面，但尚未选择或打开连接。可以回答 MQTT 协议、主题设计、报文格式与连接排查问题；需要分析真实报文时，请先双击左侧连接。',
    placeholder: '咨询 MQTT 报文、主题、QoS 或连接问题…',
    quickPrompts: [
      { id: 'mqtt-topic', label: '设计订阅主题', text: '设备按楼层和房间上报温度，请帮我设计合理的 MQTT 主题层级和订阅过滤器；把推荐的过滤器每行一个放在 ```mqtt-sub 代码块中，方便我一键添加。' },
      { id: 'mqtt-payload', label: '生成 JSON 报文', text: '帮我生成一条设备上线上报的 JSON 报文示例，包含设备编号、时间戳和状态字段。' },
      { id: 'mqtt-fix', label: '排查连接失败', text: 'MQTT 客户端连接失败，可能有哪些原因？请按网络、协议、认证和权限列出排查步骤。' },
    ],
  }),
  tunnel: () => ({
    domain: 'ssh',
    connected: false,
    requireSession: false,
    context: '当前位于 Xboard 内网穿透页面（Cloudflare Tunnel / 本地端口映射）。请重点解答内网穿透、本地服务暴露、Nginx 反代和端口连通性问题。',
    placeholder: '咨询内网穿透、端口映射或域名转发问题…',
    quickPrompts: [
      { id: 'tun-check', label: '排查穿透不通', text: '内网穿透隧道已启动但公网访问 502，如何一步步排查原因？' },
      { id: 'tun-local', label: '映射本地服务', text: '如何把本地 3000 / 8080 端口安全地通过内网穿透暴露给微信/Webhook 回调？' },
      { id: 'tun-ws', label: 'WebSocket 支持', text: '内网穿透转发 WebSocket 服务需要注意哪些配置？' },
    ],
  }),
  notes: () => ({
    domain: 'sql',
    connected: false,
    requireSession: false,
    context: '当前位于 Xboard 云笔记页面（支持 Markdown 文档、脑图、流程图、表格与白板）。请协助撰写技术文档、润色总结或生成 Mermaid 图表。',
    placeholder: '让我帮你写文档大纲、总结内容或生成 Mermaid 图表…',
    quickPrompts: [
      { id: 'note-outline', label: '生成技术方案', text: '帮我写一份后端微服务接口重构技术方案的 Markdown 大纲' },
      { id: 'note-mermaid', label: '画流程图', text: '用 Mermaid flowchart 画一个用户下单支付与回调通知的流程图' },
      { id: 'note-summary', label: '周报模板', text: '帮我生成一份清晰简洁的研发工作周报 Markdown 模板' },
    ],
  }),
  tools: () => ({
    domain: 'sql',
    connected: false,
    requireSession: false,
    context: '当前位于 Xboard 效率工具箱页面（正则、编解码、JSON、Cron、图片/PDF/文件处理等）。请直接给出精准答案、表达式或转换示例。',
    placeholder: '问我正则、Cron 表达式、JSON 转换或命令用法…',
    quickPrompts: [
      { id: 'tool-regex', label: '写正则表达式', text: '写一个匹配中国大陆手机号和常见邮箱地址的正则表达式并解释' },
      { id: 'tool-cron', label: '生成 Cron', text: '给出「每天凌晨 2:30 执行」和「每 15 分钟执行一次」的标准 Cron 表达式' },
      { id: 'tool-jq', label: 'JSON 处理', text: '如何把嵌套 JSON 数组按某个字段分组统计？给出 JS/Python 简短示例' },
    ],
  }),
  software: () => ({
    domain: 'sql',
    connected: false,
    requireSession: false,
    context: '当前位于 Xboard 软件服务页。协助用户配置服务、分析日志和排查启动问题。',
    placeholder: '描述服务名称、运行环境和报错信息…',
    quickPrompts: [
      { id: 'service-start', label: '排查服务启动失败', text: '服务启动失败，应该先检查哪些配置和日志？' },
      { id: 'service-port', label: '检查端口占用', text: '怎样确认服务监听的端口是否被占用？' },
      { id: 'service-log', label: '分析服务日志', text: '请分析以下脱敏日志，给出可能的原因和验证步骤：' },
    ],
  }),
  comm: () => ({
    domain: 'comm',
    connected: false,
    requireSession: false,
    context: '当前位于 Xboard 通信调试工作台（串口、TCP 客户端、TCP 服务端、UDP，Modbus RTU / TCP 与原始数据流）。',
    placeholder: '解读串口/网口报文、组 Modbus 指令、排查收发异常…',
    quickPrompts: [
      { id: 'comm-decode', label: '解读报文', text: '请帮我解读通信报文的帧结构、字段含义与校验方式' },
      { id: 'comm-modbus', label: '组 Modbus 帧', text: '请帮我组装一条 Modbus 读取寄存器的指令并计算 CRC' },
      { id: 'comm-serial-diag', label: '串口无数据排查', text: '串口打开成功但收不到数据，请按可能性列出排查步骤' },
    ],
  }),
  settings: () => ({
    domain: 'sql',
    connected: false,
    requireSession: false,
    context: '当前位于 Xboard 设置页面（主题、布局、AI 模型与 API Key、账号与云同步）。请协助解答配置项、模型选择与快捷键使用。',
    placeholder: '咨询 Xboard 配置、AI 模型选择或快捷键…',
    quickPrompts: [
      { id: 'set-model', label: '模型怎么选', text: '日常写 SQL、排查 Linux 日志和调试接口，分别推荐哪种 AI 模型与思考深度？' },
      { id: 'set-connect', label: '排查 AI 连接失败', text: '测试 AI 连接失败，请按服务地址、模型名称、认证和网络逐项说明排查方法。' },
      { id: 'set-key', label: '快捷键汇总', text: '整理一份数据库查询与编辑常用快捷键（执行、格式化、保存、刷新）' },
    ],
  }),
}

export interface AiDrawerPromptRequest {
  nonce: number
  page: string
  text: string
  autoSend: boolean
}

export const useAiDrawerStore = defineStore('aiDrawer', () => {
  const open = ref(false)
  const width = ref(420)
  const expanded = ref(false)
  const providers = shallowRef<Record<string, () => AiPageBinding>>({})
  /** 页面内操作（如单条消息 AI 解读）请求抽屉发起的提问，由对应抽屉实例消费一次 */
  const pendingPrompt = ref<AiDrawerPromptRequest | null>(null)

  function toggle() {
    open.value = !open.value
  }

  function requestPrompt(page: string, text: string, autoSend = true) {
    if (!text.trim()) return
    pendingPrompt.value = { nonce: Date.now() + Math.random(), page, text, autoSend }
    open.value = true
  }

  function clearPrompt(nonce: number) {
    if (pendingPrompt.value?.nonce === nonce) pendingPrompt.value = null
  }

  function show() {
    open.value = true
  }

  function close() {
    open.value = false
  }

  function toggleExpand() {
    expanded.value = !expanded.value
    width.value = expanded.value ? Math.min(720, Math.round(window.innerWidth * 0.5)) : 420
  }

  function setWidth(next: number) {
    width.value = Math.max(320, Math.min(820, Math.round(next)))
  }

  function register(pageKey: string, getter: () => AiPageBinding) {
    providers.value = { ...providers.value, [pageKey]: getter }
  }

  function unregister(pageKey: string) {
    const copy = { ...providers.value }
    delete copy[pageKey]
    providers.value = copy
  }

  function resolveBinding(pageKey: string): AiPageBinding {
    const custom = providers.value[pageKey]
    if (custom) return custom()
    const fallback = DEFAULT_PAGE_BINDINGS[pageKey] || DEFAULT_PAGE_BINDINGS.home
    return fallback()
  }

  return {
    open,
    width,
    expanded,
    pendingPrompt,
    toggle,
    show,
    close,
    requestPrompt,
    clearPrompt,
    toggleExpand,
    setWidth,
    register,
    unregister,
    resolveBinding,
  }
})
