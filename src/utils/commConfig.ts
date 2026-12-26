export type CommKind = 'serial' | 'tcp-client' | 'tcp-server' | 'udp'

/** 协议封装：raw 原始透传；modbus-rtu 带站号+CRC16（串口或 RTU over TCP）；modbus-tcp MBAP 封装（无 CRC） */
export type CommProtocol = 'raw' | 'modbus-rtu' | 'modbus-tcp'

export type CommParity = 'none' | 'odd' | 'even'
export type CommFlowControl = 'none' | 'rtscts' | 'xonxoff'
export type CommEncoding = 'UTF-8' | 'GBK' | 'ASCII'
export type CommLineEnding = 'none' | 'cr' | 'lf' | 'crlf'
export type CommDefaultView = 'hex-ascii' | 'hex' | 'text'

export interface CommProfile {
  id: string
  name: string
  group: string
  kind: CommKind
  protocol: CommProtocol
  // 串口参数
  comPort: string
  baud: number
  dataBits: number
  stopBits: number
  parity: CommParity
  flowControl: CommFlowControl
  dtr: boolean
  rts: boolean
  // 网口参数
  remoteHost: string
  remotePort: number
  localHost: string
  localPort: number
  autoReconnect: boolean
  reconnectMs: number
  timeoutMs: number
  maxClients: number
  // 收发默认
  encoding: CommEncoding
  lineEnding: CommLineEnding
  defaultView: CommDefaultView
  unitId: number
  note: string
}

export const COMM_KIND_LABEL: Record<CommKind, string> = {
  serial: '串口',
  'tcp-client': 'TCP 客户端',
  'tcp-server': 'TCP 服务端',
  udp: 'UDP',
}

export const COMM_KIND_BADGE: Record<CommKind, string> = {
  serial: '串口',
  'tcp-client': 'TCP-C',
  'tcp-server': 'TCP-S',
  udp: 'UDP',
}

export const BAUD_OPTIONS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600]

export const SERIAL_PRESETS: { label: string; baud: number; dataBits: number; stopBits: number; parity: CommParity }[] = [
  { label: '9600 8N1', baud: 9600, dataBits: 8, stopBits: 1, parity: 'none' },
  { label: '19200 8N1', baud: 19200, dataBits: 8, stopBits: 1, parity: 'none' },
  { label: '38400 8N1', baud: 38400, dataBits: 8, stopBits: 1, parity: 'none' },
  { label: '115200 8N1', baud: 115200, dataBits: 8, stopBits: 1, parity: 'none' },
  { label: '4800 7E1', baud: 4800, dataBits: 7, stopBits: 1, parity: 'even' },
  { label: 'Modbus 常用 9600 8E1', baud: 9600, dataBits: 8, stopBits: 1, parity: 'even' },
]

export function defaultProtocolForKind(kind: CommKind): CommProtocol {
  if (kind === 'serial') return 'modbus-rtu'
  if (kind === 'tcp-client') return 'modbus-tcp'
  return 'raw'
}

export function createCommDraft(kind: CommKind = 'tcp-client'): CommProfile {
  return normalizeCommProfile({
    id: crypto.randomUUID(),
    kind,
    name: COMM_KIND_LABEL[kind],
    group: '',
    protocol: defaultProtocolForKind(kind),
    comPort: 'COM5',
    baud: 115200,
    dataBits: 8,
    stopBits: 1,
    parity: 'none',
    flowControl: 'none',
    dtr: true,
    rts: false,
    remoteHost: kind === 'tcp-server' ? '0.0.0.0' : '192.168.1.20',
    remotePort: kind === 'tcp-client' ? 502 : kind === 'tcp-server' ? 8800 : 5005,
    localHost: '0.0.0.0',
    localPort: kind === 'udp' ? 9000 : 8800,
    autoReconnect: true,
    reconnectMs: 3000,
    timeoutMs: 5000,
    maxClients: 32,
    encoding: 'UTF-8',
    lineEnding: 'crlf',
    defaultView: 'hex',
    unitId: 1,
    note: '',
  })
}

