<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import {
  ApiOutlined, ArrowRightOutlined, ArrowUpOutlined, CheckCircleFilled, CloudServerOutlined, CodeOutlined,
  CopyOutlined, DatabaseOutlined, DownloadOutlined, GithubOutlined, LockOutlined,
  SafetyCertificateOutlined, ThunderboltOutlined,
} from '@ant-design/icons-vue'
import DesktopPreview from '../components/DesktopPreview.vue'
import mysqlShot from '../assets/desktop/mysql-orders.png'
import { t } from '../locale'
import { BRAND } from '../brand'
import { ensureSiteRelease, useSiteRelease } from '../siteRelease'

const { catalog, winInstaller, winMsi, version } = useSiteRelease()
const macChip = ref<'apple' | 'intel'>('apple')
const currentOs = ref<'mac' | 'windows' | null>(null)
const openFaq = ref(0)
const copied = ref<'sha' | 'git' | null>(null)
const showTop = ref(false)

function onScroll() {
  showTop.value = window.scrollY > 800
}

function backToTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

const macBuild = computed(() => catalog.value?.downloads.mac?.[macChip.value] || null)
const hasAnyMac = computed(() => !!(catalog.value?.downloads.mac?.apple || catalog.value?.downloads.mac?.intel))

const baseCapabilities = computed(() => [
  { title: t('数据库工作台', 'Database workspace'), desc: t('MySQL、MariaDB、SQLite、PostgreSQL、SQL Server、Oracle、MongoDB 查询与数据浏览。', 'Browse and query MySQL, MariaDB, SQLite, PostgreSQL, SQL Server, Oracle and MongoDB.') },
  { title: 'Redis 键空间', desc: t('多库切换、键值读写、TTL 管理与命令执行。', 'Switch DBs, edit keys, manage TTLs and run commands.') },
  { title: 'SSH / SFTP / 隧道', desc: t('完整终端、远程文件上传下载与端口转发。', 'PTY terminal, SFTP transfers and SSH tunnels.') },
  { title: 'API 测试与工具箱', desc: t('HTTP 请求调试、本地软件服务安装与效率工具。', 'HTTP debugging, local service catalog and utilities.') },
])

const enhancedCapabilities = computed(() => [
  { tag: t('新增', 'NEW'), title: t('通信调试（串口 / 网口 / Modbus）', 'Serial / TCP / UDP & Modbus'), desc: t('四种通道 + Modbus RTU/TCP 组包解析、寄存器视图、指令库与录制回放。', '4 channels, Modbus RTU/TCP framing, register view, command library and replay.') },
  { tag: t('新增', 'NEW'), title: t('MQTT 工作台 + AI 副驾', 'MQTT workspace + AI copilot'), desc: t('TCP / WebSocket Broker、通配符订阅、单条消息解读与订阅建议。', 'TCP/WebSocket brokers, wildcard topics, per-message AI insights.') },
  { tag: t('增强', 'PLUS'), title: t('远程 Node 部署与运维', 'Remote Node deploy & ops'), desc: t('后台安装日志轮询、启停与存活探测、实时部署日志与防火墙面板。', 'Background install logs, start/stop checks and firewall panel.') },
  { tag: t('增强', 'PLUS'), title: t('连接管理与快捷切换', 'Connection organizer & Ctrl+K'), desc: t('自定义分组、置顶、环境色标签与全局 Ctrl+K 快速连接。', 'Custom groups, pinning, color tags and global Ctrl+K launcher.') },
])

const registerGrid = [
  { addr: '40001', name: t('温度', 'Temp'), hex: '0x0108', val: '26.4 ℃', hot: true },
  { addr: '40002', name: t('湿度', 'Hum'), hex: '0x0246', val: '58.2 %', hot: false },
  { addr: '40003', name: t('电压', 'Volt'), hex: '0x008F', val: '220.1 V', hot: false },
  { addr: '40004', name: t('电流', 'Curr'), hex: '0x000E', val: '14.2 A', hot: true },
  { addr: '40005', name: t('功率', 'Power'), hex: '0x0C1E', val: '3102 W', hot: false },
  { addr: '40006', name: t('频率', 'Freq'), hex: '0x01F4', val: '50.0 Hz', hot: false },
  { addr: '40007', name: t('转速', 'RPM'), hex: '0x0598', val: '1432', hot: true },
  { addr: '40008', name: t('状态', 'State'), hex: '0x0001', val: 'RUN', hot: false },
]

const protocolGroups = computed(() => [
  { group: t('本分支新增', 'Added in this fork'), hot: true, items: ['Serial 串口', 'TCP Client / Server', 'UDP', 'Modbus RTU', 'Modbus TCP', 'MQTT / WebSocket'] },
  { group: t('上游基础能力', 'From upstream'), hot: false, items: ['MySQL', 'MariaDB', 'SQLite', 'PostgreSQL', 'SQL Server', 'Oracle', 'MongoDB', 'Redis', 'SSH / SFTP', 'HTTP / API'] },
])

const faqs = computed(() => [
  {
    q: t('和官方版（xboard.com.cn）是什么关系？', 'How is this related to the official Xboard site?'),
    a: t('本站是基于上游开源代码的独立增强分支，重点强化通信调试、MQTT 与远程运维场景；版本号独立演进，不跟随上游 2.x 版本。客户端下载与本站更新均使用本分支自己的发布服务。', 'This site is an independent enhanced fork of the open-source Xboard codebase, focused on serial/Modbus, MQTT and remote operations. Versions evolve independently of upstream 2.x.'),
  },
  {
    q: t('我的连接配置和报文数据会上传吗？', 'Are my connections or frames uploaded?'),
    a: t('默认保存在本机。云端同步需要你主动开启并设置独立同步口令；AI 功能只在你主动调用时，向你配置的模型服务商发送对应上下文，并使用你自己的 API Key。', 'Settings stay local by default. Cloud sync requires explicit opt-in and a separate sync passphrase. AI requests go to your chosen provider with your own API key.'),
  },
  {
    q: t('AI 会替我自动发布 MQTT 消息或执行危险操作吗？', 'Will AI publish MQTT messages automatically?'),
    a: t('不会自动发布。AI 生成的发布负载仅填入发布框，由你确认后手动发送；AI 建议的订阅过滤器也需要弹窗确认后才会添加。', 'No. AI-drafted payloads only fill the publish box for you to send manually, and suggested subscriptions require confirmation.'),
  },
  {
    q: t('为什么许可证显示 MITNC-1.0，而不是标准 MIT？', 'Why is the license MITNC-1.0 instead of standard MIT?'),
    a: t('项目许可证为 MIT + NO CLAUDE License（SPDX: LicenseRef-MITNC-1.0），限制 Anthropic 及其关联方使用，对其他个人与组织的复制、修改、分发保持宽松授权。本分支保留原版权声明，衍生分发继续遵守相同条款。', 'Xboard uses MIT + NO CLAUDE (LicenseRef-MITNC-1.0), which restricts use by Anthropic and its affiliates while granting broad rights to others. Forks must preserve the license and notices.'),
  },
  {
    q: t('下载后 Windows 提示 SmartScreen 风险？', 'Why does Windows SmartScreen warn on download?'),
    a: t('当前安装包未配置商业代码签名证书，Windows 可能提示未知发布者。你可以核对本页提供的 SHA-256 校验值，或直接从 GitHub 公开源码自行构建。', 'Current installers are not signed with a commercial certificate. Verify the SHA-256 checksum shown here or build from the public source code.'),
  },
])

