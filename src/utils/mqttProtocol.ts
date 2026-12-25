export type MqttQos = 0 | 1 | 2
export type MqttPayloadFormat = 'text' | 'json' | 'hex' | 'base64'
export type MqttDisplayMode = 'auto' | 'json' | 'text' | 'hex' | 'base64'

/** MQTT 主题过滤器匹配（支持 + 单层通配、# 多层通配，遵守 $ 系统主题规则） */
export function topicMatchesFilter(topic: string, filter: string): boolean {
  if (!topic || !filter) return false
  if (topic.startsWith('$') && !filter.startsWith('$')) return false
  const t = topic.split('/')
  const f = filter.split('/')
  for (let i = 0; i < f.length; i++) {
    const level = f[i]
    if (level === '#') return true
    if (i >= t.length) return false
    if (level !== '+' && level !== t[i]) return false
  }
  return t.length === f.length
}

/** 校验订阅主题过滤器，返回空字符串表示合法 */
export function validateTopicFilter(raw: string): string {
  const topic = raw.trim()
  if (!topic) return '请输入要订阅的主题'
  if (topic.includes('\0')) return '主题不能包含空字符'
  const levels = topic.split('/')
  if (levels.some((lv, i) => lv.includes('#') && (lv !== '#' || i !== levels.length - 1))) {
    return '# 通配符只能单独占一层并放在末尾，例如 home/#'
  }
  if (levels.some((lv) => lv.includes('+') && lv !== '+')) {
    return '+ 通配符只能单独占一层，例如 home/+/temp'
  }
  return ''
}

/**
 * 从 AI 输出的文本中解析订阅过滤器列表：
 * 支持换行/逗号/分号分隔，去除 Markdown 列表符号与反引号；
 * 仅保留合法且不含空白的单行过滤器，自动去重。
 */