export function normalizeCommProfile(src: Partial<CommProfile> & { id: string }): CommProfile {
  const kind: CommKind =
    src.kind === 'serial' || src.kind === 'tcp-client' || src.kind === 'tcp-server' || src.kind === 'udp'
      ? src.kind
      : 'tcp-client'
  const fallbackProtocol = defaultProtocolForKind(kind)
  const protocol: CommProtocol =
    src.protocol === 'raw' || src.protocol === 'modbus-rtu' || src.protocol === 'modbus-tcp'
      ? src.protocol
      : fallbackProtocol
  const parity: CommParity = src.parity === 'odd' || src.parity === 'even' ? src.parity : 'none'
  const flowControl: CommFlowControl =
    src.flowControl === 'rtscts' || src.flowControl === 'xonxoff' ? src.flowControl : 'none'
  const encoding: CommEncoding = src.encoding === 'GBK' || src.encoding === 'ASCII' ? src.encoding : 'UTF-8'
  const lineEnding: CommLineEnding =
    src.lineEnding === 'none' || src.lineEnding === 'cr' || src.lineEnding === 'lf' ? src.lineEnding : 'crlf'
  const defaultView: CommDefaultView =
    src.defaultView === 'hex' || src.defaultView === 'text' || src.defaultView === 'hex-ascii' ? src.defaultView : 'hex'

  return {
    id: src.id,
    name: (src.name || '').trim() || COMM_KIND_LABEL[kind],
    group: (src.group || '').trim(),
    kind,
    protocol,
    comPort: (src.comPort || 'COM1').trim().toUpperCase(),
    baud: Number(src.baud) > 0 ? Number(src.baud) : 115200,
    dataBits: src.dataBits === 5 || src.dataBits === 6 || src.dataBits === 7 ? src.dataBits : 8,
    stopBits: src.stopBits === 2 ? 2 : 1,
    parity,
    flowControl,
    dtr: src.dtr !== false,
    rts: src.rts === true,
    remoteHost: (src.remoteHost || '').trim(),
    remotePort: Math.round(Number(src.remotePort)) || defaultPortForKind(kind),
    localHost: (src.localHost || '0.0.0.0').trim() || '0.0.0.0',
    localPort: Math.round(Number(src.localPort)) || 9000,
    autoReconnect: src.autoReconnect !== false,
    reconnectMs: Number(src.reconnectMs) > 0 ? Number(src.reconnectMs) : 3000,
    timeoutMs: Number(src.timeoutMs) > 0 ? Number(src.timeoutMs) : 5000,
    maxClients: Number(src.maxClients) > 1 ? Number(src.maxClients) : 32,
    encoding,
    lineEnding,
    defaultView,
    unitId: clampInt(src.unitId, 0, 247, 1),
    note: src.note || '',
  }
}

function clampInt(v: unknown, min: number, max: number, fallback: number) {
  const n = Math.round(Number(v))
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback
}

function defaultPortForKind(kind: CommKind) {
  if (kind === 'tcp-server') return 8800
  if (kind === 'udp') return 5005
  return 502
}

export function serialParityChar(parity: CommParity) {
  return parity === 'odd' ? 'O' : parity === 'even' ? 'E' : 'N'
}

export function commAddressLabel(p: CommProfile): string {
  if (p.kind === 'serial') {
    return `${p.comPort} · ${p.baud} · ${p.dataBits}${serialParityChar(p.parity)}${p.stopBits}`
  }
  if (p.kind === 'tcp-client') return `${p.remoteHost || '?'}:${p.remotePort}`
  if (p.kind === 'tcp-server') return `监听 ${p.localHost}:${p.localPort}`
  return `本地 :${p.localPort} ⇄ ${p.remoteHost || '?'}:${p.remotePort}`
}

export function commProtocolLabel(p: Pick<CommProfile, 'kind' | 'protocol'>): string {
  if (p.protocol === 'modbus-tcp') return 'Modbus TCP'
  if (p.protocol === 'modbus-rtu') {
    return p.kind === 'serial' ? 'Modbus RTU' : 'Modbus RTU over TCP'
  }
  return '原始透传'
}

