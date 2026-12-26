<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import {
  NAlert,
  NButton,
  NIcon,
  NInput,
  NInputNumber,
  NModal,
  NSelect,
  NSwitch,
  NTooltip,
  useMessage,
} from 'naive-ui'
import {
  GitNetworkOutline,
  HardwareChipOutline,
  InformationCircleOutline,
  RefreshOutline,
  SendOutline,
  ServerOutline,
} from '@vicons/ionicons5'
import { commConnect, commDisconnect, commListSerialPorts, isTauriRuntime, type CommSerialPortInfo } from '@/api/comm'
import {
  BAUD_OPTIONS,
  COMM_KIND_LABEL,
  SERIAL_PRESETS,
  createCommDraft,
  normalizeCommProfile,
  serialParityChar,
  validateCommProfile,
  type CommKind,
  type CommProfile,
} from '@/utils/commConfig'

const props = defineProps<{
  show: boolean
  editing?: CommProfile | null
  initialKind?: CommKind
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  save: [profile: CommProfile]
}>()

const message = useMessage()
const draft = reactive<CommProfile>(createCommDraft(props.initialKind || 'serial'))
const testState = ref<{ status: 'idle' | 'testing' | 'ok' | 'err'; text: string }>({ status: 'idle', text: '' })
const systemPorts = ref<CommSerialPortInfo[]>([])
const loadingPorts = ref(false)

const KIND_CARDS: { kind: CommKind; title: string; desc: string; icon: typeof HardwareChipOutline }[] = [
  { kind: 'serial', title: '串口', desc: 'RS-485 / RS-232 · COM 口', icon: HardwareChipOutline },
  { kind: 'tcp-client', title: 'TCP 客户端', desc: '主动连接远端设备/网关', icon: GitNetworkOutline },
  { kind: 'tcp-server', title: 'TCP 服务端', desc: '本机监听等待多客户端接入', icon: ServerOutline },
  { kind: 'udp', title: 'UDP', desc: '无连接数据报文收发', icon: SendOutline },
]

const protocolOptions = computed(() => {
  if (draft.kind === 'serial') {
    return [
      { value: 'modbus-rtu', label: 'Modbus RTU', desc: '站号 + 功能码 + CRC16' },
      { value: 'raw', label: '原始透传', desc: 'HEX / 文本原样收发' },
    ]
  }
  if (draft.kind === 'tcp-client') {
    return [
      { value: 'raw', label: '原始 TCP 透传', desc: '不修改字节，按流接收' },
      { value: 'modbus-tcp', label: 'Modbus TCP', desc: 'MBAP 头 · 事务配对 · 无 CRC' },
      { value: 'modbus-rtu', label: 'Modbus RTU over TCP', desc: '串口服务器透传 · 带 CRC16' },
    ]
  }
  if (draft.kind === 'tcp-server') {
    return [
      { value: 'raw', label: '原始透传', desc: '多客户端通用收发' },
      { value: 'modbus-tcp', label: 'Modbus TCP', desc: '按 MBAP 头解析上报帧' },
      { value: 'modbus-rtu', label: 'Modbus RTU 透传', desc: '解析 RTU 帧并校验 CRC16' },
    ]
  }
  return [
    { value: 'raw', label: '原始 UDP 数据报', desc: '按包收发，不自动改字节' },
    { value: 'modbus-rtu', label: 'Modbus RTU over UDP', desc: '带站号并自动校验 CRC16' },
  ]
})

const portOptions = computed(() => {
  const opts = systemPorts.value.map((p) => {
    const desc = p.description && p.description !== '本机串口' ? p.description : '本机已识别'
    return { label: `${p.name} · ${desc}`, value: p.name }
  })
  const saved = draft.comPort.trim().toUpperCase()
  if (saved && !systemPorts.value.some((x) => x.name.toUpperCase() === saved)) {
    opts.unshift({ label: `${saved} · 当前未检测到（保留配置）`, value: saved })
  }
  return opts
})

