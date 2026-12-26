import type { Component } from 'vue'
import {
  BuildOutline,
  ChatbubbleEllipsesOutline,
  ColorWandOutline,
  FlashOutline,
  GridOutline,
  HelpCircleOutline,
  PlayOutline,
  PulseOutline,
  SearchOutline,
  SwapHorizontalOutline,
  TerminalOutline,
  WarningOutline,
} from '@vicons/ionicons5'
import AiBarChartIcon from '@/components/icons/AiBarChartIcon.vue'
import AiSparklesIcon from '@/components/icons/AiSparklesIcon.vue'
import AiTestTubeIcon from '@/components/icons/AiTestTubeIcon.vue'

export type AiDomain = 'sql' | 'redis' | 'ssh' | 'api' | 'mqtt' | 'comm'

export type AiSkillId =
  | 'auto'
  | 'general'
  | 'generate'
  | 'explain'
  | 'optimize'
  | 'fix'
  | 'convert'
  | 'sample'
  | 'query'
  | 'schema'
  | 'execute'
  | 'chart'
  | 'inspect'
  | 'diagnose'
  | 'command'

export type AiRunMode = 'ask' | 'agent'

export interface AiSkill {
  id: AiSkillId
  title: string
  modes: AiRunMode[]
  icon: Component
  prompt: string
  needsSql?: boolean
  agentRun?: 'readonly' | 'none'
}

export const SQL_SKILLS: AiSkill[] = [
  {
    id: 'auto',
    title: '自动',
    modes: ['ask', 'agent'],
    icon: AiSparklesIcon,
    prompt:
      '根据用户意图自动选择最合适的做法：闲聊就直接回答；要查数就给只读 SQL；要看趋势/统计就做图表分析；要看结构就解释表；要改 SQL 就优化/修复；要改数据先说明风险再给 SQL。',
    agentRun: 'readonly',
  },
  {
    id: 'general',
    title: '通用问答',
    modes: ['ask', 'agent'],
    icon: ChatbubbleEllipsesOutline,
    prompt: '直接、自然地回答用户问题。涉及数据库时参考当前 Schema，不要编造不存在的表或字段。不要无故输出 SQL。',
  },
  {
    id: 'generate',
    title: '生成 SQL',
    modes: ['ask', 'agent'],
    icon: ColorWandOutline,
    prompt:
      '根据用户请求生成 MySQL。第一个 ```sql 代码块只放最终 SQL，SQL 后最多 3 条说明。查询默认加合理 LIMIT（不超过 100）。信息不足时先问一个澄清问题。只生成，不要假装已执行。',
    agentRun: 'none',
  },
  {
    id: 'explain',
    title: '解释 SQL',
    modes: ['ask'],
    icon: HelpCircleOutline,
    needsSql: true,
    prompt:
      '逐步解释当前或用户给出的 SQL：目的、执行逻辑、风险点和性能注意事项。不要改写 SQL，除非用户明确要求。',
  },
  {
    id: 'optimize',
    title: '优化 SQL',
    modes: ['ask'],
    icon: FlashOutline,
    needsSql: true,
    prompt:
      '优化当前 SQL。先在 ```sql 代码块返回优化后的语句，再用最多 3 条说明关键改动。指出哪些条件能走索引、哪些可能全表扫描。',
  },
  {
    id: 'fix',
    title: '修复错误',
    modes: ['ask'],
    icon: BuildOutline,
    needsSql: true,
    prompt: '根据报错信息和当前 SQL 修复。先返回修正后的 ```sql，再简要说明根因。不要编造错误里没有的原因。',
  },
  {
    id: 'convert',
    title: '转换方言',
    modes: ['ask'],
    icon: SwapHorizontalOutline,
    needsSql: true,
    prompt:
      '将当前 SQL 转为用户指定的目标方言（如 PostgreSQL / SQLite / SQL Server）。若未指定目标方言，先问一句。先给转换后的 ```sql，再说明不兼容点。',
  },
  {
    id: 'sample',
    title: '生成样例',
    modes: ['ask'],
    icon: AiTestTubeIcon,
    prompt:
      '为当前表生成安全的示例 INSERT（约 5～10 条），不要使用真实隐私数据。SQL 放在 ```sql 代码块中，并说明哪些值是模拟数据。',
  },
  {
    id: 'query',
    title: '查询数据',
    modes: ['agent'],
    icon: SearchOutline,
    prompt:
      '根据用户请求生成只读查询 SQL。第一个 ```sql 代码块只放最终 SQL。查询默认加合理 LIMIT（不超过 100）。系统随后会真实执行该 SQL，你稍后会看到结果再作答。',
    agentRun: 'readonly',
  },
  {
    id: 'schema',
    title: '查看表结构',
    modes: ['agent'],
    icon: GridOutline,
    prompt:
      '帮助用户理解当前库/表结构。只使用上下文里真实存在的表和列。如需权威定义，给出 SHOW CREATE TABLE 或 information_schema 查询。',
    agentRun: 'readonly',
  },
  {
    id: 'execute',
    title: '执行并解释',
    modes: ['agent'],
    icon: PlayOutline,
    needsSql: true,
    prompt:
      '针对当前 SQL 或用户请求给出可执行语句。写操作必须先说明风险并等待用户点执行，不要假装已经执行。只读查询可以被系统代为执行，然后你根据真实结果解释。',
    agentRun: 'readonly',
  },
  {
    id: 'chart',
    title: '图表分析',
    modes: ['ask', 'agent'],
    icon: AiBarChartIcon,
    prompt:
      '做数据分析可视化。先写只读聚合 SQL（按月/分类 GROUP BY，LIMIT 合理）。系统执行后，你必须用真实结果输出指标表和 ```chart-json。时间趋势用 bar/line，占比用 pie。不要编造数字。',
    agentRun: 'readonly',
  },
]