export function validateCommProfile(p: CommProfile): string | null {
  if (!p.name.trim()) return '请填写连接名称'
  if (p.kind === 'serial') {
    if (!p.comPort.trim()) return '请选择串口号'
  } else if (p.kind === 'tcp-client') {
    if (!p.remoteHost.trim()) return '请填写目标设备 IP 或域名'
    if (p.remotePort < 1 || p.remotePort > 65535) return '目标端口必须在 1–65535 之间'
  } else if (p.kind === 'tcp-server') {
    if (p.localPort < 1 || p.localPort > 65535) return '监听端口必须在 1–65535 之间'
  } else {
    if (p.localPort < 1 || p.localPort > 65535) return '本地端口必须在 1–65535 之间'
    if (p.remotePort < 1 || p.remotePort > 65535) return '目标端口必须在 1–65535 之间'
  }
  return null
}

const PROFILES_STORAGE_KEY = 'xb-comm-profiles-v1'

/** 首次打开预置几条示例配置，方便直接查看串口/网口混合效果（仅存本机 localStorage，不进云同步） */
export function defaultSampleCommProfiles(): CommProfile[] {
  const base = createCommDraft('serial')
  return [
    {
      ...base,
      id: 'demo-comm-serial-1',
      name: '井口流量计 01',
      group: '现场仪表 / 一号井',
      kind: 'serial',
      protocol: 'modbus-rtu',
      comPort: 'COM5',
      baud: 115200,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
    },
    {
      ...base,
      id: 'demo-comm-serial-2',
      name: '加注控制器',
      group: '现场仪表',
      kind: 'serial',
      protocol: 'raw',
      comPort: 'COM7',
      baud: 9600,
      parity: 'even',
    },
    (() => {
      const c = createCommDraft('tcp-client')
      return { ...c, id: 'demo-comm-tcp-1', name: '井场 RTU 网关', group: '现场仪表 / 一号井', protocol: 'modbus-tcp', remoteHost: '192.168.1.20', remotePort: 502 }
    })(),
    (() => {
      const c = createCommDraft('tcp-server')
      return { ...c, id: 'demo-comm-tcps-1', name: '场站采集监听', group: '网口服务', kind: 'tcp-server', protocol: 'raw', localHost: '0.0.0.0', localPort: 8800 }
    })(),
    (() => {
      const c = createCommDraft('udp')
      return { ...c, id: 'demo-comm-udp-1', name: '无线表计 UDP', group: '网口服务', kind: 'udp', protocol: 'raw', localPort: 9000, remoteHost: '192.168.1.108', remotePort: 5005 }
    })(),
    {
      ...base,
      id: 'demo-comm-serial-off',
      name: '温湿度记录仪',
      group: '现场仪表',
      kind: 'serial',
      protocol: 'modbus-rtu',
      comPort: 'COM11',
      baud: 9600,
      parity: 'even',
      note: '历史配置端口，当前未插入（保留原 COM 号）',
    },
  ]
}

const DEFAULT_VIEW_HEX_MIGRATED_KEY = 'xb-comm-default-view-hex-v1'

/** 一次性把旧版默认的 defaultView='hex-ascii' 迁移为 'hex'；迁移后用户手动改回的 hex-ascii 不再覆盖 */
export function migrateDefaultViewToHex(list: CommProfile[]): CommProfile[] {
  try {
    if (localStorage.getItem(DEFAULT_VIEW_HEX_MIGRATED_KEY) === '1') return list
    const next = list.map((p) => (p.defaultView === 'hex-ascii' ? { ...p, defaultView: 'hex' as CommDefaultView } : p))
    localStorage.setItem(DEFAULT_VIEW_HEX_MIGRATED_KEY, '1')
    return next
  } catch {
    return list
  }
}

export function loadCommProfiles(): CommProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_STORAGE_KEY)
    if (raw === null) {
      const seed = migrateDefaultViewToHex(defaultSampleCommProfiles())
      localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(seed))
      return seed
    }
    const arr = JSON.parse(raw)
    if (!Array.isArray(arr)) return []
    return migrateDefaultViewToHex(arr
      .filter((x) => x && typeof x.id === 'string')
      .map((x) => normalizeCommProfile(x as Partial<CommProfile> & { id: string })))
  } catch {
    return defaultSampleCommProfiles()
  }
}

export function persistCommProfiles(list: CommProfile[]) {
  try {
    localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(list))
  } catch {
    // ignore storage quota errors
  }
}