const baudOptions = computed(() => BAUD_OPTIONS.map((b) => ({ label: String(b), value: b })))
const dataBitsOptions = [5, 6, 7, 8].map((n) => ({ label: String(n), value: n }))
const stopBitsOptions = [{ label: '1', value: 1 }, { label: '2', value: 2 }]
const parityOptions = [
  { label: '无 (None)', value: 'none' },
  { label: '偶校验 (Even)', value: 'even' },
  { label: '奇校验 (Odd)', value: 'odd' },
]
const flowOptions = [
  { label: '无流控', value: 'none' },
  { label: '硬件流控 RTS/CTS', value: 'rtscts' },
  { label: '软件流控 XON/XOFF', value: 'xonxoff' },
]
const viewOptions = [
  { label: 'HEX + ASCII', value: 'hex-ascii' },
  { label: '仅 HEX', value: 'hex' },
  { label: '文本解码', value: 'text' },
]
const encodingOptions = ['UTF-8', 'GBK', 'ASCII'].map((x) => ({ label: x, value: x }))
const lineEndingOptions = [
  { label: '无追加', value: 'none' },
  { label: '\\r\\n（CRLF）', value: 'crlf' },
  { label: '\\n（LF）', value: 'lf' },
  { label: '\\r（CR）', value: 'cr' },
]

async function loadPorts() {
  loadingPorts.value = true
  try {
    // 仅 Tauri 桌面端可调 comm_serial_ports；纯浏览器预览 invoke 抛错后回退为空列表（可手动输入 COM 号）
    const ports = await commListSerialPorts()
    systemPorts.value = Array.isArray(ports) ? ports : []
  } catch {
    systemPorts.value = []
  } finally {
    loadingPorts.value = false
  }
}

watch(
  () => props.show,
  (open) => {
    if (!open) return
    const base = props.editing
      ? { ...props.editing }
      : createCommDraft(props.initialKind || 'serial')
    Object.assign(draft, normalizeCommProfile(base))
    if (!draft.name || (props.editing === null && draft.name === COMM_KIND_LABEL[draft.kind])) {
      if (props.editing) draft.name = props.editing.name
    }
    testState.value = { status: 'idle', text: '' }
    void loadPorts()
  },
  { immediate: true },
)

function switchKind(kind: CommKind) {
  if (draft.kind === kind) return
  const prevNameIsDefault = !draft.name.trim() || Object.values(COMM_KIND_LABEL).includes(draft.name.trim())
  const next = createCommDraft(kind)
  const keep = {
    id: draft.id,
    group: draft.group,
    encoding: draft.encoding,
    defaultView: draft.defaultView,
  }
  Object.assign(draft, next, keep)
  if (props.editing) {
    draft.name = props.editing.name
  } else if (!prevNameIsDefault) {
    // 保留用户已手动输入的名字
  } else {
    draft.name = defaultNameForKind(kind, draft)
  }
  testState.value = { status: 'idle', text: '' }
}

function defaultNameForKind(kind: CommKind, d: CommProfile) {
  if (kind === 'serial') return `串口 ${d.comPort}`
  if (kind === 'tcp-client') return `TCP 客户端 ${d.remotePort}`
  if (kind === 'tcp-server') return `TCP 监听 :${d.localPort}`
  return `UDP :${d.localPort}`
}

function applyPreset(p: (typeof SERIAL_PRESETS)[number]) {
  draft.baud = p.baud
  draft.dataBits = p.dataBits
  draft.stopBits = p.stopBits
  draft.parity = p.parity
}

function isPresetActive(p: (typeof SERIAL_PRESETS)[number]) {
  return draft.baud === p.baud && draft.dataBits === p.dataBits && draft.stopBits === p.stopBits && draft.parity === p.parity
}

function applyNetPreset(port: number, proto?: CommProfile['protocol']) {
  draft.remotePort = port
  if (proto) draft.protocol = proto
}

