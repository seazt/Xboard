import type { ConnectionProfile } from '@/api'
import type { MqttQos } from './mqttProtocol'

export type MqttVersion = '3.1.1' | '5.0'
export type MqttScheme = 'mqtt' | 'mqtts'

export interface MqttExtras {
  version: MqttVersion
  protocol: MqttScheme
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

export function randomClientId(): string {
  return `xboard-${Math.random().toString(16).slice(2, 10)}`
}

export function defaultMqttExtras(src?: Partial<MqttExtras> | null): MqttExtras {
  return {
    version: src?.version === '5.0' ? '5.0' : '3.1.1',
    protocol: src?.protocol === 'mqtts' ? 'mqtts' : 'mqtt',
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

export function mqttAddressLabel(profile: { host: string; port: number; mqtt?: { protocol?: MqttScheme } }): string {
  const scheme = profile.mqtt?.protocol === 'mqtts' ? 'mqtts' : 'mqtt'
  return `${scheme}://${profile.host}:${profile.port}`
}
