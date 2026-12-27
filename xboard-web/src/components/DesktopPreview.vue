<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ApiOutlined, CheckCircleFilled, CloseOutlined, CodeOutlined, CompressOutlined,
  DatabaseOutlined, ExpandOutlined, LeftOutlined, RightOutlined, SendOutlined,
  ThunderboltOutlined, ZoomInOutlined,
} from '@ant-design/icons-vue'
import database from '../assets/desktop/mysql-orders.png'
import terminal from '../assets/desktop/ssh-session.png'
import api from '../assets/desktop/http-client.png'
import { t } from '../locale'

type TabKey = 'comm' | 'mqtt' | 'database' | 'ssh' | 'api'
interface PreviewTab {
  key: TabKey
  label: string
  shortLabel: string
  tag?: string
  icon: unknown
  src?: string
  alt: string
}

const screens = computed<PreviewTab[]>(() => [
  {
    key: 'comm',
    label: t('通信调试', 'Serial & Modbus'),
    shortLabel: t('通信', 'Comm'),
    tag: t('新增', 'NEW'),
    icon: ApiOutlined,
    alt: t('通信调试：Modbus RTU 帧流、CRC 校验与发送组包示意', 'Comm workspace preview with Modbus RTU frames and CRC'),
  },
  {
    key: 'mqtt',
    label: t('MQTT 调试', 'MQTT'),
    shortLabel: 'MQTT',
    tag: t('新增', 'NEW'),
    icon: ThunderboltOutlined,
    alt: t('MQTT 工作台与 AI 报文解读示意', 'MQTT workspace preview with AI payload insights'),
  },
  {
    key: 'database',
    label: t('数据库', 'Database'),
    shortLabel: t('数据库', 'DB'),
    icon: DatabaseOutlined,
    src: database,
    alt: t('数据库工作台中的 MySQL 订单表、字段类型和筛选工具', 'MySQL orders workspace with schema tree and filters'),
  },
  {
    key: 'ssh',
    label: t('远程终端', 'SSH'),
    shortLabel: 'SSH',
    icon: CodeOutlined,
    src: terminal,
    alt: t('SSH 终端显示 Ubuntu 服务器的负载、磁盘和内存用量', 'Ubuntu server session over SSH'),
  },
  {
    key: 'api',
    label: t('API 调试', 'API'),
    shortLabel: 'API',
    icon: ApiOutlined,
    src: api,
    alt: t('HTTP 请求参数和响应面板', 'HTTP request builder and response panel'),
  },
])

const selected = ref(0)
const current = computed(() => screens.value[selected.value])
const viewer = ref<HTMLDialogElement>()
const zoomed = ref(false)
const topicAdded = ref(false)
let touchStart: Touch | undefined

function step(delta: number) {
  zoomed.value = false
  selected.value = (selected.value + delta + screens.value.length) % screens.value.length
}

function swipe(event: TouchEvent) {
  const start = touchStart
  touchStart = undefined
  if (!start || zoomed.value || event.touches.length) return
  const end = event.changedTouches[0]
  const dx = end.clientX - start.clientX
  if (Math.abs(dx) < 48 || Math.abs(dx) < 2 * Math.abs(end.clientY - start.clientY)) return
  event.preventDefault()
  step(dx < 0 ? 1 : -1)
}
</script>

