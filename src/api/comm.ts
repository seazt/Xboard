import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type { CommProfile, CommProtocol } from '@/utils/commConfig'

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export interface CommConnectResp {
  connId: string
  localAddress: string | null
}

export interface CommFrameEventItem {
  dir: 'rx' | 'tx' | 'sys'
  bytesBase64: string
  time: number
  peerLabel?: string
  peerKey?: string
  summaryOverride?: string
}

export interface CommFramesBatchEvent {
  profileId: string
  connId: string
  items: CommFrameEventItem[]
}

export interface CommStateEvent {
  profileId: string
  connId: string
  status: 'connected' | 'disconnected' | 'reconnecting'
  message?: string
}

export interface CommClientItem {
  id: string
  ip: string
  port: number
  note: string
  connectedAt: number
  rxBytes: number
  txBytes: number
}

export interface CommClientsEvent {
  profileId: string
  connId: string
  clients: CommClientItem[]
}

export type CommScenario = 'drop' | 'crc-error' | 'mb-error' | 'fragment' | 'client-join'

export interface CommSerialPortInfo {
  name: string
  description: string
}

export function commListSerialPorts() {
  return invoke<CommSerialPortInfo[]>('comm_serial_ports')
}

export function commConnect(profile: CommProfile) {
  return invoke<CommConnectResp>('comm_connect', { profile })
}

export function commDisconnect(profileId: string) {
  return invoke<void>('comm_disconnect', { profileId })
}

export function commWrite(opts: {
  profileId: string
  dataBase64: string
  targetClientId?: string | null
  peerLabel?: string | null
  peerKey?: string | null
  summaryOverride?: string | null
}) {
  return invoke<void>('comm_write', {
    profileId: opts.profileId,
    dataBase64: opts.dataBase64,
    targetClientId: opts.targetClientId ?? null,
    peerLabel: opts.peerLabel ?? null,
    peerKey: opts.peerKey ?? null,
    summaryOverride: opts.summaryOverride ?? null,
  })
}

export function commSetSerialLines(profileId: string, dtr: boolean, rts: boolean) {
  return invoke<void>('comm_set_serial_lines', { profileId, dtr, rts })
}

export function commSetTimer(opts: {
  profileId: string
  enabled: boolean
  intervalMs: number
  dataBase64: string
  targetClientId?: string | null
  summaryOverride?: string | null
}) {
  return invoke<void>('comm_set_timer', {
    profileId: opts.profileId,
    enabled: opts.enabled,
    intervalMs: opts.intervalMs,
    dataBase64: opts.dataBase64,
    targetClientId: opts.targetClientId ?? null,
    summaryOverride: opts.summaryOverride ?? null,
  })
}

export function commDisconnectClient(profileId: string, clientId: string) {
  return invoke<void>('comm_disconnect_client', { profileId, clientId })
}

export function commSimulate(profileId: string, scenario: CommScenario, protocol: CommProtocol, unitId: number) {
  return invoke<{ ok: boolean; message: string }>('comm_simulate', { profileId, scenario, protocol, unitId })
}

export function commLoadProfiles() {
  return invoke<Array<Record<string, unknown>>>('comm_load_profiles')
}

export function commSaveProfiles(profiles: CommProfile[]) {
  return invoke<void>('comm_save_profiles', { profiles })
}

export function commLoadCommands() {
  return invoke<Array<Record<string, unknown>>>('comm_load_commands')
}

export function commSaveCommands(commands: unknown[]) {
  return invoke<void>('comm_save_commands', { commands })
}

export function onCommFrames(cb: (e: CommFramesBatchEvent) => void): Promise<UnlistenFn> {
  return listen<CommFramesBatchEvent>('comm://frames', (ev) => cb(ev.payload))
}

export function onCommState(cb: (e: CommStateEvent) => void): Promise<UnlistenFn> {
  return listen<CommStateEvent>('comm://state', (ev) => cb(ev.payload))
}

export function onCommClients(cb: (e: CommClientsEvent) => void): Promise<UnlistenFn> {
  return listen<CommClientsEvent>('comm://clients', (ev) => cb(ev.payload))
}

export type CommCloudSyncStrategy = 'merge' | 'keep-local' | 'keep-remote'

export interface CommCloudSyncResult {
  profileCount: number
  commandCount: number
  uploaded: boolean
}

/** 通信连接配置 + 指令库云端加密同步；strategy 仅在三方合并出现冲突时起作用 */
export function commCloudSync(
  token: string,
  owner: string,
  passphrase?: string,
  strategy: CommCloudSyncStrategy = 'merge',
) {
  return invoke<CommCloudSyncResult>('comm_cloud_sync', {
    token,
    owner,
    passphrase: passphrase ?? null,
    strategy,
  })
}