async function runTest() {
  const err = validateCommProfile(draft)
  if (err) {
    testState.value = { status: 'err', text: err }
    return
  }
  if (isTauriRuntime()) {
    testState.value = { status: 'testing', text: '正在尝试真实连接 / 绑定…' }
    const probeId = '__comm_probe__'
    try {
      const resp = await commConnect({ ...draft, id: probeId, autoReconnect: false })
      await commDisconnect(probeId).catch(() => undefined)
      testState.value = {
        status: 'ok',
        text: draft.kind === 'serial'
          ? `✓ 串口 ${draft.comPort} 真实打开成功（测试后已释放）`
          : draft.kind === 'tcp-server'
            ? `✓ 成功监听 ${resp.localAddress || `${draft.localHost}:${draft.localPort}`}（测试后已释放）`
            : draft.kind === 'udp'
              ? `✓ UDP 本地端口绑定成功 ${resp.localAddress || ''}（测试后已释放）`
              : `✓ TCP 握手成功，已连接到 ${draft.remoteHost}:${draft.remotePort}（测试后已断开）`,
      }
    } catch (e) {
      await commDisconnect(probeId).catch(() => undefined)
      testState.value = { status: 'err', text: `真实连接失败：${String(e)}` }
    }
    return
  }
  testState.value = { status: 'testing', text: '正在执行前端模拟校验…' }
  window.setTimeout(() => {
    if (draft.kind === 'tcp-client' && draft.remoteHost === '0.0.0.0') {
      testState.value = { status: 'err', text: '目标地址 0.0.0.0 不可作为 TCP 客户端远端地址（模拟握手失败）' }
      return
    }
    testState.value = {
      status: 'ok',
      text: draft.kind === 'serial'
        ? '✓ 参数格式通过（前端模拟试开，未真实占用该串口）'
        : draft.kind === 'tcp-server'
          ? '✓ 监听参数通过（前端模拟绑定，未真实占用网卡端口）'
          : '✓ 目标参数通过（前端模拟握手，未建立真实 Socket）',
    }
  }, 420)
}

function handleSave() {
  const err = validateCommProfile(draft)
  if (err) {
    message.warning(err)
    return
  }
  emit('save', normalizeCommProfile({ ...draft }))
  emit('update:show', false)
}
</script>