export const SSH_SKILLS: AiSkill[] = [
  {
    id: 'auto',
    title: '自动',
    modes: ['ask', 'agent'],
    icon: AiSparklesIcon,
    prompt:
      '你在帮用户分析一台已连接的 Linux 服务器。闲聊就直接回答；要看状态就给一条安全的只读命令；要排障就给针对性检查命令。命令放在 ```bash 中。不要给 SQL。',
    agentRun: 'readonly',
  },
  {
    id: 'general',
    title: '通用问答',
    modes: ['ask', 'agent'],
    icon: ChatbubbleEllipsesOutline,
    prompt: '围绕这台服务器直接回答。不要输出 SQL，不要编造这台机器上不存在的服务或路径。',
  },
  {
    id: 'inspect',
    title: '系统巡检',
    modes: ['ask', 'agent'],
    icon: PulseOutline,
    prompt:
      '对这台主机做只读巡检。第一个 ```bash 代码块放一条可一次跑完的检查命令（可用 && 连接：uptime、内存、磁盘、负载、系统版本）。系统会真实执行。不要 reboot、rm、改配置。',
    agentRun: 'readonly',
  },
  {
    id: 'diagnose',
    title: '故障排查',
    modes: ['ask', 'agent'],
    icon: WarningOutline,
    prompt:
      '根据用户描述排查这台服务器。先给一条最关键的只读检查命令（```bash），例如 journalctl、systemctl、df、free、ss。不要破坏性操作。系统会执行命令并把结果给你。',
    agentRun: 'readonly',
  },
  {
    id: 'command',
    title: '写命令',
    modes: ['ask', 'agent'],
    icon: TerminalOutline,
    prompt:
      '为这台主机写可复制的 shell 命令。第一个 ```bash 只放最终命令。危险操作先说明风险。Agent 模式下只读命令会被执行。',
    agentRun: 'readonly',
  },
]

export const REDIS_SKILLS: AiSkill[] = [
  {
    id: 'auto',
    title: '自动',
    modes: ['ask', 'agent'],
    icon: AiSparklesIcon,
    prompt:
      '你是 Redis 助手。根据用户问题给 Redis 命令（```redis）。不要给 MySQL。KEYS 避免 *。写操作先说明风险。',
    agentRun: 'readonly',
  },
  {
    id: 'general',
    title: '通用问答',
    modes: ['ask', 'agent'],
    icon: ChatbubbleEllipsesOutline,
    prompt: '回答 Redis 相关问题。不要编造不存在的 key，不要输出 SQL。',
  },
  {
    id: 'query',
    title: '查看数据',
    modes: ['ask', 'agent'],
    icon: SearchOutline,
    prompt: '用只读 Redis 命令查看 key、ttl、内存。命令放在 ```redis。不要 FLUSHALL / DEL。',
    agentRun: 'readonly',
  },
]

