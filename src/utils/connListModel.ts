import type { useSessionsStore } from '@/stores/sessions'
import { engineMeta, type DbEngine } from '@/utils/connectionKinds'
import { mqttAddressLabel } from '@/utils/mqttConfig'
import { COMM_KIND_LABEL, commAddressLabel, commProtocolLabel, type CommKind, type CommProfile } from '@/utils/commConfig'
import type { useConnOrganizerStore, ConnFilterKey } from '@/stores/connOrganizer'

export const SSH_KIND_LABEL: Record<string, string> = {
  ssh: 'SSH',
  'ssh-tunnel': 'SSH 隧道',
  rdp: 'RDP',
  telnet: 'Telnet',
  serial: '串口',
}

export interface ConnListItem {
  id: string
  name: string
  subtitle: string
  kind: 'db' | 'ssh' | 'mqtt' | 'comm'
  commKind?: CommKind
  engine?: DbEngine
  sshKind?: string
  connected: boolean
  color?: string
  note?: string
  kindLabel: string
  category: Exclude<ConnFilterKey, 'all'>
  autoGroupKey: string
  autoGroupLabel: string
}

export interface ConnGroup {
  key: string
  label: string
  custom: boolean
  items: ConnListItem[]
  onlineCount: number
}

export const FILTER_OPTIONS: { key: ConnFilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'server', label: '服务器' },
  { key: 'database', label: '数据库' },
  { key: 'mqtt', label: 'MQTT' },
  { key: 'comm', label: '通信调试' },
  { key: 'redis', label: 'Redis' },
  { key: 'serial', label: '串口' },
]

const AUTO_GROUP_ORDER: { key: string; label: string }[] = [
  { key: 'auto:server', label: '服务器 SSH' },
  { key: 'auto:database', label: '数据库' },
  { key: 'auto:mqtt', label: 'MQTT' },
  { key: 'auto:comm', label: '通信调试' },
  { key: 'auto:redis', label: 'Redis' },
  { key: 'auto:serial', label: '串口' },
]

