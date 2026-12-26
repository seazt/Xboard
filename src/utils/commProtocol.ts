import type { CommKind, CommLineEnding, CommProfile, CommProtocol } from './commConfig'

export interface HexParseResult {
  bytes: number[]
  error?: string
}

/** 支持空格/逗号/换行分隔、连续粘贴或 0x 前缀的 HEX 输入 */
export function parseHex(input: string): HexParseResult {
  const cleaned = (input || '').replace(/0x/gi, '').replace(/[\s,，;；]+/g, '').trim()
  if (!cleaned) return { bytes: [] }
  if (!/^[0-9a-fA-F]+$/.test(cleaned)) {
    return { bytes: [], error: 'HEX 包含非法字符（仅允许 0–9、A–F）' }
  }
  if (cleaned.length % 2 !== 0) {
    return { bytes: [], error: `HEX 位数为奇数（当前 ${cleaned.length} 位），请补全字节` }
  }
  const bytes: number[] = []
  for (let i = 0; i < cleaned.length; i += 2) {
    bytes.push(parseInt(cleaned.slice(i, i + 2), 16))
  }
  return { bytes }
}

export function formatHexInput(input: string): string {
  const { bytes, error } = parseHex(input)
  if (error || !bytes.length) return input
  return bytesToHex(bytes)
}

export function bytesToHex(bytes: readonly number[]): string {
  return Array.from(bytes, (b) => (b & 0xff).toString(16).toUpperCase().padStart(2, '0')).join(' ')
}

export function byteToHex(b: number): string {
  return (b & 0xff).toString(16).toUpperCase().padStart(2, '0')
}