export const API_SKILLS: AiSkill[] = [
  {
    id: 'auto',
    title: '自动',
    modes: ['ask', 'agent'],
    icon: AiSparklesIcon,
    prompt:
      '你是接口测试 / 抓包助手。用户说要请求某个地址时，给出完整可执行的 cURL（```curl）。问某域名或搜索词下面有哪些接口时，根据上下文里的接口清单解释每条 URL 做什么。闲聊就直接回答。Agent 模式下系统会真实发送请求并把响应给你。每次请求完成后必须询问用户是否导出 Markdown 代码。',
    agentRun: 'readonly',
  },
  {
    id: 'general',
    title: '通用问答',
    modes: ['ask', 'agent'],
    icon: ChatbubbleEllipsesOutline,
    prompt: '回答 HTTP / REST / 接口调试问题。需要示例时给 ```curl。',
  },
  {
    id: 'generate',
    title: '生成请求',
    modes: ['ask', 'agent'],
    icon: ColorWandOutline,
    prompt:
      '根据用户描述生成一条 HTTP 请求。第一个代码块用 ```curl，必须包含方法和完整 URL。需要 Body 时用 --data-raw。不要编造用户没给的密钥。',
    agentRun: 'readonly',
  },
  {
    id: 'explain',
    title: '解释请求',
    modes: ['ask'],
    icon: HelpCircleOutline,
    prompt: '解释当前请求的方法、URL、Header、Body 和可能的响应。不要编造已经拿到的响应。',
  },
  {
    id: 'fix',
    title: '修复请求',
    modes: ['ask', 'agent'],
    icon: BuildOutline,
    prompt: '根据最近一次失败或用户描述修复当前请求，输出完整 ```curl。',
    agentRun: 'readonly',
  },
]

export const MQTT_SKILLS: AiSkill[] = [
  {
    id: 'auto',
    title: '自动',
    modes: ['ask', 'agent'],
    icon: AiSparklesIcon,
    prompt:
      '你是 MQTT 调试助手。解读报文、生成发布负载、设计订阅主题或排查连接问题都直接处理；不要假装已经连接、订阅或发布，系统不会自动执行这些写操作。生成负载时把最终内容放在独立代码块中。',
    agentRun: 'none',
  },
  {
    id: 'general',
    title: '通用问答',
    modes: ['ask', 'agent'],
    icon: ChatbubbleEllipsesOutline,
    prompt: '回答 MQTT 协议、主题设计、QoS、保留消息、遗嘱等问题。不要编造当前连接中不存在的主题或报文。',
  },
  {
    id: 'explain',
    title: '解读报文',
    modes: ['ask', 'agent'],
    icon: SearchOutline,
    prompt:
      '解读上下文中的 MQTT 报文：主题层级含义、负载格式（JSON/文本/HEX）、关键字段、单位与可能的编码（如 IEEE754 浮点），并指出异常或乱码。上下文没有报文时，明确说明并请用户先订阅对应主题或粘贴负载，不要编造数据。',
    agentRun: 'none',
  },
  {
    id: 'generate',
    title: '生成报文',
    modes: ['ask', 'agent'],
    icon: ColorWandOutline,
    prompt:
      '根据用户描述生成可直接填入发布框的 MQTT 负载。JSON 用 ```json 代码块，二进制字节用 ```hex，纯文本用 ```text；代码块中只放最终负载，不要夹带 mosquitto_pub 命令或解释。信息不足（主题、字段、单位、字节序）时先问一个澄清问题。不要编造设备私有协议字段。',
    agentRun: 'none',
  },
  {
    id: 'inspect',
    title: '主题分析',
    modes: ['ask', 'agent'],
    icon: GridOutline,
    prompt:
      '根据真实订阅列表和消息主题，分析主题层级结构，给出合理的 # / + 过滤器、QoS 选择和通配符注意事项。# 只能单独占最后一层，+ 只占单层。需要用户添加的过滤器每个一行放在 ```mqtt-sub 代码块中，不要输出 SQL 或 mosquitto_sub 命令。',
    agentRun: 'none',
  },
  {
    id: 'diagnose',
    title: '排查连接',
    modes: ['ask', 'agent'],
    icon: PulseOutline,
    prompt:
      '根据最近的连接日志和报错排查 MQTT 连接、认证、订阅或收发问题。按可能性列出原因和验证步骤，覆盖地址端口、mqtt/mqtts/ws/wss 协议与 WebSocket 路径（常见 /mqtt）、TLS 证书、用户名密码、ClientId 冲突、ACL 权限、QoS 与保留消息。不要建议关闭证书校验等不安全操作作为首选。',
    agentRun: 'none',
  },
]