<template>
  <div class="preview" @keydown.left.prevent="step(-1)" @keydown.right.prevent="step(1)">
    <div class="window-bar">
      <div class="window-brand">
        <span class="dot r" /><span class="dot y" /><span class="dot g" />
      </div>
      <div class="switcher" role="group" :aria-label="t('桌面端预览', 'Desktop preview')">
        <button v-for="(screen, i) in screens" :key="screen.key" type="button"
          :class="{ active: selected === i }" :aria-pressed="selected === i" @click="selected = i">
          <component :is="screen.icon" />
          <span class="label-full">{{ screen.label }}</span>
          <span class="label-short">{{ screen.shortLabel }}</span>
          <b v-if="screen.tag" class="new-tag">{{ screen.tag }}</b>
        </button>
      </div>
    </div>

    <div class="stage" :class="{ light: !!current.src }">
      <!-- 通信调试界面示意 -->
      <div v-if="current.key === 'comm'" class="comm-mock">
        <div class="conn-bar">
          <div class="conn-pills">
            <span class="conn-pill active">COM5 · 115200 8N1 <i>已连接</i></span>
            <span class="conn-pill hide-sm">Modbus RTU</span>
          </div>
          <div class="conn-actions"><span>录制</span><span>导出</span><span class="pause">暂停帧流</span></div>
        </div>
        <div class="comm-body">
          <aside class="comm-side">
            <p class="side-title">会话列表 · 4</p>
            <div class="sess active"><b>COM5</b><span>温湿度仪表</span></div>
            <div class="sess"><b>PLC-1</b><span>192.168.1.21:502</span></div>
            <div class="sess"><b>COM3</b><span>变频器</span></div>
            <div class="sess"><b>TCP-S</b><span>监听 :5020</span></div>
            <div class="side-box">
              <p>协议</p>
              <span>Modbus RTU</span><span>自动 CRC16</span>
            </div>
          </aside>
          <div class="comm-main">
            <div class="stream-head"><span>时间</span><span>方向</span><span>报文 HEX</span><span>CRC</span></div>
            <div class="stream-row"><span>14:22:01.084</span><span class="tx">TX</span><code>01 03 00 00 00 02 C4 0B</code><span class="ok">OK</span></div>
            <div class="stream-row"><span>14:22:01.108</span><span class="rx">RX</span><code>01 03 04 01 08 02 46 5A 1B</code><span class="ok">OK</span></div>
            <div class="stream-row"><span>14:22:01.612</span><span class="tx">TX</span><code>01 06 00 08 00 01 49 F2</code><span class="ok">OK</span></div>
            <div class="stream-row"><span>14:22:01.629</span><span class="rx">RX</span><code>01 06 00 08 00 01 49 F2</code><span class="ok">OK</span></div>
            <div class="parse-bar">
              <span class="parse-title">解析结果</span>
              <span>温度 <b>26.4 ℃</b></span><span>湿度 <b>58.2 %</b></span><span class="rtt">RTT 24 ms</span>
            </div>
            <div class="send-bar">
              <code>01 03 00 00 00 02</code>
              <span class="crc-chip">CRC16 自动补全</span>
              <span class="send-btn"><SendOutlined /> 发送</span>
            </div>
          </div>
        </div>
      </div>

      <!-- MQTT 界面示意 -->
      <div v-else-if="current.key === 'mqtt'" class="mqtt-mock">
        <div class="mqtt-top">
          <span class="mqtt-broker"><i />本地测试 Broker · mqtt://127.0.0.1:1883</span>
          <span class="mqtt-state">已连接</span>
        </div>
        <div class="mqtt-body">
          <aside class="mqtt-tree">
            <div class="sub-input"><code>factory/+/+/up</code><span>订阅</span></div>
            <p class="topic-group">订阅主题</p>
            <div class="topic">factory/#</div>
            <div class="topic child on">meter01/up <em>128</em></div>
            <div class="topic child">meter02/up <em>42</em></div>
            <div class="topic child">alarm/warn <em>3</em></div>
          </aside>
          <div class="mqtt-main">
            <div class="msg-meta"><b>factory/line1/meter01/up</b><span>QoS 1 · 182 B</span></div>
            <pre class="payload">{
  "deviceId": "meter01",
  "temp": 26.4,
  "hum": 58.2,
  "run": true
}</pre>
            <div class="ai-card">
              <div class="ai-head"><ThunderboltOutlined /> AI 报文解读 <span>已采样最近 30 条</span></div>
              <p class="ai-text">1 号电表上报正常，温度 26.4 ℃，近 10 分钟无异常告警，负载字段均为有效 JSON。</p>
              <div class="ai-actions">
                <button type="button" class="sub-ok" @click="topicAdded = !topicAdded">
                  <CheckCircleFilled /> {{ topicAdded ? '已添加订阅' : '确认添加建议订阅' }}
                </button>
                <span class="fill-btn">仅填入发布框</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 真实客户端截图 -->
      <button v-else class="screen" type="button" :aria-label="t('放大查看', 'Enlarge ') + current.label"
        @click="viewer?.showModal()"
        @touchstart="touchStart = $event.touches.length === 1 ? $event.touches[0] : undefined" @touchend="swipe">
        <img :src="current.src" :alt="current.alt" />
      </button>
    </div>

    <div class="caption">
      <span class="counter">{{ selected + 1 }} / {{ screens.length }}</span>
      <span class="description" aria-live="polite">{{ current.alt }}</span>
      <button v-if="current.src" type="button" class="expand" @click="viewer?.showModal()"><ExpandOutlined />{{ t('放大查看', 'Enlarge') }}</button>
      <span v-else class="mock-note">{{ t('界面示意', 'Illustrative preview') }}</span>
    </div>

    <dialog ref="viewer" :aria-label="current.label" @click.self="viewer?.close()" @close="zoomed = false">
      <div class="dialog-bar">
        <button type="button" :aria-label="t('上一张', 'Previous')" @click="step(-1)"><LeftOutlined /></button>
        <span aria-live="polite">{{ current.label }} <span class="counter">{{ selected + 1 }} / {{ screens.length }}</span></span>
        <button type="button" :aria-label="t('下一张', 'Next')" @click="step(1)"><RightOutlined /></button>
        <button type="button" class="zoom" @click="zoomed = !zoomed">
          <CompressOutlined v-if="zoomed" /><ZoomInOutlined v-else />
          {{ zoomed ? t('适应窗口', 'Fit') : t('原始尺寸', 'Actual size') }}
        </button>
        <button type="button" :aria-label="t('关闭预览', 'Close')" @click="viewer?.close()"><CloseOutlined /></button>
      </div>
      <div :key="current.src" class="detail" :class="{ zoomed }" tabindex="0"
        @touchstart="touchStart = $event.touches.length === 1 ? $event.touches[0] : undefined" @touchend="swipe">
        <img v-if="current.src" :src="current.src" :alt="current.alt" @click="zoomed = !zoomed" />
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.preview {
  border: 1px solid #244234;
  border-radius: 16px;
  background: #0e1b14;
  box-shadow: 0 30px 80px rgba(0, 0, 0, 0.42), 0 0 0 1px rgba(16, 185, 129, 0.08);
  overflow: hidden;
  color: #d7e6dc;
  min-width: 0;
}
button { font: inherit; cursor: pointer; }
.window-bar {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 12px;
  background: #111f17;
  border-bottom: 1px solid #20382b;
}
.window-brand { display: flex; gap: 6px; padding-left: 4px; flex-shrink: 0; }
.dot { width: 9px; height: 9px; border-radius: 50%; }
.dot.r { background: #ef6461; } .dot.y { background: #eab308; } .dot.g { background: #10b981; }
.switcher { display: flex; gap: 4px; overflow-x: auto; scrollbar-width: none; flex: 1; }
.switcher::-webkit-scrollbar { display: none; }
.switcher button {
  display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
  padding: 7px 11px; border: 0; border-radius: 8px; background: transparent;
  color: #9ab3a5; font-size: 12.5px; font-weight: 600;
}
.switcher button:hover { color: #e6f4ec; background: #182b20; }
.switcher button.active { color: #6ee7b7; background: rgba(16, 185, 129, 0.14); }
.new-tag { font-size: 10px; font-weight: 800; color: #fbbf24; background: rgba(251, 191, 36, 0.14); padding: 1px 5px; border-radius: 4px; }
.label-short { display: none; }

.stage { aspect-ratio: 16 / 10.4; position: relative; background: #0b1611; }
.stage.light { background: #ffffff; }
.screen { display: block; width: 100%; height: 100%; padding: 0; border: 0; background: #fff; cursor: zoom-in; }
.screen img { display: block; width: 100%; height: 100%; object-fit: contain; }

/* 通信示意 */
.comm-mock { height: 100%; display: flex; flex-direction: column; background: #0c1611; font-size: 12px; }
.conn-bar { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 14px; border-bottom: 1px solid #1b3024; background: #0f1d15; }
.conn-pills { display: flex; gap: 8px; align-items: center; min-width: 0; overflow: hidden; }
.conn-pill { padding: 4px 9px; border-radius: 6px; background: #15291e; border: 1px solid #244434; color: #cfe4d7; font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; white-space: nowrap; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.conn-pill.active { border-color: #10b98166; }
.conn-pill i { font-style: normal; color: #34d399; margin-left: 6px; font-family: var(--font); }
.conn-actions { display: flex; gap: 10px; color: #8ea99a; font-size: 11.5px; white-space: nowrap; }
.conn-actions .pause { color: #6ee7b7; }
.comm-body { flex: 1; display: grid; grid-template-columns: 168px minmax(0, 1fr); min-height: 0; }
.comm-side { border-right: 1px solid #1b3024; padding: 12px 10px; background: #0e1a13; }
.side-title { color: #6f8c7c; font-size: 11px; margin-bottom: 8px; }
.sess { padding: 7px 8px; border-radius: 7px; margin-bottom: 4px; color: #b7cec1; }
.sess b { display: block; font-size: 12px; color: #e2f1e8; }
.sess span { font-size: 11px; color: #7f9b8b; }
.sess.active { background: rgba(16, 185, 129, 0.12); border-left: 3px solid #10b981; border-radius: 0 7px 7px 0; }
.side-box { margin-top: 14px; padding: 10px 8px; border-radius: 8px; background: #13241a; display: grid; gap: 5px; font-size: 11px; color: #a7c5b4; }
.side-box p { color: #6ee7b7; margin: 0; font-weight: 600; }
.comm-main { display: flex; flex-direction: column; min-width: 0; padding: 12px 14px; gap: 8px; }
.stream-head, .stream-row { display: grid; grid-template-columns: 92px 42px minmax(0, 1fr) 40px; align-items: center; gap: 8px; font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; }
.stream-head { color: #6f8c7c; font-size: 11px; }
.stream-row { padding: 8px 10px; border-radius: 7px; background: #111f17; border: 1px solid #192e22; }
.stream-row > span:first-child { color: #769183; }
.stream-row code { color: #dcefe4; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 11.5px; }
.tx { color: #fbbf24; font-weight: 700; } .rx { color: #34d399; font-weight: 700; } .ok { color: #34d399; text-align: right; }
.parse-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding: 8px 12px; background: #12261a; border: 1px solid #1f4630; border-radius: 8px; color: #a7c5b4; margin-top: auto; }
.parse-title { color: #34d399; font-weight: 700; }
.parse-bar b { color: #ecfdf5; margin-left: 4px; }
.rtt { margin-left: auto; color: #34d399; font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; }
.send-bar { display: flex; align-items: center; gap: 10px; background: #122019; border: 1px solid #234032; border-radius: 9px; padding: 8px 10px; }
.send-bar code { color: #e2f5ea; font-size: 12px; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crc-chip { font-size: 10.5px; color: #6ee7b7; background: rgba(16,185,129,.12); padding: 3px 7px; border-radius: 5px; white-space: nowrap; }
.send-btn { display: inline-flex; align-items: center; gap: 5px; background: #10b981; color: #052014; font-weight: 700; padding: 6px 13px; border-radius: 7px; font-size: 12px; white-space: nowrap; }

/* MQTT 示意 */
.mqtt-mock { height: 100%; display: flex; flex-direction: column; background: #0c1611; font-size: 12px; }
.mqtt-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 14px; background: #0f1d15; border-bottom: 1px solid #1b3024; }
.mqtt-broker { color: #c9dfd1; font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mqtt-broker i { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: #10b981; margin-right: 8px; }
.mqtt-state { color: #34d399; font-size: 11.5px; flex-shrink: 0; }
.mqtt-body { flex: 1; display: grid; grid-template-columns: 196px minmax(0, 1fr); min-height: 0; }
.mqtt-tree { border-right: 1px solid #1b3024; padding: 12px 10px; background: #0e1a13; }
.sub-input { display: flex; align-items: center; justify-content: space-between; gap: 6px; background: #13241a; border: 1px solid #254535; border-radius: 7px; padding: 6px 8px; margin-bottom: 12px; }
.sub-input code { font-size: 10.5px; color: #cfe8d9; overflow: hidden; text-overflow: ellipsis; }
.sub-input span { font-size: 11px; color: #34d399; font-weight: 700; }
.topic-group { color: #6f8c7c; font-size: 11px; margin-bottom: 6px; }
.topic { padding: 6px 8px; border-radius: 6px; color: #b7cec1; font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; display: flex; justify-content: space-between; }
.topic.child { padding-left: 20px; }
.topic em { font-style: normal; color: #6f8c7c; font-size: 10.5px; }
.topic.on { background: rgba(16,185,129,.13); color: #6ee7b7; }
.mqtt-main { padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.msg-meta { display: flex; justify-content: space-between; gap: 10px; font-size: 11.5px; color: #7f9b8b; }
.msg-meta b { color: #d5ebe0; font-family: ui-monospace, Consolas, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.payload { margin: 0; background: #111f17; border: 1px solid #1e382a; border-radius: 8px; padding: 10px 12px; color: #9ee7c7; font-size: 11.5px; line-height: 1.55; overflow: hidden; }
.ai-card { margin-top: auto; background: linear-gradient(135deg, #102c1e, #0f2118); border: 1px solid #21553a; border-radius: 10px; padding: 10px 12px; }
.ai-head { display: flex; align-items: center; gap: 6px; color: #6ee7b7; font-weight: 700; font-size: 12px; }
.ai-head span { margin-left: auto; font-weight: 400; color: #7fa591; font-size: 10.5px; }
.ai-text { color: #cfe6d9; margin: 6px 0 8px; font-size: 11.5px; line-height: 1.5; }
.ai-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.sub-ok { display: inline-flex; align-items: center; gap: 5px; border: 0; border-radius: 6px; padding: 5px 10px; background: #10b981; color: #042015; font-weight: 700; font-size: 11px; }
.fill-btn { font-size: 11px; color: #a7c5b4; border: 1px solid #2c4d3b; padding: 4px 9px; border-radius: 6px; }

.caption { display: flex; align-items: center; gap: 12px; padding: 10px 14px; background: #111f17; border-top: 1px solid #20382b; font-size: 12px; }
.counter { color: #6f8c7c; font-variant-numeric: tabular-nums; white-space: nowrap; }
.description { color: #9ab3a5; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.expand { display: inline-flex; align-items: center; gap: 5px; border: 0; background: rgba(16,185,129,.13); color: #6ee7b7; padding: 5px 10px; border-radius: 6px; font-weight: 600; font-size: 12px; }
.mock-note { color: #6f8c7c; font-size: 11px; white-space: nowrap; }

dialog { margin: auto; width: min(96vw, 140dvh, 1800px); max-width: 96vw; max-height: 96dvh; border: none; border-radius: 14px; padding: 0; background: #0e1b14; color: #e2f1e8; }
dialog::backdrop { background: rgba(4, 14, 9, 0.78); backdrop-filter: blur(4px); }
.dialog-bar { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #20382b; font-weight: 600; font-size: 13px; }
.dialog-bar button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-width: 32px; height: 32px; padding: 0 8px; border: 0; border-radius: 7px; background: #182b20; color: #cfe4d7; }
.dialog-bar .zoom { margin-left: auto; color: #6ee7b7; }
.detail { overflow: auto; max-height: calc(96dvh - 56px); background: #fff; }
.detail img { display: block; width: 100%; max-height: calc(96dvh - 56px); object-fit: contain; cursor: zoom-in; }
.detail.zoomed img { width: auto; max-width: none; max-height: none; cursor: zoom-out; margin: auto; }

@media (max-width: 760px) {
  .window-brand { display: none; }
  .window-bar { padding: 8px; }
  .switcher button { padding: 7px 10px; font-size: 12px; }
  .label-full { display: none; }
  .label-short { display: inline; }
  .stage { aspect-ratio: auto; }
  .comm-mock, .mqtt-mock { min-height: 320px; }
  .comm-side, .mqtt-tree { display: none; }
  .comm-body, .mqtt-body { grid-template-columns: minmax(0, 1fr); }
  .conn-actions { display: none; }
  .stream-head { display: none; }
  .stream-row { grid-template-columns: 32px minmax(0, 1fr) 32px; }
  .stream-row > span:first-child { display: none; }
  .crc-chip { display: none; }
  .rtt { display: none; }
  .payload { font-size: 10.5px; }
  .caption { gap: 8px; padding: 9px 11px; }
  .description { font-size: 11px; }
}
</style>