export function bytesToAsciiView(bytes: readonly number[]): string {
  return Array.from(bytes, (b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.')).join(' ')
}

export function decodeTextBytes(bytes: readonly number[], encoding = 'UTF-8'): string {
  try {
    const label = encoding === 'GBK' ? 'gbk' : encoding === 'ASCII' ? 'ascii' : 'utf-8'
    return new TextDecoder(label).decode(new Uint8Array(bytes))
  } catch {
    return new TextDecoder('utf-8').decode(new Uint8Array(bytes))
  }
}

export function encodeTextInput(text: string, encoding = 'UTF-8', lineEnding: CommLineEnding = 'none'): number[] {
  // GBK 在非后端编码库下用 UTF-8 兜底，ASCII 截断到 0-127
  const base = encoding === 'ASCII'
    ? Array.from(text, (ch) => ch.charCodeAt(0) & 0x7f)
    : Array.from(new TextEncoder().encode(text))
  const suffix: number[] =
    lineEnding === 'crlf' ? [0x0d, 0x0a] : lineEnding === 'cr' ? [0x0d] : lineEnding === 'lf' ? [0x0a] : []
  return [...base, ...suffix]
}

/** Modbus CRC16（多项式 0xA001，初值 0xFFFF） */
export function crc16Modbus(bytes: readonly number[]): number {
  let crc = 0xffff
  for (const raw of bytes) {
    crc ^= raw & 0xff
    for (let i = 0; i < 8; i++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1
    }
  }
  return crc & 0xffff
}

export function appendModbusCrc(bytes: readonly number[]): number[] {
  const crc = crc16Modbus(bytes)
  return [...bytes, crc & 0xff, (crc >>> 8) & 0xff]
}

export function checkModbusCrc(bytes: readonly number[]) {
  if (bytes.length < 4) return { ok: false, expectedLe: [0, 0], calc: 0, received: 0 }
  const body = bytes.slice(0, bytes.length - 2)
  const calc = crc16Modbus(body)
  const received = bytes[bytes.length - 2] | (bytes[bytes.length - 1] << 8)
  return {
    ok: calc === received,
    expectedLe: [calc & 0xff, (calc >>> 8) & 0xff],
    calc,
    received,
  }
}

/** 将 PDU（不含站号）包装成带 Unit ID 和 MBAP 的 Modbus TCP 帧 */
export function buildModbusTcpFrame(pdu: readonly number[], unitId: number, txnId: number): number[] {
  const unit = clampByte(unitId)
  const tid = txnId & 0xffff
  const lengthField = pdu.length + 1
  return [
    (tid >>> 8) & 0xff,
    tid & 0xff,
    0x00,
    0x00,
    (lengthField >>> 8) & 0xff,
    lengthField & 0xff,
    unit,
    ...Array.from(pdu, (b) => b & 0xff),
  ]
}

export function parseModbusTcpFrame(bytes: readonly number[]) {
  if (bytes.length < 8) return null
  const txnId = (bytes[0] << 8) | bytes[1]
  const protoId = (bytes[2] << 8) | bytes[3]
  const lenField = (bytes[4] << 8) | bytes[5]
  const unitId = bytes[6]
  if (protoId !== 0 || lenField < 2 || bytes.length - 6 !== lenField) return null
  return { txnId, protoId, lenField, unitId, pdu: bytes.slice(7) }
}

function clampByte(n: number) {
  return Math.max(0, Math.min(255, Math.round(Number(n) || 0)))
}

export const MODBUS_FC_LABEL: Record<number, string> = {
  0x01: '读线圈',
  0x02: '读离散输入',
  0x03: '读保持寄存器',
  0x04: '读输入寄存器',
  0x05: '写单个线圈',
  0x06: '写单个寄存器',
  0x0f: '写多个线圈',
  0x10: '写多个寄存器',
}

export const MODBUS_EXCEPTION_TEXT: Record<number, string> = {
  1: '非法功能码',
  2: '非法数据地址',
  3: '非法数据值',
  4: '服务器设备故障',
  5: '确认',
  6: '服务器设备忙',
  8: '存储器奇偶校验错误',
  10: '网关路径不可用',
  11: '网关目标设备无响应',
}

export type FloatEndian = 'ABCD' | 'BADC' | 'CDAB' | 'DCBA'

export function float32InOrder(bytes: readonly number[], order: FloatEndian): number {
  if (bytes.length < 4) return NaN
  const b = Array.from(bytes.slice(0, 4), (v) => v & 0xff)
  let ordered: number[]
  if (order === 'ABCD') ordered = b
  else if (order === 'BADC') ordered = [b[1], b[0], b[3], b[2]]
  else if (order === 'CDAB') ordered = [b[2], b[3], b[0], b[1]]
  else ordered = [b[3], b[2], b[1], b[0]]
  const buf = new DataView(new Uint8Array(ordered).buffer)
  return buf.getFloat32(0, false)
}

export function intInOrder(bytes: readonly number[], type: 'uint16' | 'int16' | 'uint32' | 'int32', littleEndian: boolean): number {
  if (bytes.length < 2) return NaN
  const slice = bytes.slice(0, type.includes('32') ? 4 : 2)
  const view = new DataView(new Uint8Array(slice).buffer)
  const is32 = type.includes('32')
  if (is32) return type === 'uint32' ? view.getUint32(0, littleEndian) : view.getInt32(0, littleEndian)
  return type === 'uint16' ? view.getUint16(0, littleEndian) : view.getInt16(0, littleEndian)
}

export function formatFloat(v: number, digits = 4): string {
  if (!Number.isFinite(v)) return String(v)
  if (Math.abs(v) >= 1e6 || (v !== 0 && Math.abs(v) < 1e-4)) return v.toExponential(2)
  const s = v.toFixed(digits)
  return s.replace(/\.?0+$/, '') || '0'
}

export interface ModbusFrameDetail {
  transport: 'rtu' | 'tcp'
  txnId?: number
  unitId: number
  func: number
  fcLabel: string
  regStart?: number
  regCount?: number
  regValue?: number
  byteCount?: number
  data: number[]
  crcOk?: boolean
  crcCalcHex?: string
  crcRecvHex?: string
  exceptionCode?: number
  exceptionText?: string
  segments?: { label: string; color: string; bytes: string }[]
}

export interface FrameAnalysis {
  summary: string
  level: 'ok' | 'err' | 'normal'
  modbus?: ModbusFrameDetail
}

export function analyzeCommFrame(
  bytes: readonly number[],
  dir: 'rx' | 'tx',
  protocol: CommProtocol,
  encoding = 'UTF-8',
): FrameAnalysis {
  if (!bytes.length) return { summary: '空帧', level: 'normal' }
  if (protocol === 'modbus-tcp') {
    const parsed = parseModbusTcpFrame(bytes)
    if (!parsed) {
      return { summary: `非标准 MBAP 帧（${bytes.length} B，检查长度字段或粘包）`, level: 'err' }
    }
    const pdu = parsed.pdu
    const fc = pdu[0]
    const base: ModbusFrameDetail = {
      transport: 'tcp',
      txnId: parsed.txnId,
      unitId: parsed.unitId,
      func: fc,
      fcLabel: MODBUS_FC_LABEL[fc & 0x7f] || `功能码 0x${byteToHex(fc)}`,
      data: [],
      segments: [
        { label: '事务ID', color: '#6366f1', bytes: bytesToHex(bytes.slice(0, 2)) },
        { label: '协议ID/长度', color: '#8b5cf6', bytes: bytesToHex(bytes.slice(2, 6)) },
        { label: '单元ID', color: '#2563eb', bytes: byteToHex(parsed.unitId) },
        { label: '功能码', color: '#18a058', bytes: byteToHex(fc) },
      ],
    }
    if (fc & 0x80) {
      const code = pdu[1] ?? 0
      const excText = MODBUS_EXCEPTION_TEXT[code] || '未知异常'
      base.exceptionCode = code
      base.exceptionText = excText
      return {
        summary: `异常响应 0x${byteToHex(fc)}：码 ${byteToHex(code)} ${excText}`,
        level: 'err',
        modbus: base,
      }
    }
    return describeModbusPdu(base, pdu, dir)
  }

  if (protocol === 'modbus-rtu') {
    if (bytes.length < 4) return { summary: `RTU 帧过短（${bytes.length} B）`, level: 'err' }
    const crc = checkModbusCrc(bytes)
    const body = bytes.slice(0, bytes.length - 2)
    const fc = body[1]
    const dataArea = fc & 0x80 ? [] : fc === 3 || fc === 4 ? body.slice(3, body.length) : body.slice(2)
    const base: ModbusFrameDetail = {
      transport: 'rtu',
      unitId: body[0],
      func: fc,
      fcLabel: MODBUS_FC_LABEL[fc & 0x7f] || `功能码 0x${byteToHex(fc)}`,
      data: fc === 3 || fc === 4 ? dataArea : [],
      crcOk: crc.ok,
      crcCalcHex: bytesToHex(crc.expectedLe),
      crcRecvHex: bytesToHex(bytes.slice(bytes.length - 2)),
      segments: [
        { label: '地址', color: '#2563eb', bytes: byteToHex(body[0]) },
        { label: '功能码', color: '#18a058', bytes: byteToHex(fc) },
        ...(fc === 3 || fc === 4 ? [{ label: '字节数', color: '#d98a00', bytes: byteToHex(body[2] ?? 0) }] : []),
        ...(dataArea.length ? [{ label: '数据区', color: '#7c3aed', bytes: bytesToHex(dataArea) }] : []),
        { label: crc.ok ? 'CRC' : 'CRC 错', color: crc.ok ? '#111111' : '#d03050', bytes: bytesToHex(bytes.slice(-2)) },
      ],
    }
    if (!crc.ok) {
      return {
        summary: `CRC 错误：应 ${bytesToHex(crc.expectedLe)}，收到 ${bytesToHex(bytes.slice(-2))}`,
        level: 'err',
        modbus: base,
      }
    }
    if (fc & 0x80) {
      const code = body[2] ?? 0
      base.exceptionCode = code
      base.exceptionText = MODBUS_EXCEPTION_TEXT[code] || '未知异常'
      return {
        summary: `CRC ✓ 异常响应 0x${byteToHex(fc)}：码 ${byteToHex(code)} ${base.exceptionText}`,
        level: 'err',
        modbus: base,
      }
    }
    const sub = describeModbusPdu(base, body.slice(1), dir)
    sub.summary = `CRC ✓ ${sub.summary}`
    return sub
  }

  const text = decodeTextBytes(bytes, encoding).replace(/[\r\n]+/g, ' ').trim()
  const printable = Array.from(bytes).filter((b) => b >= 32 && b <= 126).length
  if (text && printable / bytes.length >= 0.8) {
    return { summary: `文本：${text.length > 26 ? text.slice(0, 26) + '…' : text}`, level: 'normal' }
  }
  return { summary: `原始字节 · ${bytes.length} B`, level: 'normal' }
}

function describeModbusPdu(base: ModbusFrameDetail, pdu: readonly number[], dir: 'rx' | 'tx'): FrameAnalysis {
  const fc = pdu[0]
  const fcName = base.fcLabel
  if (fc === 3 || fc === 4) {
    if (dir === 'tx') {
      const addr = pdu.length >= 3 ? (pdu[1] << 8) | pdu[2] : 0
      const qty = pdu.length >= 5 ? (pdu[3] << 8) | pdu[4] : 0
      base.regStart = addr
      base.regCount = qty
      return { summary: `${base.transport === 'tcp' ? '' : ''}读${fc === 3 ? '保持' : '输入'}寄存器 0x${addr.toString(16).toUpperCase().padStart(4, '0')}×${qty} · Unit ${base.unitId}`, level: 'normal', modbus: base }
    }
    const bc = pdu[1] ?? 0
    const data = pdu.slice(2, 2 + bc)
    base.byteCount = bc
    base.data = data
    const regs: number[] = []
    for (let i = 0; i + 1 < data.length; i += 2) regs.push((data[i] << 8) | data[i + 1])
    if (regs.length) {
      const preview = regs.slice(0, 6).join(', ')
      return {
        summary: `${fcName}应答 · ${regs.length} 个寄存器：[${preview}${regs.length > 6 ? ', …' : ''}]`,
        level: 'ok',
        modbus: base,
      }
    }
    return { summary: `${fcName}响应 · ${data.length} 字节数据`, level: 'ok', modbus: base }
  }
  if (fc === 6 || fc === 16) {
    const addr = pdu.length >= 3 ? (pdu[1] << 8) | pdu[2] : 0
    const val = pdu.length >= 5 ? (pdu[3] << 8) | pdu[4] : 0
    base.regStart = addr
    base.regValue = val
    return {
      summary: `${dir === 'tx' ? '写寄存器' : '写寄存器应答'} 0x${addr.toString(16).toUpperCase().padStart(4, '0')} = ${val}`,
      level: dir === 'tx' ? 'normal' : 'ok',
      modbus: base,
    }
  }
  return { summary: `${fcName}（0x${byteToHex(fc)}）`, level: 'normal', modbus: base }
}

export interface BuiltSendFrame {
  bytes: number[]
  error?: string
  summary?: string
}

export interface BuildSendOptions {
  input: string
  format: 'hex' | 'text'
  sendMode: 'auto' | 'raw' | 'crc16' | 'mbap'
  profile: Pick<CommProfile, 'kind' | 'protocol' | 'unitId' | 'encoding' | 'lineEnding'>
  txnId: number
  unitId?: number
}

/** 按协议封装方式把发送框内容构造成最终要发出的字节序列 */
export function buildOutgoingFrame(opts: BuildSendOptions): BuiltSendFrame {
  const { profile } = opts
  const mode = opts.sendMode === 'auto'
    ? profile.protocol === 'modbus-tcp'
      ? 'mbap'
      : profile.protocol === 'modbus-rtu'
        ? 'crc16'
        : 'raw'
    : opts.sendMode

  if (mode === 'raw' || opts.format === 'text') {
    if (mode !== 'raw') {
      return { bytes: [], error: '协议封装模式下请使用 HEX 输入 PDU' }
    }
    const bytes = opts.format === 'text'
      ? encodeTextInput(opts.input, profile.encoding, profile.lineEnding)
      : parseHex(opts.input).bytes
    if (opts.format === 'hex') {
      const p = parseHex(opts.input)
      if (p.error) return { bytes: [], error: p.error }
    }
    if (!bytes.length) return { bytes: [], error: '发送内容为空' }
    return { bytes, summary: analyzeCommFrame(bytes, 'tx', mode === 'raw' ? 'raw' : profile.protocol, profile.encoding).summary }
  }

  const parsed = parseHex(opts.input)
  if (parsed.error) return { bytes: [], error: parsed.error }
  const body = parsed.bytes
  if (!body.length) return { bytes: [], error: '发送内容为空' }

  if (mode === 'crc16') {
    // 已带正确 CRC 的完整 RTU 帧不重复追加
    if (body.length >= 4 && checkModbusCrc(body).ok) {
      return {
        bytes: body,
        summary: `已含有效 CRC16，原样发送 · ${analyzeCommFrame(body, 'tx', 'modbus-rtu', profile.encoding).summary}`,
      }
    }
    // 串口/RTU 输入为「站号+功能码+数据」（至少 2 字节），补 CRC16
    const unitFrame = body.length === 1 ? [profile.unitId, ...body] : body
    if (unitFrame.length < 2) return { bytes: [], error: 'CRC16 封装至少需要 站号 + 功能码 两个字节' }
    const bytes = appendModbusCrc(unitFrame)
    return { bytes, summary: analyzeCommFrame(bytes, 'tx', 'modbus-rtu', profile.encoding).summary }
  }

  // mbap：标准输入为纯 PDU（功能码+参数），Unit ID 由站号输入框给；
  // 同时容错常见误贴：完整 RTU 帧（站号+PDU±CRC）自动去站号/CRC，完整 MBAP 帧原样透传不重复包头。
  const fallbackUnit = opts.unitId ?? profile.unitId
  const existingTcp = parseModbusTcpFrame(body)
  if (existingTcp) {
    return {
      bytes: body,
      summary: `完整 MBAP 帧原样发送 · ${analyzeCommFrame(body, 'tx', 'modbus-tcp', profile.encoding).summary}`,
    }
  }

  let pdu = body
  let effectiveUnit = fallbackUnit
  let note = ''
  const crcOk = body.length >= 8 && checkModbusCrc(body).ok && isKnownModbusRequestFc(body[1])
  if (crcOk) {
    // 带正确 CRC 的完整 RTU 请求帧：去站号与 CRC，站号沿用帧内地址
    pdu = body.slice(1, body.length - 2)
    effectiveUnit = body[0]
    note = `已识别完整 RTU 帧（去 CRC、站号 ${byteToHex(effectiveUnit)}）`
  } else if (
    opts.sendMode === 'auto' &&
    body.length >= 6 &&
    isKnownModbusRequestFc(body[1]) &&
    (body.length === 6 || body[0] === fallbackUnit)
  ) {
    // 6 字节「站号+标准 4 参数请求 PDU」（如 01 03 00 00 00 04），或首字节等于当前站号
    pdu = body.slice(1)
    if (body[0] !== fallbackUnit && opts.unitId === undefined) effectiveUnit = body[0]
    note = `已按 RTU 请求识别（去站号 ${byteToHex(body[0])}）`
  }

  if (!pdu.length) return { bytes: [], error: 'PDU 不能为空（至少包含功能码）' }
  const bytes = buildModbusTcpFrame(pdu, effectiveUnit, opts.txnId)
  const parsedSummary = analyzeCommFrame(bytes, 'tx', 'modbus-tcp', profile.encoding).summary
  return { bytes, summary: note ? `${note} · ${parsedSummary}` : parsedSummary }
}

function isKnownModbusRequestFc(b: number): boolean {
  return b in MODBUS_FC_LABEL || [0x07, 0x0b, 0x0c, 0x11, 0x14, 0x15, 0x16, 0x17, 0x18, 0x2b].includes(b)
}

export function kindUsesRtuOverTcp(profile: Pick<CommProfile, 'kind' | 'protocol'>): boolean {
  return profile.kind !== 'serial' && profile.protocol === 'modbus-rtu'
}

export function defaultTargetLabelForKind(kind: CommKind): string {
  if (kind === 'serial') return '串口设备'
  if (kind === 'tcp-client') return '远端设备'
  if (kind === 'udp') return '目标对端'
  return '全部客户端'
}