export const COMM_SKILLS: AiSkill[] = [
  {
    id: 'auto',
    title: '自动',
    modes: ['ask', 'agent'],
    icon: AiSparklesIcon,
    prompt:
      '你是串口与网口（TCP/UDP）通信调试助手。解读报文、组装 Modbus RTU/TCP 或自定义 HEX 帧、分析字节序与校验、排查串口参数或网络连接问题都直接处理；不要假装已经真实连接或发送数据，所有帧都必须由用户确认后手动发送。待发送指令放在独立的 ```hex 或 ```text 代码块中。',
    agentRun: 'none',
  },
  {
    id: 'general',
    title: '通用问答',
    modes: ['ask', 'agent'],
    icon: ChatbubbleEllipsesOutline,
    prompt: '回答串口参数（波特率、数据位、校验位、停止位、DTR/RTS）、RS232/RS485 电气特性、TCP/UDP 差异、粘包分包、Modbus RTU/TCP 协议与 CRC16 原理等问题。',
  },
  {
    id: 'explain',
    title: '解读报文',
    modes: ['ask', 'agent'],
    icon: SearchOutline,
    prompt:
      '逐字节解读上下文中的串口或网口报文：帧头、地址/站号、功能码、数据区、长度与 CRC/MBAP 校验，区分大端/小端与浮点/整数编码（如 CDAB、BADC 与缩放倍率）。无法确认的私有协议字段要明确标注推测，不要编造确定含义。',
    agentRun: 'none',
  },
  {
    id: 'generate',
    title: '生成指令',
    modes: ['ask', 'agent'],
    icon: ColorWandOutline,
    prompt:
      '根据用户描述生成可直接填入发送框的指令：二进制帧或 Modbus 帧放在 ```hex 代码块（空格分隔的两位大写 HEX），纯文本/AT 指令放在 ```text 代码块；代码块中只放最终负载，不要夹带解释或命令行前缀。给 Modbus 指令时说明站号、功能码、起始地址、数量与 CRC/MBAP 计算过程。',
    agentRun: 'none',
  },
  {
    id: 'diagnose',
    title: '排查异常',
    modes: ['ask', 'agent'],
    icon: PulseOutline,
    prompt:
      '排查串口或网口通信异常：串口检查 COM 口占用、波特率/校验/数据位不匹配、USB 转串口驱动、RS485 A/B 接反与终端电阻；网络检查远端 IP/端口、本机监听绑定、防火墙、TCP 粘包/分包、心跳与断线重连、UDP 组播/广播地址。给出按优先级排序的验证步骤。',
    agentRun: 'none',
  },
]

export const AI_SKILLS = SQL_SKILLS

export function skillsForDomain(domain: AiDomain = 'sql'): AiSkill[] {
  if (domain === 'ssh') return SSH_SKILLS
  if (domain === 'redis') return REDIS_SKILLS
  if (domain === 'api') return API_SKILLS
  if (domain === 'mqtt') return MQTT_SKILLS
  if (domain === 'comm') return COMM_SKILLS
  return SQL_SKILLS
}

export function getAiSkill(id: string, domain: AiDomain = 'sql'): AiSkill {
  const list = skillsForDomain(domain)
  return list.find((s) => s.id === id) ?? list[0]!
}

export function skillsForMode(mode: AiRunMode, domain: AiDomain = 'sql'): AiSkill[] {
  return skillsForDomain(domain)
    .filter((s) => s.modes.includes(mode))
    .map((s) => (s.id === 'generate' && mode === 'agent' ? { ...s, title: '生成但不执行' } : s))
}

export const AI_MODEL_PRESETS: Record<string, string[]> = {
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  openai: ['gpt-4o-mini', 'gpt-4o'],
  qwen: ['qwen-plus', 'qwen-turbo', 'qwen-max'],
  custom: [],
}