export function buildConnList(sessions: ReturnType<typeof useSessionsStore>): ConnListItem[] {
  const mysql = sessions.mysqlProfiles.map((p): ConnListItem => ({
    id: p.id,
    name: p.name,
    subtitle: `${p.host}:${p.port}`,
    kind: 'db',
    engine: (p.engine || 'mysql') as DbEngine,
    kindLabel: engineMeta((p.engine || 'mysql') as DbEngine).name,
    category: 'database',
    autoGroupKey: 'auto:database',
    autoGroupLabel: '数据库',
    connected: sessions.isMysqlConnected(p.id),
  }))
  const extra = sessions.extraProfiles.map((p): ConnListItem => ({
    id: p.id,
    name: p.name,
    subtitle: p.engine === 'sqlite' ? p.host || p.database || '本地文件' : `${p.host}:${p.port}`,
    kind: 'db',
    engine: p.engine,
    kindLabel: engineMeta(p.engine).name,
    category: 'database',
    autoGroupKey: 'auto:database',
    autoGroupLabel: '数据库',
    connected: sessions.isMysqlConnected(p.id),
  }))
  const redis = sessions.redisProfiles.map((p): ConnListItem => ({
    id: p.id,
    name: p.name,
    subtitle: `${p.host}:${p.port}`,
    kind: 'db',
    engine: 'redis' as const,
    kindLabel: 'Redis',
    category: 'redis',
    autoGroupKey: 'auto:redis',
    autoGroupLabel: 'Redis',
    connected: sessions.isRedisConnected(p.id),
  }))
  const ssh = sessions.ftpProfiles.map((p): ConnListItem => {
    const sshKind = p.kind || 'ssh'
    const isSerial = sshKind === 'serial'
    return {
      id: p.id,
      name: p.name,
      subtitle: isSerial ? `COM · ${p.baud || 115200}` : `${p.host}:${p.port}`,
      kind: 'ssh' as const,
      sshKind,
      kindLabel: SSH_KIND_LABEL[sshKind] || 'SSH',
      category: isSerial ? ('serial' as const) : ('server' as const),
      autoGroupKey: isSerial ? 'auto:serial' : 'auto:server',
      autoGroupLabel: isSerial ? '串口' : '服务器 SSH',
      connected: sessions.isFtpConnected(p.id),
      color: p.color,
      note: p.note || '',
    }
  })
  const mqtt = sessions.mqttProfiles.map((p): ConnListItem => ({
    id: p.id,
    name: p.name,
    subtitle: mqttAddressLabel(p).replace(/^(?:mqtts?|wss?):\/\//, ''),
    kind: 'mqtt',
    kindLabel: 'MQTT',
    category: 'mqtt',
    autoGroupKey: 'auto:mqtt',
    autoGroupLabel: 'MQTT',
    connected: sessions.isMqttConnected(p.id),
  }))
  return [...mysql, ...extra, ...redis, ...mqtt, ...ssh]
}

export function buildCommConnItems(comm: {
  profiles: CommProfile[]
  statusOf: (id: string) => 'connecting' | 'connected' | 'disconnected'
}): ConnListItem[] {
  return comm.profiles.map((p) => ({
    id: p.id,
    name: p.name,
    subtitle: commAddressLabel(p),
    kind: 'comm' as const,
    commKind: p.kind,
    kindLabel: COMM_KIND_LABEL[p.kind],
    category: 'comm' as const,
    autoGroupKey: 'auto:comm',
    autoGroupLabel: '通信调试',
    connected: comm.statusOf(p.id) === 'connected',
    note: `${commProtocolLabel(p)}${p.note ? ' · ' + p.note : ''}`,
  }))
}

export function groupLabelOf(item: ConnListItem, customGroup: string) {
  return customGroup || item.autoGroupLabel
}

export function matchesConnSearch(item: ConnListItem, groupLabel: string, rawQuery: string) {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return true
  const categoryLabel = item.category === 'server' ? '服务器' : item.category === 'serial' ? '串口' : item.category === 'comm' ? '通信调试 网口 tcp udp modbus' : item.category === 'redis' ? 'redis' : item.category === 'mqtt' ? 'mqtt 物联网' : '数据库'
  const haystack = [
    item.name,
    item.subtitle,
    item.kindLabel,
    item.engine || '',
    item.sshKind || '',
    categoryLabel,
    groupLabel,
    item.note || '',
  ].join('\n').toLowerCase()
  return q.split(/\s+/).every((part) => haystack.includes(part))
}

export function sortConnItems(items: ConnListItem[], organizer: ReturnType<typeof useConnOrganizerStore>) {
  const baseOrder = new Map(items.map((item, idx) => [item.id, idx]))
  return [...items].sort((a, b) => {
    const pa = organizer.isPinned(a.id) ? 1 : 0
    const pb = organizer.isPinned(b.id) ? 1 : 0
    if (pa !== pb) return pb - pa
    if (organizer.sortMode === 'name') {
      return a.name.localeCompare(b.name, 'zh-CN') || (baseOrder.get(a.id) || 0) - (baseOrder.get(b.id) || 0)
    }
    if (organizer.sortMode === 'recent') {
      const la = organizer.lastUsed[a.id] || 0
      const lb = organizer.lastUsed[b.id] || 0
      if (la !== lb) return lb - la
    }
    if (a.connected !== b.connected) return Number(b.connected) - Number(a.connected)
    return (baseOrder.get(a.id) || 0) - (baseOrder.get(b.id) || 0)
  })
}

export function organizeConnGroups(
  items: ConnListItem[],
  filter: ConnFilterKey,
  query: string,
  organizer: ReturnType<typeof useConnOrganizerStore>,
): ConnGroup[] {
  const filtered = items.filter((item) => {
    if (filter !== 'all' && item.category !== filter) return false
    return matchesConnSearch(item, groupLabelOf(item, organizer.groupNameOf(item.id)), query)
  })

  const buckets = new Map<string, { label: string; custom: boolean; items: ConnListItem[] }>()
  for (const item of filtered) {
    const customName = organizer.groupNameOf(item.id)
    const key = customName ? `custom:${customName}` : item.autoGroupKey
    const label = customName || item.autoGroupLabel
    const custom = !!customName
    const bucket = buckets.get(key)
    if (bucket) bucket.items.push(item)
    else buckets.set(key, { label, custom, items: [item] })
  }

  const result: ConnGroup[] = []
  const customKeys = [...buckets.entries()]
    .filter(([, b]) => b.custom)
    .map(([k]) => k)
    .sort((a, b) => {
      const ia = organizer.customGroups.indexOf(a.slice('custom:'.length))
      const ib = organizer.customGroups.indexOf(b.slice('custom:'.length))
      return (ia < 0 ? Number.MAX_SAFE_INTEGER : ia) - (ib < 0 ? Number.MAX_SAFE_INTEGER : ib)
    })

  for (const key of customKeys) {
    const b = buckets.get(key)!
    const sorted = sortConnItems(b.items, organizer)
    result.push({
      key,
      label: b.label,
      custom: true,
      items: sorted,
      onlineCount: sorted.filter((x) => x.connected).length,
    })
  }

  for (const def of AUTO_GROUP_ORDER) {
    const b = buckets.get(def.key)
    if (!b) continue
    const sorted = sortConnItems(b.items, organizer)
    result.push({
      key: def.key,
      label: def.label,
      custom: false,
      items: sorted,
      onlineCount: sorted.filter((x) => x.connected).length,
    })
  }
  return result
}
