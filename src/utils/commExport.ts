import { normalizeCommProfile, validateCommProfile, type CommEncoding, type CommProfile, type CommProtocol } from '@/utils/commConfig'
import { analyzeCommFrame, bytesToHex, parseHex } from '@/utils/commProtocol'

/** 与 store 解耦的轻量帧结构，避免循环依赖 */
export interface CommExportableFrame {
  id: string
  seq: number
  dir: 'rx' | 'tx' | 'sys'
  bytesHex: string
  byteLength: number
  time: number
  summary: string
  level: 'ok' | 'err' | 'normal' | 'sys'
  peerLabel?: string
  peerKey?: string
  crcOk?: boolean
  txnId?: number
}

export interface CommCaptureMeta {
  name: string
  profileName?: string
  createdAt: number
}

export interface ParsedCapture {
  name: string
  frames: CommExportableFrame[]
}

export interface CommConfigBackup {
  profiles: CommProfile[]
  commands: { id: string; name: string; format: 'hex' | 'text'; text: string; desc: string }[]
  invalidCount: number
}

export function timeFileStamp(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

export function clockTimeMs(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`
}

function csvCell(v: string | number | undefined | null): string {
  const s = v == null ? '' : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function buildFramesCsv(items: readonly CommExportableFrame[]): string {
  const header = ['序号', '时间戳(ms)', '时间', '方向', '长度(B)', 'HEX报文', '协议解析', '校验', '对端'].join(',')
  const rows = items.map((it) => [
    csvCell(it.seq),
    csvCell(it.time),
    csvCell(clockTimeMs(it.time)),
    csvCell(it.dir === 'rx' ? 'RX' : it.dir === 'tx' ? 'TX' : '事件'),
    csvCell(it.byteLength),
    csvCell(it.bytesHex),
    csvCell(it.summary),
    csvCell(it.crcOk === undefined ? '' : it.crcOk ? 'CRC✓' : 'CRC错误'),
    csvCell(it.peerLabel || ''),
  ].join(','))
  // 带 BOM 便于 Excel 直接识别 UTF-8 中文表头
  return '\uFEFF' + [header, ...rows].join('\r\n')
}

export function buildFramesJsonl(items: readonly CommExportableFrame[]): string {
  return items
    .map((it) => JSON.stringify({
      seq: it.seq,
      time: it.time,
      isoTime: new Date(it.time).toISOString(),
      dir: it.dir,
      byteLength: it.byteLength,
      bytesHex: it.bytesHex,
      summary: it.summary,
      level: it.level,
      ...(it.crcOk !== undefined ? { crcOk: it.crcOk } : {}),
      ...(it.txnId !== undefined ? { txnId: it.txnId } : {}),
      ...(it.peerLabel ? { peerLabel: it.peerLabel } : {}),
    }))
    .join('\n')
}

export function buildFramesHexText(items: readonly CommExportableFrame[]): string {
  const lines: string[] = []
  for (const it of items) {
    if (it.dir === 'sys') continue
    const tag = it.dir === 'tx' ? 'TX' : 'RX'
    const compact = it.bytesHex.replace(/\s+/g, '').toUpperCase()
    const spaced = it.bytesHex.trim().toUpperCase()
    lines.push(`[${clockTimeMs(it.time)}] ${tag} ${spaced}${it.summary ? `  # ${it.summary}` : ''}  (${compact.length / 2}B)`)
  }
  return lines.join('\n')
}

export function buildCommCaptureJsonl(frames: readonly CommExportableFrame[], meta: CommCaptureMeta): string {
  const header = JSON.stringify({
    type: 'xboard-comm-capture',
    version: 1,
    name: meta.name,
    profileName: meta.profileName || '',
    createdAt: meta.createdAt,
  })
  const body = frames.map((it) => JSON.stringify({
    seq: it.seq,
    time: it.time,
    dir: it.dir,
    bytesHex: it.bytesHex,
    byteLength: it.byteLength,
    summary: it.summary,
    level: it.level,
    ...(it.crcOk !== undefined ? { crcOk: it.crcOk } : {}),
    ...(it.txnId !== undefined ? { txnId: it.txnId } : {}),
    ...(it.peerLabel ? { peerLabel: it.peerLabel } : {}),
    ...(it.peerKey ? { peerKey: it.peerKey } : {}),
  }))
  return [header, ...body].join('\n') + '\n'
}

/** 解析 .jsonl / .json 录制文件（兼容本工具录制导出、普通导出 JSONL、JSON 数组、单帧对象） */
export function parseCommCaptureText(
  text: string,
  opts?: { protocol?: CommProtocol; encoding?: CommEncoding; fallbackName?: string },
): ParsedCapture {
  const raw = text.replace(/^\uFEFF/, '').trim()
  if (!raw) throw new Error('文件内容为空')

  let name = opts?.fallbackName || '导入的回放'
  const out: CommExportableFrame[] = []
  let seq = 0

  const pushObj = (obj: unknown) => {
    if (!obj || typeof obj !== 'object') return
    const o = obj as Record<string, unknown>
    if (o.type === 'xboard-comm-capture') {
      if (typeof o.name === 'string' && o.name.trim()) name = o.name
      return
    }
    if (Array.isArray(o.frames)) {
      o.frames.forEach(pushObj)
      return
    }
    const dir = o.dir === 'rx' || o.dir === 'tx' || o.dir === 'sys' ? o.dir : null
    if (!dir) return
    let bytesHex = ''
    let byteLength = 0
    if (dir === 'sys') {
      bytesHex = ''
      byteLength = 0
    } else if (typeof o.bytesHex === 'string' && o.bytesHex.trim()) {
      const p = parseHex(o.bytesHex)
      if (p.error) return
      byteLength = p.bytes.length
      bytesHex = bytesToHex(p.bytes)
    } else if (typeof o.hex === 'string' && o.hex.trim()) {
      const p = parseHex(o.hex)
      if (p.error) return
      byteLength = p.bytes.length
      bytesHex = bytesToHex(p.bytes)
    } else {
      return
    }
    const time = typeof o.time === 'number' && Number.isFinite(o.time) ? o.time : Date.now() + seq * 50
    const protocol = opts?.protocol || 'raw'
    const enc = opts?.encoding || 'UTF-8'
    let summary = typeof o.summary === 'string' ? o.summary : ''
    let level: CommExportableFrame['level'] =
      o.level === 'ok' || o.level === 'err' || o.level === 'normal' || o.level === 'sys' ? o.level : dir === 'sys' ? 'sys' : 'normal'
    let crcOk = typeof o.crcOk === 'boolean' ? o.crcOk : undefined
    let txnId = typeof o.txnId === 'number' ? o.txnId : undefined
    if (!summary) {
      if (dir === 'sys') {
        summary = '系统事件'
      } else {
        const b = parseHex(bytesHex).bytes
        const a = analyzeCommFrame(b, dir, protocol, enc)
        summary = a.summary
        level = a.level
        crcOk = a.modbus?.crcOk
        txnId = a.modbus?.txnId
      }
    }
    seq += 1
    out.push({
      id: `imp-${seq}`,
      seq: typeof o.seq === 'number' ? o.seq : seq,
      dir,
      bytesHex,
      byteLength,
      time,
      summary: summary || `${dir === 'rx' ? 'RX' : 'TX'} · ${byteLength} B`,
      level,
      ...(crcOk !== undefined ? { crcOk } : {}),
      ...(txnId !== undefined ? { txnId } : {}),
      ...(typeof o.peerLabel === 'string' ? { peerLabel: o.peerLabel } : {}),
      ...(typeof o.peerKey === 'string' ? { peerKey: o.peerKey } : {}),
    })
  }

  if (raw.startsWith('[') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) parsed.forEach(pushObj)
      else pushObj(parsed)
    } catch {
      // 可能是带多行 JSONL 但首行以 { 开头的文件：退到逐行解析
      raw.split(/\r?\n/).forEach((line) => {
        const t = line.trim()
        if (!t) return
        try { pushObj(JSON.parse(t)) } catch { /* 跳过非 JSON 行 */ }
      })
    }
  } else {
    raw.split(/\r?\n/).forEach((line) => {
      const t = line.trim()
      if (!t) return
      try {
        pushObj(JSON.parse(t))
      } catch {
        // 兼容「[HH:mm:ss.SSS] TX aa bb」纯文本行
        const m = t.match(/^(?:\[([^\]]+)\]\s*)?(RX|TX)\s+([0-9a-fA-F\s]+)$/)
        if (m) {
          const p = parseHex(m[3])
          if (!p.error && p.bytes.length) {
            pushObj({ time: Date.now() + seq * 50, dir: m[2] === 'RX' ? 'rx' : 'tx', bytesHex: p.bytes.map((b) => b.toString(16).padStart(2, '0')).join(' '), summary: '' })
          }
        }
      }
    })
  }

  if (!out.length) throw new Error('未解析到有效报文帧（请使用导出的 JSONL/JSON 或录制文件）')
  return { name, frames: out }
}

export function buildCommConfigBackup(
  profiles: readonly CommProfile[],
  commands: readonly { id: string; name: string; format: 'hex' | 'text'; text: string; desc: string }[],
): string {
  return JSON.stringify(
    {
      app: 'xboard',
      type: 'comm-config-backup',
      version: 1,
      exportedAt: Date.now(),
      profiles,
      commands,
    },
    null,
    2,
  )
}

export function parseCommConfigBackup(text: string, makeId: () => string): CommConfigBackup {
  const raw = text.replace(/^\uFEFF/, '').trim()
  if (!raw) throw new Error('文件内容为空')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('不是有效的 JSON 文件')
  }

  let rawProfiles: unknown[] = []
  let rawCommands: unknown[] = []
  const isKind = (k: unknown) => k === 'serial' || k === 'tcp-client' || k === 'tcp-server' || k === 'udp'

  if (Array.isArray(parsed)) {
    rawProfiles = parsed
  } else if (parsed && typeof parsed === 'object') {
    const o = parsed as Record<string, unknown>
    if (Array.isArray(o.profiles)) rawProfiles = o.profiles
    else if (isKind(o.kind)) rawProfiles = [o]
    else throw new Error('JSON 中没有找到 profiles 连接列表')
    if (Array.isArray(o.commands)) rawCommands = o.commands
  } else {
    throw new Error('不支持的配置格式')
  }

  const profiles: CommProfile[] = []
  let invalidCount = 0
  const seenIds = new Set<string>()
  for (const item of rawProfiles) {
    if (!item || typeof item !== 'object' || !isKind((item as Record<string, unknown>).kind)) {
      invalidCount++
      continue
    }
    const src = item as Partial<CommProfile>
    const wantedId = typeof src.id === 'string' && src.id.trim() ? src.id.trim() : makeId()
    const uniqueId = seenIds.has(wantedId) ? makeId() : wantedId
    const norm = normalizeCommProfile({ ...src, id: uniqueId })
    if (validateCommProfile(norm)) {
      invalidCount++
      continue
    }
    seenIds.add(uniqueId)
    profiles.push(norm)
  }

  const commands: CommConfigBackup['commands'] = []
  const seenCmd = new Set<string>()
  for (const item of rawCommands) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    if (typeof o.name !== 'string' || !o.name.trim() || typeof o.text !== 'string' || !o.text.trim()) continue
    const format = o.format === 'text' ? 'text' : 'hex'
    if (format === 'hex' && parseHex(o.text).error) continue
    let id = typeof o.id === 'string' && o.id.trim() ? o.id.trim() : makeId()
    while (seenCmd.has(id)) id = makeId()
    seenCmd.add(id)
    commands.push({ id, name: o.name.trim(), format, text: o.text.trim(), desc: typeof o.desc === 'string' ? o.desc : '' })
  }

  if (!profiles.length) {
    throw new Error(invalidCount ? `${invalidCount} 条连接配置均未通过校验（如缺少端口或主机地址）` : '未找到有效的连接配置')
  }
  return { profiles, commands, invalidCount }
}

export function downloadTextFile(fileName: string, content: string, mime = 'text/plain;charset=utf-8'): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') return false
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  window.setTimeout(() => {
    URL.revokeObjectURL(url)
    a.remove()
  }, 1000)
  return true
}