<template>
  <NModal
    :show="show"
    preset="card"
    :title="editing ? '编辑通信连接' : '新建通信连接'"
    style="width: 880px; max-width: calc(100vw - 32px)"
    :bordered="false"
    :mask-closable="true"
    to="body"
    @update:show="(v) => emit('update:show', v)"
  >
    <div class="comm-modal-body">
      <!-- 四种通道类型卡片 -->
      <div class="type-cards">
        <button
          v-for="item in KIND_CARDS"
          :key="item.kind"
          type="button"
          class="t-card"
          :class="{ on: draft.kind === item.kind }"
          @click="switchKind(item.kind)"
        >
          <span class="tt"><NIcon :size="15"><component :is="item.icon" /></NIcon>{{ item.title }}</span>
          <span class="td">{{ item.desc }}</span>
          <span v-if="draft.kind === item.kind" class="tick">✓</span>
        </button>
      </div>

      <div class="f-grid cols-2">
        <div class="f-field">
          <label>连接名称 <span class="req">*</span></label>
          <NInput v-model:value="draft.name" placeholder="例如：井口流量计 01" size="small" />
        </div>
        <div class="f-field">
          <label>分组 <span class="opt">可选</span></label>
          <NInput v-model:value="draft.group" placeholder="例如：现场仪表 / 一号井" size="small" />
        </div>
      </div>

      <!-- 串口参数 -->
      <template v-if="draft.kind === 'serial'">
        <div class="f-field">
          <label class="row-between">
            <span>串口端口 <span class="req">*</span>
              <NTooltip trigger="hover" placement="top" to="body">
                <template #trigger><NIcon :size="13" class="tip-icon"><InformationCircleOutline /></NIcon></template>
                支持手动输入未插入的 COM 号；已保存端口未插入时保留原配置不自动篡改
              </NTooltip>
            </span>
            <NButton text size="tiny" :loading="loadingPorts" @click="loadPorts">
              <template #icon><NIcon :size="12"><RefreshOutline /></NIcon></template>
              刷新本机串口
            </NButton>
          </label>
          <NSelect
            v-model:value="draft.comPort"
            :options="portOptions"
            filterable
            tag
            size="small"
            placeholder="选择或输入 COM 口，如 COM5"
          />
        </div>

        <div>
          <div class="f-grid serial-4">
            <div class="f-field">
              <label>波特率</label>
              <NSelect v-model:value="draft.baud" :options="baudOptions" filterable tag size="small" />
            </div>
            <div class="f-field">
              <label>数据位</label>
              <NSelect v-model:value="draft.dataBits" :options="dataBitsOptions" size="small" />
            </div>
            <div class="f-field">
              <label>停止位</label>
              <NSelect v-model:value="draft.stopBits" :options="stopBitsOptions" size="small" />
            </div>
            <div class="f-field">
              <label>校验位</label>
              <NSelect v-model:value="draft.parity" :options="parityOptions" size="small" />
            </div>
          </div>
          <div class="preset-line">
            <span class="preset-lbl">快捷预设：</span>
            <button
              v-for="p in SERIAL_PRESETS"
              :key="p.label"
              type="button"
              class="mini-chip"
              :class="{ on: isPresetActive(p) }"
              @click="applyPreset(p)"
            >
              {{ p.label }}
            </button>
          </div>
        </div>

        <div class="sub-sec-title">流控与信号线</div>
        <div class="f-grid flow-3">
          <div class="f-field">
            <label>流控方式</label>
            <NSelect v-model:value="draft.flowControl" :options="flowOptions" size="small" />
          </div>
          <div class="f-field">
            <label>
              DTR 信号
              <NTooltip trigger="hover" placement="top" to="body">
                <template #trigger><NIcon :size="12" class="tip-icon"><InformationCircleOutline /></NIcon></template>
                部分 USB 转串口模块或 MCU 需拉高 DTR 才向外供电或输出数据
              </NTooltip>
            </label>
            <div class="switch-box"><span>{{ draft.dtr ? '拉高（开启）' : '关闭' }}</span><NSwitch v-model:value="draft.dtr" size="small" /></div>
          </div>
          <div class="f-field">
            <label>RTS 信号</label>
            <div class="switch-box"><span>{{ draft.rts ? '拉高（开启）' : '关闭' }}</span><NSwitch v-model:value="draft.rts" size="small" /></div>
          </div>
        </div>
      </template>

      <!-- TCP 客户端 -->
      <template v-else-if="draft.kind === 'tcp-client'">
        <div class="f-grid ip-port">
          <div class="f-field">
            <label>目标设备 IP / 域名 <span class="req">*</span></label>
            <NInput v-model:value="draft.remoteHost" placeholder="如 192.168.1.20" size="small" />
          </div>
          <div class="f-field">
            <label>目标端口</label>
            <NInputNumber v-model:value="draft.remotePort" :min="1" :max="65535" :show-button="false" size="small" />
          </div>
        </div>
      </template>

      <!-- TCP 服务端 -->
      <template v-else-if="draft.kind === 'tcp-server'">
        <div class="f-grid tcp-server-grid">
          <div class="f-field">
            <label>本地监听地址</label>
            <NInput v-model:value="draft.localHost" placeholder="0.0.0.0 表示所有网卡" size="small" />
          </div>
          <div class="f-field">
            <label>监听端口</label>
            <NInputNumber v-model:value="draft.localPort" :min="1" :max="65535" :show-button="false" size="small" />
          </div>
          <div class="f-field">
            <label>最大客户端数</label>
            <NInputNumber v-model:value="draft.maxClients" :min="1" :max="1024" :show-button="false" size="small" />
          </div>
        </div>
      </template>

      <!-- UDP -->
      <template v-else>
        <div class="f-grid udp-grid">
          <div class="f-field">
            <label>本地监听端口</label>
            <NInputNumber v-model:value="draft.localPort" :min="1" :max="65535" :show-button="false" size="small" />
          </div>
          <div class="f-field">
            <label>默认目标 IP</label>
            <NInput v-model:value="draft.remoteHost" placeholder="可填远端设备 IP" size="small" />
          </div>
          <div class="f-field">
            <label>默认目标端口</label>
            <NInputNumber v-model:value="draft.remotePort" :min="1" :max="65535" :show-button="false" size="small" />
          </div>
        </div>
      </template>

      <!-- 协议与帧封装 -->
      <div class="f-field">
        <label>协议与帧封装方式</label>
        <div class="proto-cards" :style="{ gridTemplateColumns: `repeat(${protocolOptions.length}, minmax(0, 1fr))` }">
          <button
            v-for="opt in protocolOptions"
            :key="opt.value"
            type="button"
            class="p-card"
            :class="{ on: draft.protocol === opt.value }"
            @click="draft.protocol = opt.value as CommProfile['protocol']"
          >
            <span class="pt">{{ opt.label }}</span>
            <span class="pd">{{ opt.desc }}</span>
          </button>
        </div>
      </div>

      <!-- TCP 重连策略 -->
      <template v-if="draft.kind === 'tcp-client'">
        <div class="sub-sec-title">连接与重连策略</div>
        <div class="f-grid retry-4">
          <div class="f-field">
            <label>自动重连</label>
            <div class="switch-box"><span>断线自动重连</span><NSwitch v-model:value="draft.autoReconnect" size="small" /></div>
          </div>
          <div class="f-field">
            <label>重连间隔 (ms)</label>
            <NInputNumber v-model:value="draft.reconnectMs" :min="500" :step="500" :show-button="false" size="small" />
          </div>
          <div class="f-field">
            <label>连接超时 (ms)</label>
            <NInputNumber v-model:value="draft.timeoutMs" :min="500" :step="500" :show-button="false" size="small" />
          </div>
          <div class="f-field">
            <label>本地绑定 IP <span class="opt">可选</span></label>
            <NInput v-model:value="draft.localHost" placeholder="留空自动选择" size="small" />
          </div>
        </div>
        <div class="preset-line">
          <span class="preset-lbl">常用端口：</span>
          <button type="button" class="mini-chip" :class="{ on: draft.remotePort === 502 && draft.protocol === 'modbus-tcp' }" @click="applyNetPreset(502, 'modbus-tcp')">502 Modbus TCP</button>
          <button type="button" class="mini-chip" :class="{ on: draft.remotePort === 2000 }" @click="applyNetPreset(2000, 'modbus-rtu')">2000 串口服务器(RTU透传)</button>
          <button type="button" class="mini-chip" :class="{ on: draft.remotePort === 23 }" @click="applyNetPreset(23, 'raw')">23 Telnet</button>
          <button type="button" class="mini-chip" :class="{ on: draft.remotePort === 4196 }" @click="applyNetPreset(4196, 'raw')">4196 设备透传</button>
        </div>
      </template>

      <NAlert v-if="draft.protocol === 'modbus-rtu' && draft.kind !== 'serial'" type="info" :bordered="false" size="small" class="proto-alert">
        当前选择 <b>Modbus RTU over TCP</b>：底层走网络 Socket，但报文仍带站号和 CRC16。如果你接的是原生 502 端口网口仪表，请选 <b>Modbus TCP</b>。
      </NAlert>

      <!-- 收发默认值 -->
      <div class="sub-sec-title">收发默认值（仅作用于新会话）</div>
      <div class="f-grid defaults-4">
        <div class="f-field">
          <label>默认视图</label>
          <NSelect v-model:value="draft.defaultView" :options="viewOptions" size="small" />
        </div>
        <div class="f-field" v-if="draft.protocol !== 'raw'">
          <label>默认站号 / Unit ID</label>
          <NInputNumber v-model:value="draft.unitId" :min="0" :max="247" :show-button="false" size="small" />
        </div>
        <div class="f-field">
          <label>文本编码</label>
          <NSelect v-model:value="draft.encoding" :options="encodingOptions" size="small" />
        </div>
        <div class="f-field">
          <label>发送行尾（文本模式）</label>
          <NSelect v-model:value="draft.lineEnding" :options="lineEndingOptions" size="small" :disabled="draft.protocol !== 'raw'" />
        </div>
        <div class="f-field" v-if="draft.protocol === 'raw'">
          <label>串口格式预览</label>
          <div class="static-hint mono">{{ draft.dataBits }}{{ serialParityChar(draft.parity) }}{{ draft.stopBits }} · {{ draft.baud }} bps</div>
        </div>
      </div>

      <NAlert :type="isTauriRuntime() ? 'info' : 'warning'" :bordered="false" size="small" class="mock-alert">
        <div v-if="isTauriRuntime()">
          <b>本地存储说明：</b>连接配置保存在本机 SQLite 数据库（暂不参与云同步）；「测试连接」与「双击连接」会真实打开 COM 口、绑定监听端口或连接远端 Socket。
        </div>
        <div v-else>
          <b>前端预览阶段说明：</b>当前连接参数保存在本机本地存储，<b>不会</b>写入数据库或参与云同步；「测试连接」与「双击连接」为前端模拟握手（便于验收交互），暂不会真实打开 COM 口或网卡 Socket。
        </div>
      </NAlert>
    </div>

    <template #footer>
      <div class="m-footer">
        <div class="test-left">
          <NButton size="small" :loading="testState.status === 'testing'" @click="runTest">测试连接</NButton>
          <span v-if="testState.text" class="test-msg" :class="testState.status">{{ testState.text }}</span>
        </div>
        <div class="footer-btns">
          <NButton size="small" @click="emit('update:show', false)">取消</NButton>
          <NButton size="small" type="primary" @click="handleSave">保存配置</NButton>
        </div>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.comm-modal-body { display: flex; flex-direction: column; gap: 12px; }
