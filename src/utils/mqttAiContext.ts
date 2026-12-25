import { mqttAddressLabel, type MqttProfile } from '@/utils/mqttConfig'
import { base64ToBytesFast, topicMatchesFilter } from '@/utils/mqttProtocol'
import type { MqttSessionState, MqttTimelineItem } from '@/stores/mqttSessions'

/** 送入模型的最近消息条数（收/发合计），避免高频主题撑爆上下文 */
const MAX_RECENT_MESSAGES = 30
/** 单条负载解码后最多保留的字符数 */
const MAX_PAYLOAD_CHARS = 600
/** 二进制负载最多展示的字节数 */
const MAX_HEX_BYTES = 64
/** 最多附带的系统事件（连接/订阅/报错）条数 */
const MAX_SYS_EVENTS = 8
/** 上下文总长度兜底 */
const MAX_CONTEXT_CHARS = 12000

function formatTime(time: number): string {
  const d = new Date(time)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

function isLikelyBinary(text: string): boolean {
  if (!text) return false
  let bad = 0
  const sample = text.slice(0, 512)
  for (const ch of sample) {
    const code = ch.codePointAt(0) ?? 0
    // 允许常见空白与可打印字符；其余控制字符或 Unicode 替换符视为二进制
    if (ch === '\uFFFD') {
      bad++
      continue
    }
    if (code < 32 && ch !== '\t' && ch !== '\n' && ch !== '\r') bad++
  }
  return bad / sample.length > 0.08
}

function decodePayload(item: MqttTimelineItem): string {
  if (!item.b64) {
    const text = item.text ?? ''
    return text ? truncate(text) : '(空负载)'
  }
  let bytes: Uint8Array
  try {
    bytes = base64ToBytesFast(item.b64)
  } catch {
    return `(无法解码的 Base64 负载，${item.size} 字节)`
  }
  if (!bytes.length) return '(空负载)'

  const head = bytes.subarray(0, 1024)
  const text = new TextDecoder('utf-8', { fatal: false }).decode(head)
  if (isLikelyBinary(text)) {
    const hex: string[] = []
    const n = Math.min(bytes.length, MAX_HEX_BYTES)
    for (let i = 0; i < n; i++) hex.push(bytes[i]!.toString(16).padStart(2, '0').toUpperCase())
    const more = bytes.length > n ? ` …（仅前 ${n} 字节，共 ${bytes.length} 字节）` : `（${bytes.length} 字节）`
    return `HEX ${hex.join(' ')}${more}`
  }

  const trimmed = text.trim()
  if (trimmed && bytes.length <= 100 * 1024) {
    try {
      return truncate(JSON.stringify(JSON.parse(trimmed), null, 2))
    } catch {
      // 非 JSON，按文本返回
    }
  }
  return truncate(text)
}

function truncate(text: string): string {
  const oneLine = text.replace(/\s+\n/g, '\n').trim()
  if (oneLine.length <= MAX_PAYLOAD_CHARS) return oneLine
  return `${oneLine.slice(0, MAX_PAYLOAD_CHARS)}…（已截断，共 ${oneLine.length} 字符）`
}

function currentFilterPredicate(s: MqttSessionState): ((item: MqttTimelineItem) => boolean) | null {
  const key = s.filterKey
  if (key.startsWith('sub:')) {
    const filter = key.slice(4)
    return (item) => topicMatchesFilter(item.topic, filter)
  }
  if (key.startsWith('exact:')) {
    const topic = key.slice(6)
    return (item) => item.topic === topic
  }
  return null
}

function statusText(s: MqttSessionState | null | undefined): string {
  if (!s) return '未建立工作台会话（尚未打开或连接）'
  if (s.status === 'connected') {
    const duration = s.connectedAt ? `，已连接 ${Math.max(0, Math.round((Date.now() - s.connectedAt) / 1000))}s` : ''
    return `已连接${duration}`
  }
  if (s.status === 'connecting') return '连接中'
  return '未连接'
}

/**
 * 构造发给模型的 MQTT 环境上下文。
 * 只包含连接参数（不含密码）、订阅、计数、最近少量报文与系统事件；
 * 报文按当前侧栏主题过滤条件收敛，避免把全部流量送入模型。
 */
export function buildMqttAiContext(
  profile: MqttProfile | null | undefined,
  state?: MqttSessionState | null,
): string {
  if (!profile) {
    return [
      '当前位于 MQTT 模块，但尚未选择任何 MQTT 连接。',
      '可以回答通用 MQTT 协议、主题设计、报文格式与连接排查问题；需要分析真实报文时，请先在左侧选择并双击连接。',
    ].join('\n')
  }

  const lines: string[] = []
  lines.push(`已选择 MQTT 连接：${profile.name}（${mqttAddressLabel(profile)}）`)
  lines.push(
    [
      `MQTT 版本 ${profile.mqtt.version}`,
      `ClientId=${profile.mqtt.clientId}`,
      `KeepAlive=${profile.mqtt.keepAlive}s`,
      `CleanSession=${profile.mqtt.cleanSession ? 'true' : 'false'}`,
      profile.username ? `用户名=${profile.username}` : '匿名登录',
    ].join('，'),
  )
  lines.push(`连接状态：${statusText(state)}`)

  if (state) {
    if (state.subs.length) {
      lines.push(`当前订阅（${state.subs.length}）：`)
      for (const sub of state.subs.slice(0, 40)) {
        lines.push(`- ${sub.topic}（QoS ${sub.qos}）`)
      }
      if (state.subs.length > 40) lines.push(`- …其余 ${state.subs.length - 40} 条省略`)
    } else {
      lines.push('当前没有订阅主题。')
    }

    lines.push(`当前消息窗口非系统消息数：${state.nonSysTotal}`)

    const sysEvents = state.timeline.filter((it) => it.kind === 'sys' && it.text).slice(-MAX_SYS_EVENTS)
    if (sysEvents.length) {
      lines.push('最近连接/订阅事件：')
      for (const it of sysEvents) lines.push(`- [${formatTime(it.time)}] ${it.text}`)
    }

    const predicate = currentFilterPredicate(state)
    const messages = state.timeline
      .filter((it) => it.kind !== 'sys' && (!predicate || predicate(it)))
      .slice(-MAX_RECENT_MESSAGES)
    if (messages.length) {
      const filterHint = predicate ? '（按当前选中主题过滤）' : ''
      lines.push(`最近 ${messages.length} 条收发报文${filterHint}（时间 方向 主题 QoS Retain 负载）：`)
      for (const it of messages) {
        const dir = it.kind === 'sent' ? '发布→' : '接收←'
        const flags = [`QoS${it.qos}`, it.retain ? 'Retain' : ''].filter(Boolean).join(' ')
        lines.push(
          `[${formatTime(it.time)}] ${dir} ${it.topic} ${flags} ${it.size}B\n${decodePayload(it)}`,
        )
      }
    } else if (state.status === 'connected') {
      lines.push('当前过滤条件下还没有收发报文；如需分析报文，请确认订阅主题与设备正在上报。')
    }
  }

  const result = lines.join('\n')
  return result.length > MAX_CONTEXT_CHARS ? result.slice(0, MAX_CONTEXT_CHARS) + '\n…（上下文过长已截断）' : result
}

/** 格式化单条消息，供「AI 解读」等定点分析使用 */
export function formatMqttMessage(item: MqttTimelineItem): string {
  const flags = [`QoS ${item.qos}`, item.retain ? 'Retain' : ''].filter(Boolean).join('，')
  return [
    `主题：${item.topic || '（系统事件）'}`,
    `方向：${item.kind === 'sent' ? '本机发布' : item.kind === 'recv' ? '接收' : '系统'}`,
    `属性：${flags || '无'}，${item.size} 字节，时间 ${formatTime(item.time)}`,
    '负载：',
    decodePayload(item),
  ].join('\n')
}

/** 单条消息 AI 解读的提问词 */
export function buildMqttExplainPrompt(item: MqttTimelineItem): string {
  return [
    '请解读下面这条 MQTT 消息：说明主题层级含义、负载格式与关键字段、可能的单位或编码（如 IEEE754 浮点、字节序、缩放系数），并指出异常或无法确定的地方。不要编造设备私有协议。',
    '',
    formatMqttMessage(item),
  ].join('\n')
}