export function parseTopicFilters(raw: string): string[] {
  if (!raw) return []
  const parts = raw
    .split(/[\n,;，；]+/)
    .map((line) =>
      line
        .replace(/^\s*(?:[-*]|\d+[.)])?\s*/, '')
        .replace(/`/g, '')
        .trim(),
    )
    .filter((topic) => topic && !/\s/.test(topic) && validateTopicFilter(topic) === '')
  return [...new Set(parts)]
}

/** 校验发布主题（发布不允许携带通配符） */
export function validatePublishTopic(raw: string): string {
  const topic = raw.trim()
  if (!topic) return '请填写发布 Topic'
  if (topic.includes('\0') || /[+#]/.test(topic)) {
    return '发布 Topic 不能包含空字符或 +、# 通配符'
  }
  return ''
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, '')
  if (!clean || clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
    throw new Error('Hex 内容格式不正确（需为偶数位 0-9 / a-f）')
  }
  const bytes = new Uint8Array(clean.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  }
  return bytes
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0')
  }
  return out
}

export function textToHex(text: string): string {
  return bytesToHex(new TextEncoder().encode(text))
}

export function hexToText(hex: string): string {
  if (!hex) return ''
  return new TextDecoder('utf-8', { fatal: false }).decode(hexToBytes(hex))
}

export function hexToPrettyHex(hex: string): string {
  if (!hex) return ''
  const bytes = hexToBytes(hex)
  const lines: string[] = []
  for (let i = 0; i < bytes.length; i += 24) {
    const row: string[] = []
    for (let j = i; j < Math.min(i + 24, bytes.length); j++) {
      row.push(bytes[j]!.toString(16).padStart(2, '0').toUpperCase())
    }
    lines.push(row.join(' '))
  }
  return lines.join('\n')
}

export function hexToBase64(hex: string): string {
  if (!hex) return ''
  const bytes = hexToBytes(hex)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!)
  return btoa(binary)
}

export function base64ToHex(input: string): string {
  const clean = input.replace(/\s+/g, '')
  if (!clean || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 !== 0) {
    throw new Error('Base64 内容格式不正确')
  }
  const binary = atob(clean)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytesToHex(bytes)
}

export function encodePublishPayload(
  text: string,
  format: MqttPayloadFormat,
): { ok: true; hex: string } | { ok: false; error: string } {
  try {
    if (format === 'hex') {
      if (!text.trim()) return { ok: false, error: 'Hex 内容不能为空' }
      return { ok: true, hex: bytesToHex(hexToBytes(text)) }
    }
    if (format === 'base64') {
      return { ok: true, hex: base64ToHex(text) }
    }
    if (format === 'json') {
      if (!text.trim()) return { ok: false, error: 'JSON 内容不能为空' }
      JSON.parse(text)
    }
    return { ok: true, hex: textToHex(text) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

const HEX_TABLE = '0123456789ABCDEF'

export function base64ToBytesFast(input: string): Uint8Array {
  if (!input) return new Uint8Array(0)
  const binary = atob(input)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function base64ByteLength(b64: string): number {
  if (!b64) return 0
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0
  return Math.floor((b64.length * 3) / 4) - pad
}

function prettyHexFromBytes(bytes: Uint8Array): string {
  if (!bytes.length) return ''
  const lines: string[] = []
  for (let i = 0; i < bytes.length; i += 24) {
    let row = ''
    const end = Math.min(i + 24, bytes.length)
    for (let j = i; j < end; j++) {
      const v = bytes[j]!
      row += (j > i ? ' ' : '') + HEX_TABLE[v >> 4]! + HEX_TABLE[v & 15]!
    }
    lines.push(row)
  }
  return lines.join('\n')
}

/** 只解码前 maxBytes 字节（直接截 Base64 字符到 4 的倍数边界），大报文预览零全量解码 */
export function base64PrefixPrettyHex(b64: string, maxBytes: number): string {
  if (!b64) return ''
  const b64Len = Math.ceil(maxBytes / 3) * 4
  const part = b64.length > b64Len ? b64.slice(0, b64Len) : b64
  const bytes = base64ToBytesFast(part)
  return prettyHexFromBytes(bytes.subarray(0, maxBytes))
}

export function base64PrefixBytes(b64: string, maxBytes: number): Uint8Array {
  if (!b64) return new Uint8Array(0)
  const b64Len = Math.ceil(maxBytes / 3) * 4
  const part = b64.length > b64Len ? b64.slice(0, b64Len) : b64
  return base64ToBytesFast(part).subarray(0, maxBytes)
}

export function renderPayloadB64(
  b64: string,
  mode: MqttDisplayMode,
  byteSize: number,
): { text: string; label: string; isJson: boolean } {
  if (mode === 'base64') return { text: b64, label: 'Base64', isJson: false }
  const bytes = base64ToBytesFast(b64)
  if (mode === 'hex') return { text: prettyHexFromBytes(bytes), label: 'Hex', isJson: false }
  const rawText = bytes.length ? new TextDecoder('utf-8', { fatal: false }).decode(bytes) : ''
  if (mode === 'text') return { text: rawText, label: '文本', isJson: false }
  if (byteSize <= 100 * 1024 && rawText.trim()) {
    try {
      const parsed = JSON.parse(rawText)
      return { text: JSON.stringify(parsed, null, 2), label: 'JSON', isJson: true }
    } catch {
      // not JSON
    }
  }
  if (mode === 'json') return { text: rawText, label: 'JSON(未格式化)', isJson: false }
  return { text: rawText || '(空负载)', label: '文本', isJson: false }
}

export function renderPayload(
  hex: string,
  mode: MqttDisplayMode,
): { text: string; label: string; isJson: boolean } {
  if (mode === 'hex') return { text: hexToPrettyHex(hex), label: 'Hex', isJson: false }
  if (mode === 'base64') return { text: hexToBase64(hex), label: 'Base64', isJson: false }
  const rawText = hexToText(hex)
  if (mode === 'text') return { text: rawText, label: '文本', isJson: false }
  // 超过 100KB（hex 字符串 200,000 字符）的负载跳过 JSON.parse 格式化，避免主线程卡顿
  if (hex.length <= 200_000 && rawText.trim()) {
    try {
      const parsed = JSON.parse(rawText)
      return { text: JSON.stringify(parsed, null, 2), label: 'JSON', isJson: true }
    } catch {
      // not JSON
    }
  }
  if (mode === 'json') return { text: rawText, label: 'JSON(未格式化)', isJson: false }
  return { text: rawText || '(空负载)', label: '文本', isJson: false }
}

export function formatClockTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number, len = 2) => String(n).padStart(len, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KB`
}

/** 为一个订阅过滤器生成一条演示用具体主题（本地预览模拟消息用） */
export function sampleTopicForFilter(filter: string, seed = 0): string {
  const suffixes = ['room01', 'sensor-a', 'device-01', 'east-01', 'temp-02']
  return filter
    .split('/')
    .map((lv, i) => {
      if (lv === '#') {
        return i === filter.split('/').length - 1 ? '' : suffixes[(seed + i) % suffixes.length]!
      }
      if (lv === '+') return suffixes[(seed + i) % suffixes.length]!
      return lv
    })
    .filter((lv, i, arr) => !(lv === '' && i === arr.length - 1 && filter.endsWith('/#')))
    .join('/')
    .replace(/\/$/, '') || 'demo/test'
}