.type-cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.t-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
  padding: 10px 12px;
  border: 1px solid var(--xb-border);
  border-radius: 9px;
  background: var(--xb-surface);
  cursor: pointer;
  font-family: var(--xb-font);
  color: var(--xb-text);
}
.t-card:hover { border-color: var(--xb-primary-border); }
.t-card.on { border-color: var(--xb-primary); background: var(--xb-primary-soft); box-shadow: inset 0 0 0 1px var(--xb-primary); }
.tt { display: flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 700; }
.td { font-size: 11px; color: var(--xb-text-secondary); }
.tick { position: absolute; top: 8px; right: 10px; font-size: 11px; font-weight: 700; }

.f-grid { display: grid; gap: 11px 13px; }
.cols-2 { grid-template-columns: 1.35fr 1fr; }
.serial-4 { grid-template-columns: 1.3fr 0.8fr 0.8fr 1.15fr; }
.flow-3 { grid-template-columns: 1.4fr 1fr 1fr; }
.ip-port { grid-template-columns: 2fr 1fr; }
.tcp-server-grid { grid-template-columns: 1.5fr 1fr 1fr; }
.udp-grid { grid-template-columns: 1fr 1.4fr 1fr; }
.retry-4 { grid-template-columns: 1.2fr 1fr 1fr 1.2fr; }
.defaults-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }

.f-field { display: flex; flex-direction: column; }
.f-field label {
  font-size: 12px;
  font-weight: 600;
  color: var(--xb-text-secondary);
  margin-bottom: 6px;
  display: flex;
  align-items: center;
  gap: 4px;
}
.f-field label.row-between { justify-content: space-between; }
.req { color: #d03050; font-weight: 400; }
.opt { font-size: 10.5px; color: var(--xb-text-muted); font-weight: 400; margin-left: auto; }
.tip-icon { color: var(--xb-text-muted); vertical-align: middle; }
.row-between > span:first-child { display: inline-flex; align-items: center; gap: 4px; }

.sub-sec-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--xb-text);
  border-top: 1px dashed var(--xb-border);
  padding-top: 11px;
  margin-top: -1px;
  display: flex;
  justify-content: space-between;
}
.preset-line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 7px; }
.preset-lbl { font-size: 11px; color: var(--xb-text-muted); margin-right: 2px; }
.mini-chip {
  font-family: Consolas, monospace;
  font-size: 11px;
  border: 1px solid var(--xb-border);
  background: var(--xb-surface);
  color: var(--xb-text-secondary);
  border-radius: 5px;
  padding: 2px 8px;
  cursor: pointer;
}
.mini-chip.on { border-color: var(--xb-primary); color: var(--xb-text); background: var(--xb-primary-soft); font-weight: 600; }

.switch-box {
  height: 28px;
  border: 1px solid var(--xb-border);
  border-radius: 6px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--xb-text-secondary);
  background: var(--xb-surface);
}
.proto-cards { display: grid; gap: 9px; }
.p-card {
  display: flex;
  flex-direction: column;
  gap: 3px;
  text-align: left;
  padding: 8px 10px;
  border: 1px solid var(--xb-border);
  border-radius: 8px;
  background: var(--xb-surface);
  cursor: pointer;
  font-family: var(--xb-font);
  color: var(--xb-text);
}
.p-card.on { border-color: var(--xb-primary); background: var(--xb-primary-soft); box-shadow: inset 0 0 0 1px var(--xb-primary); }
.pt { font-size: 12px; font-weight: 600; }
.pd { font-size: 10.5px; color: var(--xb-text-secondary); }
.proto-alert :deep(.n-alert-body) { font-size: 11.5px; }
.mock-alert :deep(.n-alert-body) { font-size: 11.5px; line-height: 1.6; }
.static-hint { height: 28px; display: flex; align-items: center; font-size: 11.5px; color: var(--xb-text-muted); }
.mono { font-family: Consolas, monospace; }

.m-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.test-left { display: flex; align-items: center; gap: 9px; }
.test-msg { font-size: 11.5px; font-weight: 600; }
.test-msg.ok { color: #10b981; }
.test-msg.err { color: #d03050; }
.test-msg.testing { color: var(--xb-text-secondary); font-weight: 400; }
.footer-btns { display: flex; gap: 10px; }
</style>