async function copyText(text: string, kind: 'sha' | 'git') {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    document.body.removeChild(ta)
  }
  copied.value = kind
  window.setTimeout(() => { if (copied.value === kind) copied.value = null }, 1800)
}

function onKey(e: KeyboardEvent) {
  const tag = (e.target as HTMLElement | null)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA') return
  if (e.key.toLowerCase() === 'd') document.getElementById('download')?.scrollIntoView({ behavior: 'smooth' })
}

onMounted(async () => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('scroll', onScroll, { passive: true })
  const ua = navigator.userAgent
  if (/Windows/i.test(ua)) currentOs.value = 'windows'
  else if (/Macintosh/i.test(ua)) currentOs.value = 'mac'
  await ensureSiteRelease()
  const mac = catalog.value?.downloads.mac
  if (mac && !mac[macChip.value]) {
    macChip.value = mac.apple ? 'apple' : 'intel'
  }
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('scroll', onScroll)
})
</script>

<template>
  <main class="home">
    <!-- Hero -->
    <section class="hero">
      <div class="hero-wrap">
        <div class="hero-copy">
          <div class="origin-pill">
            <span class="pulse-dot" />
            {{ t('基于程序员 Mars 开源 Xboard 持续演进', 'Evolving from open-source Xboard by Mars') }}
          </div>
          <h1>
            {{ t('从设备报文', 'From device frames') }}<br />
            <em>{{ t('到云端服务器', 'to cloud servers') }}</em><br />
            {{ t('一个窗口调通全链路', 'in one workspace.') }}
          </h1>
          <p class="hero-lead">
            {{ t('在开源 Xboard 强大的数据库、终端与 API 底座之上，新增串口 / 网口 / Modbus 通信调试、MQTT 工作台与 AI 报文解读，并把远程部署与连接管理做得更顺手。', 'Built on open-source Xboard’s database, terminal and API foundation — adding serial, TCP/UDP and Modbus debugging, an MQTT workspace with AI insights, and smoother remote deployment.') }}
          </p>
          <div class="cta-row">
            <a class="btn-primary" :href="winInstaller ? winInstaller.url : '#download'">
              <DownloadOutlined /> {{ t('下载 Windows 版', 'Download for Windows') }} v{{ version }}
            </a>
            <a class="btn-outline" href="#features">{{ t('了解新增功能', 'Explore new features') }} <ArrowRightOutlined /></a>
          </div>
          <div class="hero-links">
            <a :href="BRAND.github" target="_blank" rel="noopener noreferrer"><GithubOutlined /> GitHub 源码</a>
            <span>{{ t('Windows 10 / 11', 'Windows 10 / 11') }}</span>
            <span>{{ t('连接默认仅存本地', 'Local-first storage') }}</span>
            <span>{{ t('BYOK 自带 Key', 'Bring your own key') }}</span>
          </div>
        </div>
        <div class="hero-preview">
          <DesktopPreview />
        </div>
      </div>

      <div class="flow-wrap">
        <div class="flow-card">
          <div class="flow-step">
            <b>01</b>
            <div><strong>{{ t('现场设备接入', 'Connect field devices') }}</strong><span>{{ t('串口 / TCP / UDP · Modbus RTU 与 TCP', 'Serial, TCP, UDP · Modbus RTU & TCP') }}</span></div>
          </div>
          <div class="flow-arrow">→</div>
          <div class="flow-step">
            <b>02</b>
            <div><strong>{{ t('MQTT 汇聚与 AI 解读', 'MQTT & AI insights') }}</strong><span>{{ t('主题订阅、JSON 解析、AI 建议过滤器', 'Topic tree, JSON payloads & AI filters') }}</span></div>
          </div>
          <div class="flow-arrow">→</div>
          <div class="flow-step">
            <b>03</b>
            <div><strong>{{ t('服务端部署与排障', 'Deploy & troubleshoot servers') }}</strong><span>{{ t('Node 部署启停、日志排错与数据库核查', 'Node deploy, live logs & database checks') }}</span></div>
          </div>
        </div>
      </div>
    </section>

    <!-- 继承与新增对照 -->
    <section id="features" class="section compare-section">
      <div class="wrap-wide">
        <div class="sec-head">
          <span class="kicker">UPSTREAM + FORK</span>
          <h2>{{ t('保留上游成熟底座，把物联与现场调试做深', 'Keep the proven foundation. Go deeper on field debugging.') }}</h2>
          <p>{{ t('不是推倒重来：继承开源 Xboard 稳定的数据库与服务器底座，把精力放在现场工程师每天都要用的通信链路上。', 'Built on what already works, adding the protocols and workflows field engineers use every day.') }}</p>
        </div>
        <div class="compare-grid">
          <article class="compare-card base">
            <div class="cc-head">
              <div class="cc-icon base-icon"><DatabaseOutlined /></div>
              <div>
                <span class="cc-tag muted">{{ t('上游开源底座', 'Upstream foundation') }}</span>
                <h3>{{ t('继承自上游 Xboard', 'Inherited from Xboard') }}</h3>
              </div>
            </div>
            <ul class="cc-list">
              <li v-for="item in baseCapabilities" :key="item.title">
                <CheckCircleFilled class="tick base-tick" />
                <div><b>{{ item.title }}</b><p>{{ item.desc }}</p></div>
              </li>
            </ul>
          </article>
          <article class="compare-card fork">
            <div class="cc-head">
              <div class="cc-icon fork-icon"><ThunderboltOutlined /></div>
              <div>
                <span class="cc-tag hot">{{ t('seazt 增强分支', 'seazt enhanced fork') }}</span>
                <h3>{{ t('本分支新增与重点增强', 'Added & enhanced in this fork') }}</h3>
              </div>
            </div>
            <ul class="cc-list">
              <li v-for="item in enhancedCapabilities" :key="item.title">
                <span class="mini-badge" :class="{ plus: item.tag !== 'NEW' && item.tag !== '新增' }">{{ item.tag }}</span>
                <div><b>{{ item.title }}</b><p>{{ item.desc }}</p></div>
              </li>
            </ul>
          </article>
        </div>
      </div>
    </section>

    <!-- MQTT + AI 专区 -->
    <section id="mqtt" class="section mqtt-section">
      <div class="wrap-wide">
        <div class="mqtt-banner">
          <div class="mqtt-copy">
            <span class="kicker green">MQTT WORKSPACE + AI</span>
            <h2>{{ t('不只收发消息，', 'More than pub/sub —') }}<br />{{ t('让 AI 帮你看懂每一条上报', 'understand every payload with AI') }}</h2>
            <p>{{ t('支持 TCP 与 WebSocket 连接 Broker，主题树与通配符订阅清晰管理；选中一条消息就能让 AI 解读字段含义、给出订阅过滤建议。', 'Connect over TCP or WebSockets, organize wildcard subscriptions in a topic tree, and ask AI to explain any message payload or suggest topic filters.') }}</p>
            <div class="mqtt-points">
              <div><b>{{ t('单条消息「AI 解读」', 'Per-message AI insights') }}</b><span>{{ t('自动带入最近 30 条采样上下文（不含密码），一键发送给模型。', 'Samples up to 30 recent non-sensitive messages as context.') }}</span></div>
              <div><b>{{ t('AI 生成发布负载', 'AI-drafted payloads') }}</b><span>{{ t('只「填入发布框」，由你检查后手动点击发布。', 'Fills the publish box only — you decide when to publish.') }}</span></div>
              <div><b>{{ t('推荐订阅过滤器', 'Suggested topic filters') }}</b><span>{{ t('弹窗确认后执行订阅，重复订阅自动跳过。', 'Executed only after your confirmation; duplicates skipped.') }}</span></div>
            </div>
            <div class="safety-row">
              <span><LockOutlined /> {{ t('绝不自动发布', 'Never auto-publishes') }}</span>
              <span><SafetyCertificateOutlined /> {{ t('订阅先确认', 'Confirm before subscribing') }}</span>
              <span><LockOutlined /> {{ t('上下文不含密码', 'Passwords excluded from context') }}</span>
            </div>
          </div>
          <div class="mqtt-demo-card">
            <div class="md-top"><span class="live-dot" /> factory/line1/+/up <b>QoS 1</b></div>
            <pre class="md-json">{
  "deviceId": "meter-01",
  "temp": 26.4,
  "pressure": 0.62,
  "status": "ok"
}</pre>
            <div class="md-ai">
              <div class="md-ai-title"><ThunderboltOutlined /> {{ t('AI 解读建议', 'AI suggestion') }}</div>
              <p>{{ t('检测到 3 台电表上报 JSON 结构一致。若只关注告警，可订阅 factory/+/alarm 减少 80% 无关消息。', '3 meters share this schema. Subscribe to factory/+/alarm to cut noise by ~80%.') }}</p>
              <div class="md-block">
                <span>factory/+/alarm</span>
                <span class="md-confirm">{{ t('确认后订阅', 'Confirm to subscribe') }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 通信调试专区 -->
    <section id="iot" class="section comm-section">
      <div class="wrap-wide">
        <div class="comm-grid">
          <div class="comm-copy">
            <span class="kicker">SERIAL · TCP · UDP · MODBUS</span>
            <h2>{{ t('从串口仪表到 Modbus 网关，', 'From serial meters to Modbus gateways,') }}<br />{{ t('报文收发一站搞定', 'one tool for frames') }}</h2>
            <p>{{ t('不用再在串口助手、Modbus Poll 和十六进制计算器之间来回切换。', 'Stop switching between serial assistants, Modbus pollers and hex calculators.') }}</p>
            <ul class="comm-list">
              <li><ApiOutlined /><div><b>{{ t('四种通信通道', 'Four transport modes') }}</b><span>{{ t('串口（波特率/校验位可配）、TCP Client、TCP Server 多客户端、UDP。', 'Serial (baud/parity config), TCP Client, TCP Server multi-client and UDP.') }}</span></div></li>
              <li><CodeOutlined /><div><b>{{ t('Modbus 自动组帧与解析', 'Modbus framing & parsing') }}</b><span>{{ t('协议选 raw / Modbus RTU / Modbus TCP，自动补 CRC16、封装 MBAP。', 'Raw, Modbus RTU and Modbus TCP protocols with auto CRC16 and MBAP headers.') }}</span></div></li>
              <li><DatabaseOutlined /><div><b>{{ t('寄存器值视图与指令库', 'Register view & command library') }}</b><span>{{ t('8 列寄存器大格子实时换算与变化高亮，内置常用读写和模拟异常帧指令。', 'Live register values with change highlights, plus a reusable command library.') }}</span></div></li>
              <li><CloudServerOutlined /><div><b>{{ t('RTT 统计与录制回放', 'RTT metrics & record/replay') }}</b><span>{{ t('请求应答自动配对计算真实耗时，会话可导出 JSONL 回放复现现场问题。', 'Request-response pairing with RTT stats, plus JSONL export and replay.') }}</span></div></li>
            </ul>
          </div>
          <div class="reg-panel">
            <div class="reg-head">
              <span>寄存器视图 · Modbus RTU</span>
              <div class="reg-tabs"><b>数值视图</b><span>原始帧</span></div>
            </div>
            <div class="reg-grid">
              <div v-for="cell in registerGrid" :key="cell.addr" class="reg-cell" :class="{ hot: cell.hot }">
                <span class="reg-addr">{{ cell.addr }}</span>
                <b class="reg-val">{{ cell.val }}</b>
                <span class="reg-meta">{{ cell.name }} · {{ cell.hex }}</span>
              </div>
            </div>
            <div class="reg-foot">
              <span><i class="legend-dot" />{{ t('数值较上次变化', 'Value changed since last poll') }}</span>
              <span>RTT avg <b>23.8 ms</b> · 超时 0%</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 基础能力与远程运维 Bento -->
    <section id="ops" class="section ops-section">
      <div class="wrap-wide">
        <div class="sec-head">
          <span class="kicker">FULL-STACK WORKBENCH</span>
          <h2>{{ t('调试完设备，顺手把数据库和服务器也管了', 'After the device check, handle databases and servers too') }}</h2>
        </div>
        <div class="bento">
          <article class="bento-card bento-db">
            <div class="bento-copy">
              <span class="b-tag">{{ t('上游核心能力', 'Core workspace') }}</span>
              <h3>{{ t('多引擎数据库工作台', 'Multi-engine database workspace') }}</h3>
              <p>{{ t('库表树、SQL 补全、执行计划、结果导出，以及 Redis 键管理都在同一侧栏。', 'Schema tree, SQL completion, execution plans, data export and Redis management in one sidebar.') }}</p>
            </div>
            <img :src="mysqlShot" :alt="t('数据库工作台真实截图', 'Database workspace screenshot')" loading="lazy" />
          </article>
          <article class="bento-card bento-deploy">
            <div class="bento-copy">
              <span class="b-tag new">{{ t('本分支重点打磨', 'Fork highlight') }}</span>
              <h3>{{ t('远程网站与 Node 部署更可靠', 'More reliable remote Node deployment') }}</h3>
              <p>{{ t('修复了远端部署常见卡点，服务真启动才算成功，行内就能停止/启动和看日志。', 'Fixed the common deployment traps: verified readiness, inline start/stop and live logs.') }}</p>
            </div>
            <div class="deploy-list">
              <div class="dp-row"><span class="dot-ok" /><div><b>api-server</b><span>Node.js · :8080</span></div><em class="running">{{ t('运行中', 'Running') }}</em><div class="dp-ops"><span>{{ t('停止', 'Stop') }}</span><span>{{ t('日志', 'Logs') }}</span></div></div>
              <div class="dp-row"><span class="dot-ok" /><div><b>collector-worker</b><span>Node.js · PM2 / 后台</span></div><em class="running">{{ t('运行中', 'Running') }}</em><div class="dp-ops"><span>{{ t('停止', 'Stop') }}</span><span>{{ t('日志', 'Logs') }}</span></div></div>
              <div class="dp-log"><p><i>[stdout]</i> server listening on 0.0.0.0:8080</p><p><i>[xb]</i> 端口监听检测通过 · 返回 XB_APP_OK</p></div>
            </div>
          </article>
          <article class="bento-card bento-small">
            <div class="b-icon"><CodeOutlined /></div>
            <h3><kbd>Ctrl</kbd> + <kbd>K</kbd> {{ t('快速连接', 'Quick switch') }}</h3>
            <p>{{ t('自定义分组、连接置顶、环境色标签与全局快切弹窗，连接再多也不乱。', 'Custom groups, pinned favorites, environment color tags and global quick switch.') }}</p>
          </article>
          <article class="bento-card bento-small">
            <div class="b-icon"><SafetyCertificateOutlined /></div>
            <h3>{{ t('防火墙与远程运维面板', 'Firewall & ops panels') }}</h3>
            <p>{{ t('新增防火墙面板，配合 SSH/SFTP、Docker、端口转发与内网穿透集中管理服务器。', 'New firewall panel alongside SSH/SFTP, Docker, port forwarding and intranet tunnels.') }}</p>
          </article>
        </div>

        <div class="proto-block">
          <div v-for="group in protocolGroups" :key="group.group" class="proto-line">
            <span class="proto-label" :class="{ hot: group.hot }">{{ group.group }}</span>
            <div class="proto-pills">
              <span v-for="p in group.items" :key="p" :class="{ hot: group.hot }">{{ p }}</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 开源说明 -->
    <section id="opensource" class="section os-section">
      <div class="wrap-wide">
        <div class="os-card">
          <div class="os-head">
            <span class="os-badge"><GithubOutlined /> OPEN SOURCE & ATTRIBUTION</span>
            <h2>{{ t('站在开源之上，认真致谢与回馈', 'Built on open source — with clear credit and attribution') }}</h2>
            <p>{{ t('本软件基于程序员 Mars 及 Xboard 项目贡献者发布的开源 Xboard 二次开发。原项目的基础架构与核心能力归功于原作者及社区贡献者；本网站所提供的版本由 seazt 独立维护与发布，并非原作者官方发行版。', 'This software is derived from open-source Xboard by developer Mars and its contributors. Core architecture and original capabilities belong to the original author and community; releases on this site are maintained independently by seazt and are not official upstream releases.') }}</p>
          </div>
          <div class="os-links">
            <a :href="BRAND.upstreamGithub" target="_blank" rel="noopener noreferrer" class="os-link">
              <span>{{ t('上游开源项目', 'Upstream project') }}</span>
              <b>github.com/mars-factory/Xboard</b>
              <em>{{ t('原项目官网：xboard.com.cn', 'Upstream site: xboard.com.cn') }} ↗</em>
            </a>
            <a :href="BRAND.github" target="_blank" rel="noopener noreferrer" class="os-link primary">
              <span>{{ t('本分支源码仓库', 'This fork on GitHub') }}</span>
              <b>github.com/seazt/Xboard</b>
              <em>{{ t('维护者 seazt · 源码与构建说明 ↗', 'Maintained by seazt · Source & build docs ↗') }}</em>
            </a>
            <a :href="BRAND.licenseUrl" target="_blank" rel="noopener noreferrer" class="os-link">
              <span>{{ t('许可证', 'License') }}</span>
              <b>MITNC-1.0</b>
              <em>{{ t('MIT + NO CLAUDE（非标准 MIT）↗', 'MIT + NO CLAUDE (non-standard) ↗') }}</em>
            </a>
          </div>
          <p class="os-note">
            {{ t('合规说明：衍生作品与再分发需保留版权声明与许可证全文，并继续遵守 NO CLAUDE 排除条款（限制 Anthropic 及其关联方使用，对其他个人与组织的复制、修改、分发保持宽松授权）。具体权利义务以 LICENSE 全文为准。', 'Notice: redistributions and derivative works must retain copyright and license notices and continue to comply with the NO CLAUDE exclusion. The LICENSE text governs.') }}
          </p>
        </div>
      </div>
    </section>

    <!-- 下载 -->
    <section id="download" class="section download-section">
      <div class="wrap-wide">
        <div class="sec-head">
          <span class="kicker">DOWNLOAD</span>
          <h2>{{ t('下载 Xboard 增强分支', 'Download Xboard enhanced fork') }}</h2>
          <p>{{ t('当前主要提供 Windows 10/11 安装包；安装包与版本列表由本分支自己的发布服务提供。', 'Windows 10/11 installers served by this fork’s release service.') }}</p>
        </div>
        <div class="dl-grid">
          <article class="dl-main" :class="{ current: currentOs === 'windows' }">
            <div class="dl-top">
              <div>
                <span class="dl-tag">{{ t('推荐下载', 'Recommended') }}</span>
                <h3>Windows</h3>
                <p>Windows 10 / 11 · x64 · NSIS 安装版</p>
              </div>
              <span class="dl-ver">v{{ version }}</span>
            </div>
            <p class="dl-meta" v-if="winInstaller">
              {{ winInstaller.filename }} · {{ winInstaller.sizeLabel }}
              <span v-if="winInstaller.forceUpdate" class="force-tag">{{ t('含重要修复，建议升级', 'Important fixes') }}</span>
            </p>
            <p class="dl-meta" v-else>{{ t('版本号以最新发布为准，可前往历史版本或 GitHub 查看。', 'See release history or GitHub for available packages.') }}</p>
            <a v-if="winInstaller" :href="winInstaller.url" class="dl-primary">
              <DownloadOutlined /> {{ t('立即下载安装版', 'Download installer') }} v{{ winInstaller.version }}
            </a>
            <div v-else class="dl-placeholder">{{ t('暂未读取到 Windows 安装包，请前往历史版本页查看', 'Installer list unavailable — check release history') }}</div>
            <div class="dl-secondary-row">
              <a v-if="winMsi" :href="winMsi.url" class="dl-sub-btn">下载 MSI 包（{{ winMsi.sizeLabel }}）</a>
              <router-link to="/releases" class="dl-sub-btn">{{ t('历史版本', 'Older releases') }}</router-link>
            </div>
            <div class="sha-row" v-if="winInstaller?.sha256">
              <div class="sha-text"><b>SHA-256</b><code>{{ winInstaller.sha256.slice(0, 22) }}…{{ winInstaller.sha256.slice(-10) }}</code></div>
              <button type="button" class="sha-copy" @click="copyText(winInstaller.sha256!, 'sha')">
                <CopyOutlined /> {{ copied === 'sha' ? t('已复制', 'Copied') : t('复制完整值', 'Copy full') }}
              </button>
            </div>
            <div class="smartscreen-note">
              <SafetyCertificateOutlined />
              <span>{{ t('未配置商业代码签名证书，Windows SmartScreen 可能提示未知发布者，属预期现象。', 'Not signed with a commercial certificate; SmartScreen may show an unknown publisher notice.') }}</span>
            </div>
          </article>

          <article class="dl-side">
            <div class="mac-card">
              <h3>macOS</h3>
              <p v-if="macBuild">{{ t('当前版本', 'Version') }} v{{ macBuild.version }} · {{ macBuild.sizeLabel }}</p>
              <p v-else>{{ t('暂未提供预编译安装包。你可以按仓库说明在 macOS 上自行构建。', 'Prebuilt macOS packages are not published yet. You can build from source.') }}</p>
              <div v-if="hasAnyMac" class="os-tabs">
                <button type="button" :class="{ active: macChip === 'apple' }" @click="macChip = 'apple'">Apple</button>
                <button type="button" :class="{ active: macChip === 'intel' }" @click="macChip = 'intel'">Intel</button>
              </div>
              <a v-if="macBuild" :href="macBuild.url" class="dl-ghost">{{ t('下载 macOS 版', 'Download for macOS') }}</a>
              <a v-else :href="BRAND.github" target="_blank" rel="noopener noreferrer" class="dl-ghost">{{ t('查看源码构建说明', 'Build from source') }}</a>
            </div>
            <div class="source-card">
              <h3>{{ t('从源码构建', 'Build from source') }}</h3>
              <p>{{ t('公开源码托管在 GitHub，Tauri 2 + Vue 3 + Rust 技术栈。', 'Public repository: Tauri 2, Vue 3 and Rust.') }}</p>
              <div class="git-cmd">
                <code>git clone {{ BRAND.github }}.git</code>
                <button type="button" :aria-label="t('复制命令', 'Copy command')" @click="copyText('git clone ' + BRAND.github + '.git', 'git')">
                  <CopyOutlined v-if="copied !== 'git'" /><span v-else>{{ t('已复制', 'Copied!') }}</span>
                </button>
              </div>
            </div>
          </article>
        </div>
        <p class="release-note">{{ t('找不到对应安装包？', 'Can’t find your package?') }} <router-link to="/releases">{{ t('前往历史版本页', 'Browse release history') }}</router-link> · <a :href="BRAND.githubIssues" target="_blank" rel="noopener noreferrer">GitHub Issues</a></p>
      </div>
    </section>

    <!-- FAQ -->
    <section class="section faq-section">
      <div class="wrap-narrow">
        <div class="sec-head">
          <h2>{{ t('常见问题', 'Frequently asked questions') }}</h2>
          <p>{{ t('关于版本来源、数据安全与使用边界，先在这里说清楚。', 'Clear answers about versions, privacy and safety.') }}</p>
        </div>
        <div class="faq-box">
          <div v-for="(item, i) in faqs" :key="item.q" class="faq-row">
            <button type="button" :aria-expanded="openFaq === i" @click="openFaq = openFaq === i ? -1 : i">
              <span>{{ item.q }}</span>
              <b>{{ openFaq === i ? '−' : '+' }}</b>
            </button>
            <div v-if="openFaq === i" class="faq-body">{{ item.a }}</div>
          </div>
        </div>
        <div class="faq-more">
          <span>{{ t('还有其他问题或建议？', 'Still have questions?') }}</span>
          <router-link to="/feedback">{{ t('提交问题反馈', 'Send feedback') }} →</router-link>
          <a :href="BRAND.githubIssues" target="_blank" rel="noopener noreferrer">GitHub Issues →</a>
        </div>
      </div>
    </section>

    <button v-if="showTop" type="button" class="back-top" :aria-label="t('回到顶部', 'Back to top')" title="回到顶部" @click="backToTop">
      <ArrowUpOutlined />
    </button>
  </main>
</template>

<style scoped>
.home { background: #ffffff; position: relative; z-index: 1; color: #122019; }
.wrap-wide { width: min(1200px, calc(100% - 48px)); margin: 0 auto; }
.wrap-narrow { width: min(880px, calc(100% - 48px)); margin: 0 auto; }
.section { padding: 96px 0; scroll-margin-top: 64px; }
.kicker { display: inline-block; font-size: 12px; font-weight: 800; letter-spacing: 0.14em; color: #0b8a52; margin-bottom: 14px; }
.kicker.green { color: #34d399; }
.sec-head { text-align: center; max-width: 820px; margin: 0 auto 48px; }
.sec-head h2 { font-size: clamp(26px, 3.3vw, 40px); line-height: 1.25; letter-spacing: -0.03em; font-weight: 800; margin-bottom: 14px; }
.sec-head p { color: #5c6f64; font-size: 16px; }

/* Hero */
.hero {
  position: relative; overflow: hidden; color: #eaf6ef;
  background:
    radial-gradient(900px 520px at 82% 12%, rgba(16, 185, 129, 0.16), transparent 65%),
    radial-gradient(700px 420px at 8% 5%, rgba(16, 185, 129, 0.1), transparent 60%),
    #0b1611;
  padding: 64px 0 0;
}
.hero-wrap { width: min(1260px, calc(100% - 48px)); margin: 0 auto; display: grid; grid-template-columns: minmax(0, 0.88fr) minmax(0, 1.12fr); gap: 44px; align-items: center; }
.hero-copy, .hero-preview { min-width: 0; }
.origin-pill { display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px; border-radius: 999px; background: rgba(16, 185, 129, 0.1); border: 1px solid rgba(16, 185, 129, 0.28); color: #6ee7b7; font-size: 12.5px; font-weight: 600; margin-bottom: 22px; }
.pulse-dot { width: 7px; height: 7px; border-radius: 50%; background: #34d399; box-shadow: 0 0 0 4px rgba(52, 211, 153, 0.15); }
.hero h1 { font-size: clamp(32px, 3.6vw, 50px); line-height: 1.2; letter-spacing: -0.035em; font-weight: 800; color: #f3fbf6; }
.hero h1 em { font-style: normal; color: #34d399; }
.hero-lead { margin-top: 20px; color: #a9c3b3; font-size: 15.5px; line-height: 1.75; max-width: 540px; }
.cta-row { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 28px; }
.btn-primary, .btn-outline { display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 48px; padding: 0 22px; border-radius: 11px; font-weight: 700; font-size: 15px; transition: transform .15s, background .15s; }
.btn-primary { background: #10b981; color: #042015; box-shadow: 0 10px 26px rgba(16, 185, 129, 0.24); }
.btn-primary:hover { background: #34d399; transform: translateY(-1px); }
.btn-outline { border: 1px solid rgba(255, 255, 255, 0.18); background: rgba(255, 255, 255, 0.04); color: #e6f5ed; }
.btn-outline:hover { background: rgba(255, 255, 255, 0.09); }
.hero-links { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 18px; margin-top: 20px; font-size: 12.5px; color: #89a495; }
.hero-links a { color: #b8d4c4; font-weight: 600; display: inline-flex; align-items: center; gap: 5px; }
.hero-links a:hover { color: #6ee7b7; }

.flow-wrap { width: min(1200px, calc(100% - 48px)); margin: 52px auto 0; padding-bottom: 34px; }
.flow-card { display: flex; align-items: stretch; justify-content: space-between; gap: 14px; background: rgba(17, 32, 24, 0.82); border: 1px solid rgba(52, 211, 153, 0.18); border-radius: 16px; padding: 20px 24px; backdrop-filter: blur(8px); }
.flow-step { display: flex; align-items: center; gap: 14px; flex: 1; }
.flow-step > b { font-size: 22px; font-weight: 800; color: rgba(52, 211, 153, 0.45); font-family: ui-monospace, Consolas, monospace; }
.flow-step strong { display: block; font-size: 14.5px; color: #eaf6ef; }
.flow-step span { display: block; font-size: 12px; color: #88a696; margin-top: 3px; }
.flow-arrow { color: rgba(52, 211, 153, 0.4); font-size: 20px; align-self: center; }

/* 对照 */
.compare-section { background: #f5f8f6; }
.compare-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; }
.compare-card { min-width: 0; }
.compare-card { background: #fff; border: 1px solid #dfe9e3; border-radius: 20px; padding: 30px; box-shadow: 0 10px 30px rgba(15, 40, 25, 0.04); }
.compare-card.fork { border-color: #a7e5c9; box-shadow: 0 14px 36px rgba(16, 185, 129, 0.08); }
.cc-head { display: flex; align-items: center; gap: 14px; margin-bottom: 22px; }
.cc-icon { width: 46px; height: 46px; border-radius: 12px; display: grid; place-items: center; font-size: 22px; }
.base-icon { background: #f1f5f3; color: #4b6255; }
.fork-icon { background: #e6f9f0; color: #059669; }
.cc-tag { font-size: 12px; font-weight: 700; }
.cc-tag.muted { color: #6f8478; } .cc-tag.hot { color: #059669; }
.cc-head h3 { font-size: 20px; font-weight: 800; margin-top: 2px; }
.cc-list { list-style: none; display: grid; gap: 16px; }
.cc-list li { display: flex; align-items: flex-start; gap: 12px; }
.cc-list b { font-size: 14.5px; color: #17281f; }
.cc-list p { color: #63756a; font-size: 13px; margin-top: 3px; line-height: 1.55; }
.tick { font-size: 18px; margin-top: 2px; flex-shrink: 0; }
.base-tick { color: #95aa9d; }
.mini-badge { font-size: 10.5px; font-weight: 800; padding: 3px 7px; border-radius: 6px; background: #e6f9f0; color: #059669; min-width: 38px; text-align: center; margin-top: 1px; flex-shrink: 0; }
.mini-badge.plus { background: #e8f0fe; color: #2563eb; }

/* MQTT 横幅 */
.mqtt-section { background: #f5f8f6; padding-top: 8px; }
.mqtt-banner { background: linear-gradient(135deg, #0d1f16 0%, #123121 60%, #0e2419 100%); border-radius: 24px; padding: 52px; color: #eaf6ef; display: grid; grid-template-columns: minmax(0, 1.12fr) minmax(0, 0.88fr); gap: 48px; align-items: center; position: relative; overflow: hidden; }
.mqtt-banner::after { content: ''; position: absolute; right: -120px; top: -120px; width: 360px; height: 360px; background: radial-gradient(circle, rgba(16,185,129,.18), transparent 70%); pointer-events: none; }
.mqtt-copy h2 { font-size: clamp(26px, 3vw, 36px); line-height: 1.28; letter-spacing: -0.025em; margin-bottom: 16px; }
.mqtt-copy > p { color: #a6c4b2; font-size: 15px; line-height: 1.75; }
.mqtt-points { display: grid; gap: 14px; margin: 26px 0; }
.mqtt-points div { padding-left: 14px; border-left: 3px solid rgba(52, 211, 153, 0.5); }
.mqtt-points b { display: block; font-size: 14.5px; color: #e8f7ef; }
.mqtt-points span { display: block; font-size: 13px; color: #93b39f; margin-top: 2px; }
.safety-row { display: flex; flex-wrap: wrap; gap: 10px; }
.safety-row span { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: #6ee7b7; background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.25); padding: 5px 10px; border-radius: 999px; }
.mqtt-demo-card { background: rgba(8, 19, 13, 0.72); border: 1px solid rgba(52, 211, 153, 0.2); border-radius: 18px; padding: 20px; position: relative; z-index: 1; }
.md-top { display: flex; align-items: center; gap: 8px; font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; color: #cfe9db; margin-bottom: 12px; }
.md-top b { margin-left: auto; color: #6ee7b7; font-size: 11px; font-weight: 600; }
.live-dot { width: 8px; height: 8px; border-radius: 50%; background: #10b981; }
.md-json { margin: 0; background: #0f2218; border: 1px solid #1d3b2b; border-radius: 12px; padding: 16px; font-size: 13px; line-height: 1.65; color: #9ee7c7; overflow-x: auto; }
.md-ai { margin-top: 14px; background: #132d20; border: 1px solid #24573c; border-radius: 12px; padding: 14px; }
.md-ai-title { color: #6ee7b7; font-weight: 700; font-size: 13px; display: flex; align-items: center; gap: 6px; }
.md-ai p { color: #c8e2d2; font-size: 13px; line-height: 1.6; margin: 8px 0 12px; }
.md-block { display: flex; align-items: center; justify-content: space-between; gap: 10px; background: #0c1e15; border-radius: 8px; padding: 8px 12px; font-family: ui-monospace, Consolas, monospace; font-size: 12px; color: #d9f5e7; }
.md-confirm { color: #34d399; font-family: var(--font); font-weight: 700; white-space: nowrap; }

/* 通信专区 */
.comm-section { background: #ffffff; }
.comm-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 56px; align-items: center; }
.comm-copy, .reg-panel { min-width: 0; }
.comm-copy h2 { font-size: clamp(26px, 3vw, 36px); line-height: 1.28; letter-spacing: -0.03em; margin-bottom: 12px; }
.comm-copy > p { color: #63756a; font-size: 15px; margin-bottom: 24px; }
.comm-list { list-style: none; display: grid; gap: 20px; }
.comm-list li { display: flex; align-items: flex-start; gap: 14px; }
.comm-list li > :first-child { width: 40px; height: 40px; border-radius: 10px; background: #ecf9f2; color: #059669; display: grid; place-items: center; font-size: 19px; flex-shrink: 0; }
.comm-list b { display: block; font-size: 15.5px; color: #16261d; }
.comm-list span { display: block; font-size: 13.5px; color: #63756a; margin-top: 3px; }
.reg-panel { background: #0d1912; border-radius: 20px; padding: 22px; color: #d9efe3; box-shadow: 0 24px 56px rgba(11, 22, 17, 0.14); }
.reg-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; font-weight: 600; margin-bottom: 16px; }
.reg-tabs { display: flex; gap: 4px; background: #14251b; border-radius: 8px; padding: 3px; font-size: 11.5px; }
.reg-tabs b { background: #10b981; color: #042015; padding: 4px 10px; border-radius: 6px; font-weight: 700; }
.reg-tabs span { color: #89a495; padding: 4px 10px; }
.reg-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
.reg-cell { background: #13231a; border: 1px solid #1f3a2b; border-radius: 11px; padding: 12px 10px; display: flex; flex-direction: column; gap: 5px; transition: border-color .2s; }
.reg-cell.hot { border-color: #10b98188; background: #143022; }
.reg-addr { font-family: ui-monospace, Consolas, monospace; font-size: 10.5px; color: #7fa591; }
.reg-val { font-size: 16px; font-weight: 800; color: #ecfdf5; white-space: nowrap; }
.reg-cell.hot .reg-val { color: #6ee7b7; }
.reg-meta { font-size: 10px; color: #7fa591; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.reg-foot { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; margin-top: 16px; font-size: 11.5px; color: #89a495; }
.reg-foot b { color: #34d399; }
.legend-dot { display: inline-block; width: 8px; height: 8px; border-radius: 2px; background: #10b981; margin-right: 6px; }

/* Bento */
.ops-section { background: #f5f8f6; }
.bento { display: grid; grid-template-columns: 1.25fr 1fr; gap: 22px; }
.bento-card { background: #fff; border: 1px solid #dfe9e3; border-radius: 20px; padding: 28px; overflow: hidden; }
.b-tag { display: inline-block; font-size: 11.5px; font-weight: 700; color: #0b8a52; background: #e8f8ef; padding: 3px 9px; border-radius: 999px; margin-bottom: 10px; }
.b-tag.new { color: #92400e; background: #fef3c7; }
.bento-copy h3 { font-size: 21px; font-weight: 800; margin-bottom: 8px; }
.bento-copy p { color: #63756a; font-size: 14px; }
.bento-db img { display: block; width: 100%; border-radius: 12px; border: 1px solid #e3ece6; margin-top: 20px; box-shadow: 0 12px 24px rgba(0,0,0,.06); }
.deploy-list { margin-top: 22px; display: grid; gap: 10px; }
.dp-row { display: flex; align-items: center; gap: 10px; padding: 11px 12px; border: 1px solid #e5eee9; border-radius: 11px; background: #fbfdfc; }
.dot-ok { width: 8px; height: 8px; border-radius: 50%; background: #10b981; flex-shrink: 0; }
.dp-row b { display: block; font-size: 13px; color: #1b2f23; }
.dp-row span { font-size: 11px; color: #7b8f83; }
.dp-row > div:nth-child(2) { flex: 1; min-width: 0; }
.running { font-style: normal; font-size: 11.5px; color: #059669; font-weight: 700; }
.dp-ops { display: flex; gap: 6px; }
.dp-ops span { font-size: 11px; font-weight: 600; color: #1b2f23; border: 1px solid #d8e6dd; background: #fff; border-radius: 6px; padding: 3px 8px; }
.dp-log { background: #111827; color: #e6edf3; border-radius: 10px; padding: 10px 12px; font-family: ui-monospace, Consolas, monospace; font-size: 11px; line-height: 1.7; }
.dp-log i { font-style: normal; color: #34d399; }
.bento-small { grid-column: span 1; }
.bento { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.bento-card { min-width: 0; }
.bento-db, .bento-deploy { grid-column: span 1; }
.b-icon { width: 42px; height: 42px; border-radius: 11px; background: #ecf9f2; color: #059669; display: grid; place-items: center; font-size: 20px; margin-bottom: 14px; }
.bento-small h3 { font-size: 18px; font-weight: 800; margin-bottom: 8px; }
.bento-small p { color: #63756a; font-size: 13.5px; }
kbd { font-family: ui-monospace, Consolas, monospace; font-size: 12px; background: #f1f5f3; border: 1px solid #d5e2da; border-bottom-width: 2px; border-radius: 5px; padding: 1px 6px; }

.proto-block { margin-top: 28px; background: #fff; border: 1px solid #dfe9e3; border-radius: 16px; padding: 18px 22px; display: grid; gap: 12px; }
.proto-line { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
.proto-label { font-size: 12px; font-weight: 700; color: #6b7f73; min-width: 76px; }
.proto-label.hot { color: #059669; }
.proto-pills { display: flex; flex-wrap: wrap; gap: 8px; }
.proto-pills span { font-size: 12.5px; font-weight: 600; padding: 4px 11px; border-radius: 8px; background: #f4f7f5; color: #3d5246; border: 1px solid #e6efe9; }
.proto-pills span.hot { background: #ecf9f2; color: #047857; border-color: #c5eed9; }

/* 开源说明 */
.os-section { background: #ffffff; padding-bottom: 24px; }
.os-card { background: linear-gradient(145deg, #0b1611, #12291d); border-radius: 24px; padding: 52px; color: #eaf6ef; }
.os-badge { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 800; letter-spacing: 0.1em; color: #6ee7b7; margin-bottom: 16px; }
.os-head h2 { font-size: clamp(26px, 3vw, 36px); letter-spacing: -0.025em; margin-bottom: 16px; }
.os-head p { color: #b3cfc0; font-size: 15px; line-height: 1.8; max-width: 1020px; }
.os-links { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin: 30px 0 22px; }
.os-link { display: flex; flex-direction: column; gap: 6px; background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 14px; padding: 20px; transition: background .15s, border-color .15s; min-width: 0; }
.os-link:hover, .os-link.primary { background: rgba(16, 185, 129, 0.09); border-color: rgba(52, 211, 153, 0.35); }
.os-link span { font-size: 12px; color: #8fb3a0; }
.os-link b { font-size: 16px; color: #ecfdf5; overflow-wrap: anywhere; }
.os-link em { font-style: normal; font-size: 12px; color: #6ee7b7; }
.os-note { color: #8fb3a0; font-size: 12.5px; line-height: 1.75; border-top: 1px solid rgba(255, 255, 255, 0.08); padding-top: 18px; }

/* 下载 */
.download-section { background: #ffffff; padding-top: 48px; }
.dl-grid { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 22px; max-width: 1060px; margin: 0 auto; }
.dl-main, .mac-card, .source-card { background: #fff; border: 1px solid #dfe9e3; border-radius: 20px; padding: 28px; box-shadow: 0 10px 30px rgba(15, 40, 25, 0.04); }
.dl-main { border: 2px solid #10b981; background: linear-gradient(180deg, #f4fcf8 0%, #ffffff 45%); display: flex; flex-direction: column; }
.dl-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.dl-tag { display: inline-block; font-size: 11.5px; font-weight: 700; color: #047857; background: #e6f9f0; padding: 3px 9px; border-radius: 999px; margin-bottom: 8px; }
.dl-main h3 { font-size: 28px; font-weight: 800; }
.dl-top p { color: #63756a; font-size: 13.5px; margin-top: 4px; }
.dl-ver { font-size: 22px; font-weight: 800; color: #059669; font-family: ui-monospace, Consolas, monospace; }
.dl-meta { color: #5c6f64; font-size: 13px; margin: 18px 0; word-break: break-all; }
.force-tag { display: inline-block; margin-left: 8px; font-size: 11px; font-weight: 700; color: #b45309; background: #fef3c7; border-radius: 999px; padding: 2px 8px; }
.dl-primary { display: flex; align-items: center; justify-content: center; gap: 8px; height: 50px; border-radius: 12px; background: #10b981; color: #042015; font-weight: 800; font-size: 15.5px; box-shadow: 0 10px 24px rgba(16, 185, 129, 0.2); }
.dl-primary:hover { background: #0da573; }
.dl-placeholder { text-align: center; padding: 14px; background: #f3f6f4; color: #7b8f83; border-radius: 12px; font-size: 13px; }
.dl-secondary-row { display: flex; gap: 10px; margin-top: 10px; }
.dl-sub-btn { flex: 1; text-align: center; padding: 10px; border: 1px solid #d8e6dd; border-radius: 10px; font-size: 13px; font-weight: 600; color: #234133; background: #fff; }
.dl-sub-btn:hover { border-color: #10b981; color: #059669; }
.sha-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 18px; padding: 10px 12px; border-radius: 10px; background: #f4f7f5; }
.sha-text { min-width: 0; }
.sha-text b { display: block; font-size: 11px; color: #6b7f73; }
.sha-text code { font-size: 12px; color: #234133; }
.sha-copy { display: inline-flex; align-items: center; gap: 5px; border: 1px solid #cfe3d6; background: #fff; color: #047857; font-size: 12px; font-weight: 700; padding: 6px 10px; border-radius: 8px; cursor: pointer; white-space: nowrap; }
.smartscreen-note { display: flex; align-items: flex-start; gap: 8px; margin-top: auto; padding-top: 16px; font-size: 12px; color: #6b7f73; line-height: 1.6; }
.smartscreen-note :first-child { color: #059669; margin-top: 3px; flex-shrink: 0; }
.dl-side { display: grid; gap: 18px; }
.mac-card, .source-card { padding: 22px 24px; }
.mac-card h3, .source-card h3 { font-size: 19px; font-weight: 800; margin-bottom: 6px; }
.mac-card p, .source-card p { color: #63756a; font-size: 13.5px; margin-bottom: 14px; }
.os-tabs { display: inline-flex; background: #f1f5f3; border-radius: 8px; padding: 3px; margin-bottom: 12px; }
.os-tabs button { border: 0; background: transparent; padding: 4px 12px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; color: #5c6f64; }
.os-tabs button.active { background: #fff; color: #059669; box-shadow: 0 1px 4px rgba(0,0,0,.08); }
.dl-ghost { display: flex; align-items: center; justify-content: center; height: 42px; border: 1px solid #cfded5; border-radius: 10px; font-weight: 700; font-size: 13.5px; color: #234133; }
.dl-ghost:hover { border-color: #10b981; color: #059669; }
.git-cmd { display: flex; align-items: center; justify-content: space-between; gap: 8px; background: #0f1d15; border-radius: 10px; padding: 10px 12px; }
.git-cmd code { color: #9ee7c7; font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.git-cmd button { border: 0; background: rgba(16, 185, 129, 0.16); color: #6ee7b7; border-radius: 6px; padding: 4px 8px; font-size: 11px; font-weight: 700; cursor: pointer; flex-shrink: 0; }
.release-note { text-align: center; color: #63756a; font-size: 13.5px; margin-top: 24px; }
.release-note a { color: #059669; font-weight: 700; }

/* FAQ */
.faq-section { background: #f5f8f6; padding-top: 72px; }
.faq-box { background: #fff; border: 1px solid #dfe9e3; border-radius: 18px; overflow: hidden; }
.faq-row + .faq-row { border-top: 1px solid #e8f0eb; }
.faq-row button { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 16px; text-align: left; background: transparent; border: 0; padding: 20px 24px; font-weight: 700; font-size: 15px; color: #16261d; cursor: pointer; }
.faq-row button b { font-size: 20px; color: #059669; font-weight: 500; flex-shrink: 0; }
.faq-body { padding: 0 24px 20px; color: #5c6f64; font-size: 14px; line-height: 1.75; }
.faq-more { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 10px 22px; margin-top: 24px; color: #5c6f64; font-size: 14px; }
.faq-more a { color: #059669; font-weight: 700; }
.back-top {
  position: fixed; right: 24px; bottom: 26px; z-index: 35;
  width: 44px; height: 44px; border-radius: 50%; border: 1px solid #1f6a48;
  background: #0f2419; color: #6ee7b7; font-size: 18px;
  display: grid; place-items: center; cursor: pointer;
  box-shadow: 0 10px 26px rgba(11, 22, 17, 0.24);
}
.back-top:hover { background: #10b981; color: #042015; border-color: #10b981; }

.compare-card, .bento-card, .dl-main, .mac-card, .source-card { transition: transform .2s ease, box-shadow .2s ease; }
.compare-card:hover, .bento-card:hover { transform: translateY(-3px); box-shadow: 0 18px 40px rgba(15, 40, 25, 0.08); }
@media (prefers-reduced-motion: reduce) {
  .compare-card, .bento-card, .dl-main, .mac-card, .source-card { transition: none; }
  .compare-card:hover, .bento-card:hover { transform: none; }
}
button:focus-visible, a:focus-visible { outline: 2px solid #10b981; outline-offset: 3px; }

@media (max-width: 1080px) {
  .hero-wrap { grid-template-columns: minmax(0, 1fr); gap: 34px; }
  .hero-copy { max-width: 720px; margin: 0 auto; width: 100%; }
  .mqtt-banner, .comm-grid { grid-template-columns: minmax(0, 1fr); gap: 32px; padding: 36px 28px; }
  .mqtt-banner { padding: 36px; }
}
@media (max-width: 820px) {
  .section { padding: 64px 0; }
  .wrap-wide, .wrap-narrow, .hero-wrap, .flow-wrap { width: calc(100% - 32px); }
  .hero { padding-top: 40px; }
  .flow-card { flex-direction: column; padding: 18px; }
  .flow-arrow { transform: rotate(90deg); align-self: flex-start; margin-left: 12px; line-height: 1; }
  .compare-grid, .bento, .dl-grid, .os-links { grid-template-columns: minmax(0, 1fr); }
  .bento-db, .bento-deploy { grid-column: span 1; }
  .mqtt-banner { padding: 28px 20px; border-radius: 18px; }
  .os-card { padding: 28px 20px; border-radius: 18px; }
  .comm-grid { gap: 28px; }
  .reg-grid { grid-template-columns: repeat(2, 1fr); }
  .dp-ops { display: none; }
  .dl-main, .compare-card, .bento-card { padding: 22px 18px; }
  .faq-row button { padding: 18px; font-size: 14px; }
  .faq-body { padding: 0 18px 18px; font-size: 13.5px; }
}
@media (max-width: 480px) {
  .cta-row .btn-primary, .cta-row .btn-outline { width: 100%; }
  .hero h1 { font-size: 32px; }
  .dl-secondary-row { flex-direction: column; }
  .sha-row { flex-direction: column; align-items: stretch; }
  .sha-copy { align-self: flex-end; }
}
</style>
