import type { ConnectionProfile } from '@/api'
import type { MqttQos } from './mqttProtocol'

export type MqttVersion = '3.1.1' | '5.0'
export type MqttScheme = 'mqtt' | 'mqtts' | 'ws' | 'wss'

export const MQTT_SCHEME_OPTIONS: { label: string; value: MqttScheme }[] = [
  { label: 'mqtt:// · TCP（默认 1883）', value: 'mqtt' },
  { label: 'mqtts:// · SSL/TLS（默认 8883）', value: 'mqtts' },
  { label: 'ws:// · WebSocket（默认 8083）', value: 'ws' },
  { label: 'wss:// · WebSocket + SSL/TLS（默认 8084）', value: 'wss' },
]

export interface MqttExtras {
  version: MqttVersion
  protocol: MqttScheme
  /** WebSocket 路径，仅 ws / wss 生效，默认 /mqtt */
  wsPath: string
  clientId: string
  keepAlive: number
  cleanSession: boolean
  defaultQos: MqttQos
  presets: string[]
}

export interface MqttProfile {
  id: string
  name: string
  host: string
  port: number
  username: string
  password: string
  mqtt: MqttExtras
}

export function normalizeMqttScheme(raw?: string | null): MqttScheme {
  return raw === 'mqtts' || raw === 'ws' || raw === 'wss' ? raw : 'mqtt'
}

export function isMqttWsScheme(scheme: MqttScheme): boolean {
  return scheme === 'ws' || scheme === 'wss'
}

export function isMqttTlsScheme(scheme: MqttScheme): boolean {
  return scheme === 'mqtts' || scheme === 'wss'
}

export function defaultMqttPort(scheme: MqttScheme): number {
  if (scheme === 'mqtts') return 8883
  if (scheme === 'ws') return 8083
  if (scheme === 'wss') return 8084
  return 1883
}

export function normalizeWsPath(raw?: string | null): string {
  const trimmed = (raw || '').trim()
  if (!trimmed || trimmed === '/') return '/mqtt'
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

export interface ParsedMqttUrl {
  scheme: MqttScheme
  host: string
  port: number
  username: string
  password: string
  wsPath: string
}

/** 解析 mqtt:// mqtts:// ws:// wss:// 完整地址，用于新建向导粘贴自动拆分与 URI 新建 */
export function parseMqttUrl(raw: string): ParsedMqttUrl | null {
  const text = (raw || '').trim()
  const matched = /^(mqtts?|wss?):\/\//i.exec(text)
  if (!matched) return null
  try {
    const url = new URL(text)
    const scheme = normalizeMqttScheme(matched[1].toLowerCase())
    return {
      scheme,
      host: url.hostname.replace(/^\[|\]$/g, ''),
      port: Number(url.port) || defaultMqttPort(scheme),
      username: decodeURIComponent(url.username || ''),
      password: decodeURIComponent(url.password || ''),
      wsPath: isMqttWsScheme(scheme) ? normalizeWsPath(url.pathname) : '/mqtt',
    }
  } catch {
    return null
  }
}

export function randomClientId(): string {
  return `xboard-${Math.random().toString(16).slice(2, 10)}`
}

export function defaultMqttExtras(src?: Partial<MqttExtras> | null): MqttExtras {
  return {
    version: src?.version === '5.0' ? '5.0' : '3.1.1',
    protocol: normalizeMqttScheme(src?.protocol),
    wsPath: normalizeWsPath(src?.wsPath),
    clientId: src?.clientId?.trim() || randomClientId(),
    keepAlive: Number(src?.keepAlive) > 0 ? Number(src?.keepAlive) : 60,
    cleanSession: src?.cleanSession !== false,
    defaultQos: src?.defaultQos === 1 || src?.defaultQos === 2 ? src.defaultQos : 0,
    presets: Array.isArray(src?.presets) ? src.presets.map((s) => String(s).trim()).filter(Boolean) : [],
  }
}

export function encodeMqttExtras(extras: MqttExtras): string {
  return JSON.stringify({ __xb_mqtt: 1, ...extras })
}

export function decodeMqttExtras(raw?: string | null): MqttExtras {
  if (raw?.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && ('__xb_mqtt' in parsed || 'clientId' in parsed)) {
        return defaultMqttExtras(parsed as Partial<MqttExtras>)
      }
    } catch {
      // fallback defaults
    }
  }
  return defaultMqttExtras()
}

export function toMqttProfile(p: ConnectionProfile): MqttProfile {
  return {
    id: p.id,
    name: p.name,
    host: p.host,
    port: p.port,
    username: p.username || '',
    password: p.password || '',
    mqtt: decodeMqttExtras(p.database),
  }
}

export function mqttAddressLabel(profile: {
  host: string
  port: number
  mqtt?: { protocol?: MqttScheme; wsPath?: string }
}): string {
  const scheme = normalizeMqttScheme(profile.mqtt?.protocol)
  const base = `${scheme}://${profile.host}:${profile.port}`
  return isMqttWsScheme(scheme) ? `${base}${normalizeWsPath(profile.mqtt?.wsPath)}` : base
}