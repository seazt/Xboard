import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.dirname(fileURLToPath(import.meta.url))

const icon = (name, size = 18, color = 'currentColor') => {
  const paths = {
    bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" fill="currentColor" stroke="none"/>',
    download: '<path d="M12 3v12m0 0l-4.5-4.5M12 15l4.5-4.5M4 20h16"/>',
    github: '<path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12 12 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    check: '<path d="M20 6L9 17l-5-5"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/>',
    chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    radio: '<circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.5 5.5a9 9 0 0 0 0 13M18.5 5.5a9 9 0 0 1 0 13"/>',
    spark: '<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6z"/>',
    server: '<rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01"/>',
    db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    terminal: '<path d="M4 17l6-5-6-5M12 19h8"/>',
    send: '<path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex:none">${paths[name] || paths.bolt}</svg>`
}

const baseCss = `
:root{--green:#10b981;--green-d:#059669;--mint:#34d399;--ink:#0d1914;--text:#122019;--muted:#5b6b62;--line:#dfe8e3;--bg:#f5f8f6;--amber:#f59e0b}
*{box-sizing:border-box;margin:0;padding:0}
html,body{font-family:"Microsoft YaHei","PingFang SC","Segoe UI",sans-serif;color:var(--text);-webkit-font-smoothing:antialiased}
body{overflow:hidden}
.mono{font-family:Consolas,"Cascadia Mono",monospace}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border-radius:10px;font-weight:700;font-size:14px;padding:0 20px;height:46px}
.btn-green{background:#10b981;color:#052115;box-shadow:0 8px 26px rgba(16,185,129,.24)}
a{text-decoration:none;color:inherit}
.wrap{width:1280px;margin:0 auto}
.badge-new{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:6px;background:#fef3c7;color:#b45309;font-size:11px;font-weight:800;letter-spacing:.03em}
.badge-enhance{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:6px;background:#e0f2fe;color:#0369a1;font-size:11px;font-weight:800}
.tag{display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:99px;font-size:12px;font-weight:600}
.win{border:1px solid rgba(255,255,255,.12);border-radius:14px;overflow:hidden;background:#fff;color:var(--text);box-shadow:0 30px 80px rgba(0,0,0,.42),0 0 0 1px rgba(16,185,129,.15)}
.win-bar{height:38px;background:#f8faf9;border-bottom:1px solid #e7eeea;display:flex;align-items:center;gap:8px;padding:0 13px;font-size:11px;color:#4f6057}
.dot{width:9px;height:9px;border-radius:50%;display:inline-block}
.win-nav{height:40px;border-bottom:1px solid #edf2ef;display:flex;align-items:center;padding:0 14px;gap:20px;font-size:11px;color:#596b61;background:#fff}
.win-nav .active{color:#059669;font-weight:800;position:relative}
.win-nav .active:after{content:"";position:absolute;left:0;right:0;bottom:-13px;height:2px;background:#10b981}
`

const commWindow = (compact = false) => `
<div class="win" style="width:100%">
  <div class="win-bar">
    <span class="dot" style="background:#fb7185"></span><span class="dot" style="background:#fbbf24"></span><span class="dot" style="background:#34d399"></span>
    <span style="margin-left:8px;font-weight:700;color:#1f2d26">Xboard 1.3.4 — 通信调试</span>
    <span style="margin-left:auto;color:#16a34a;font-weight:700">● 本地运行</span>
  </div>
  <div class="win-nav">
    <span>首页</span><span>运维</span><span>开发</span><span style="color:#059669;font-weight:800">调试 ▾</span><span>软件服务</span><span>工具箱</span>
    <span style="margin-left:auto;color:#7b8a81">⌘K 快速连接</span>
  </div>
  <div style="display:grid;grid-template-columns:186px 1fr;height:${compact ? '360px' : '416px'};font-size:11.5px">
    <div style="background:#fafcfb;border-right:1px solid #e8f0ec;padding:12px 10px">
      <div style="display:flex;align-items:center;gap:6px;background:#fff;border:1px solid #e2ebe6;border-radius:7px;padding:6px 8px;color:#8a9890;margin-bottom:10px">${icon('search',13)} 搜索连接</div>
      <div style="display:flex;gap:5px;margin-bottom:12px"><span style="background:#e7f8f0;color:#059669;padding:3px 8px;border-radius:5px;font-weight:700">全部 6</span><span style="color:#6b7c72;padding:3px 6px">串口</span><span style="color:#6b7c72;padding:3px 6px">网口</span></div>
      <div style="color:#8a9890;font-size:10px;margin:6px 4px">现场仪表</div>
      <div style="background:#e8f8ef;border:1px solid #b8ecd0;border-radius:8px;padding:9px 9px;margin-bottom:6px">
        <div style="display:flex;align-items:center;gap:6px;font-weight:700;color:#065f46"><span style="width:7px;height:7px;border-radius:50%;background:#10b981"></span>温控器 COM5</div>
        <div class="mono" style="font-size:10px;color:#5f7b6d;margin-top:5px">115200 · 8N1 · Modbus RTU</div>
      </div>
      <div style="padding:9px;border-radius:8px;margin-bottom:4px">
        <div style="display:flex;justify-content:space-between;font-weight:600;color:#2c3b33"><span>PLC 网关</span><span style="font-size:9px;background:#ecfdf5;color:#059669;padding:1px 5px;border-radius:4px">TCP</span></div>
        <div class="mono" style="font-size:10px;color:#839188;margin-top:5px">192.168.1.20:502</div>
      </div>
      <div style="padding:9px;border-radius:8px">
        <div style="display:flex;justify-content:space-between;font-weight:600;color:#2c3b33"><span>场站采集监听</span><span style="font-size:9px;background:#eff6ff;color:#2563eb;padding:1px 5px;border-radius:4px">TCP-S</span></div>
        <div class="mono" style="font-size:10px;color:#839188;margin-top:5px">0.0.0.0:8800</div>
      </div>
      <div style="margin-top:12px;color:#8a9890;font-size:10px;padding:0 4px">分组、置顶、环境色标记</div>
    </div>
    <div style="display:flex;flex-direction:column;background:#fff">
      <div style="padding:9px 13px;border-bottom:1px solid #edf2ef;display:flex;align-items:center;gap:8px">
        <span style="font-weight:800;color:#1f2d26">温控器 COM5</span>
        <span class="mono" style="background:#f1f5f3;padding:3px 8px;border-radius:5px;color:#475569;font-size:10.5px">COM5 · 115200 8N1</span>
        <span style="color:#059669;font-weight:700;font-size:11px">Modbus RTU</span>
        <span style="margin-left:auto;color:#64748b;font-size:10.5px">RTT 12ms</span>
      </div>
      <div style="padding:7px 13px;border-bottom:1px solid #f1f5f3;display:flex;gap:16px;color:#64748b;font-size:11px">
        <span style="color:#059669;font-weight:800;border-bottom:2px solid #10b981;padding-bottom:5px">帧流 (128)</span><span>寄存器视图</span><span>指令库</span><span>录制 ▾</span>
        <span style="margin-left:auto;display:flex;gap:6px"><i style="font-style:normal;background:#fef2f2;color:#dc2626;padding:1px 6px;border-radius:4px;font-size:10px">● TX 41</i><i style="font-style:normal;background:#ecfdf5;color:#059669;padding:1px 6px;border-radius:4px;font-size:10px">● RX 87</i></span>
      </div>
      <div class="mono" style="padding:10px 13px;font-size:11px;line-height:1.85;color:#334155;flex:1">
        <div><span style="color:#94a3b8">14:32:01.104</span> <b style="color:#2563eb">TX</b> 01 03 00 00 00 04 44 09 <span style="color:#059669;font-family:Microsoft YaHei">✓ CRC</span></div>
        <div><span style="color:#94a3b8">14:32:01.131</span> <b style="color:#059669">RX</b> 01 03 08 00 FA 00 B4 00 64 00 01 3A B1</div>
        <div style="background:#f0fdf4;border-left:3px solid #10b981;padding:3px 8px;margin:4px 0;font-family:Microsoft YaHei;color:#166534;font-size:11px">解析：功能码 03 · 4 个保持寄存器 · 温度 25.0℃ / 湿度 18.0℃ / 状态 正常</div>
        <div><span style="color:#94a3b8">14:32:02.205</span> <b style="color:#2563eb">TX</b> 01 06 00 01 00 64 D8 22</div>
        <div><span style="color:#94a3b8">14:32:02.219</span> <b style="color:#059669">RX</b> 01 06 00 01 00 64 D8 22 <span style="color:#059669">回显一致</span></div>
      </div>
      <div style="padding:9px 12px;border-top:1px solid #edf2ef;background:#fafcfb;display:flex;gap:8px;align-items:center">
        <span class="mono" style="border:1px solid #dfe8e3;background:#fff;border-radius:6px;padding:6px 10px;color:#475569;font-size:10.5px;flex:1">HEX &nbsp;03 00 00 00 04</span>
        <span style="color:#059669;font-size:10.5px;font-weight:700">自动补 CRC16 ✓</span>
        <span style="background:#10b981;color:#fff;font-weight:700;padding:6px 13px;border-radius:6px;font-size:11px">发送</span>
      </div>
    </div>
  </div>
</div>`

const mqttMock = () => `
<div style="border-radius:14px;border:1px solid #dce8e2;background:#fff;overflow:hidden;box-shadow:0 16px 42px rgba(15,40,28,.08);font-size:11.5px">
  <div style="height:36px;background:#f8fbf9;border-bottom:1px solid #e7efeb;display:flex;align-items:center;gap:7px;padding:0 12px;color:#52635a">
    <span class="dot" style="background:#fb7185"></span><span class="dot" style="background:#fbbf24"></span><span class="dot" style="background:#34d399"></span>
    <b style="margin-left:6px;color:#1f2d26">MQTT 调试</b><span style="margin-left:8px;color:#059669;font-weight:700">● 已连接 broker.local:1883</span>
    <span style="margin-left:auto;color:#8a9890">订阅 3 · 最近 30 条上下文</span>
  </div>
  <div style="display:grid;grid-template-columns:168px 1fr 198px;height:318px">
    <div style="background:#fafcfb;border-right:1px solid #edf2ef;padding:10px 9px">
      <div style="color:#7b8a81;font-size:10px;font-weight:700;margin-bottom:8px">订阅主题树</div>
      <div style="color:#334155;line-height:2.05">
        <div>▼ <b style="color:#059669">factory</b></div>
        <div style="padding-left:12px">▼ workshop/01</div>
        <div style="padding-left:22px;background:#e8f8ef;color:#065f46;border-radius:5px;font-weight:700">temp</div>
        <div style="padding-left:22px;color:#475569">pressure</div>
        <div style="padding-left:12px;color:#475569">alarm/+</div>
      </div>
      <div style="margin-top:12px;padding:7px;background:#ecfdf5;border:1px solid #bbf7d0;border-radius:7px;color:#047857;font-size:10.5px"># 通配符已订阅</div>
    </div>
    <div style="padding:10px 12px;display:flex;flex-direction:column">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><b>factory/workshop/01/temp</b><span style="color:#059669;font-size:10px">14:32:08 · QoS 1</span></div>
      <div class="mono" style="background:#0f1f18;color:#d1fae5;border-radius:9px;padding:11px;font-size:11px;line-height:1.75;flex:1;white-space:pre">{
  "device": "TH-01",
  "temp": 25.6,
  "humi": 48.2,
  "ts": 1798258328
}</div>
      <div style="margin-top:9px;border:1px dashed #cbd5e1;border-radius:8px;padding:8px;color:#64748b;font-size:10.5px">发布负载：AI 生成后仅填入此处，手动点击发送</div>
    </div>
    <div style="background:#fbfdfc;border-left:1px solid #edf2ef;padding:10px">
      <div style="display:flex;align-items:center;gap:5px;font-weight:800;color:#065f46;margin-bottom:8px">${icon('spark',14,'#10b981')} AI 助手 · MQTT</div>
      <div style="background:#eef7f2;border-radius:9px;padding:8px;color:#334155;line-height:1.55;font-size:10.5px">推荐订阅过滤器（确认后添加）：</div>
      <div class="mono" style="background:#f1f5f3;border-radius:7px;padding:7px;margin:7px 0;color:#0f172a;font-size:10.5px">factory/+/temp<br>factory/+/alarm</div>
      <div style="background:#10b981;color:#fff;text-align:center;border-radius:7px;padding:6px;font-weight:700;font-size:10.5px">确认并添加订阅</div>
      <div style="color:#8a9890;font-size:10px;margin-top:8px;line-height:1.5">重复订阅自动跳过<br>不含密码等敏感信息</div>
    </div>
  </div>
</div>`

// ---------------- Board 1: Hero ----------------
const flowStrip = `
<div style="position:absolute;left:0;right:0;bottom:116px">
  <div class="wrap" style="display:grid;grid-template-columns:repeat(3,1fr);gap:16px">
    <div style="display:flex;align-items:center;gap:14px;background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:16px 20px">
      <div style="width:38px;height:38px;border-radius:10px;background:rgba(16,185,129,.14);display:flex;align-items:center;justify-content:center;color:#6ee7b7">${icon('chip',20,'#6ee7b7')}</div>
      <div><div style="font-size:13.5px;font-weight:800;color:#e9f5ee">1. 现场设备接入</div><div style="font-size:12px;color:#91a89b;margin-top:4px">串口 / TCP / Modbus 采集仪表与 PLC 数据</div></div>
    </div>
    <div style="display:flex;align-items:center;gap:14px;background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:16px 20px">
      <div style="width:38px;height:38px;border-radius:10px;background:rgba(16,185,129,.14);display:flex;align-items:center;justify-content:center;color:#6ee7b7">${icon('radio',20,'#6ee7b7')}</div>
      <div><div style="font-size:13.5px;font-weight:800;color:#e9f5ee">2. MQTT 汇聚与 AI 解读</div><div style="font-size:12px;color:#91a89b;margin-top:4px">订阅消息流，AI 结合上下文解释异常字段</div></div>
    </div>
    <div style="display:flex;align-items:center;gap:14px;background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:16px 20px">
      <div style="width:38px;height:38px;border-radius:10px;background:rgba(16,185,129,.14);display:flex;align-items:center;justify-content:center;color:#6ee7b7">${icon('server',20,'#6ee7b7')}</div>
      <div><div style="font-size:13.5px;font-weight:800;color:#e9f5ee">3. 服务端部署与排障</div><div style="font-size:12px;color:#91a89b;margin-top:4px">部署 Node 服务、查数据库、看 SSH 日志一站完成</div></div>
    </div>
  </div>
</div>`
const board1 = `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss}
body{width:1440px;height:1080px;background:#0b1611;color:#f5faf7}
.bg{position:relative;height:1080px;background:radial-gradient(900px 520px at 78% 22%,rgba(16,185,129,.16),transparent 65%),radial-gradient(700px 460px at 12% 8%,rgba(52,211,153,.10),transparent 60%),#0b1611;overflow:hidden}
.grid-overlay{position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,.03) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.03) 1px,transparent 1px);background-size:44px 44px;mask-image:radial-gradient(circle at 50% 30%,black,transparent 78%)}
.topbar{position:relative;height:78px;display:flex;align-items:center;border-bottom:1px solid rgba(255,255,255,.07)}
.brand{display:flex;align-items:center;gap:10px;font-size:22px;font-weight:900;letter-spacing:-.4px}
.brand-logo{width:34px;height:34px;border-radius:9px;background:#10b981;display:flex;align-items:center;justify-content:center;color:#062016}
.branch-tag{font-size:11px;font-weight:700;color:#6ee7b7;background:rgba(16,185,129,.12);border:1px solid rgba(52,211,153,.28);padding:3px 8px;border-radius:6px;margin-left:2px}
.nav{display:flex;align-items:center;gap:32px;margin-left:56px;color:#c4d1ca;font-size:14px;font-weight:600}
.nav a:hover{color:#fff}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border-radius:10px;font-weight:700;font-size:14px;padding:0 20px;height:46px}
.btn-green{background:#10b981;color:#052115;box-shadow:0 8px 26px rgba(16,185,129,.28)}
.btn-outline{border:1px solid rgba(255,255,255,.18);color:#e5efe9;background:rgba(255,255,255,.03)}
.hero{position:relative;padding-top:64px;display:grid;grid-template-columns:520px 1fr;gap:36px;align-items:start}
.eyebrow{display:inline-flex;align-items:center;gap:8px;padding:7px 13px;border-radius:99px;background:rgba(16,185,129,.10);border:1px solid rgba(52,211,153,.25);color:#a7f3d0;font-size:12.5px;font-weight:600;margin-bottom:26px}
h1{font-size:54px;line-height:1.16;letter-spacing:-1.6px;font-weight:900;color:#f7fbf9}
h1 span{color:#34d399}
.lead{margin-top:24px;font-size:17.5px;line-height:1.78;color:#b6c6bd}
.meta{display:flex;flex-wrap:wrap;gap:14px;margin-top:24px;color:#93a89b;font-size:12.5px}
.meta span{display:flex;align-items:center;gap:5px}
.ai-float{position:absolute;right:18px;bottom:-26px;width:312px;background:rgba(18,35,27,.96);backdrop-filter:blur(12px);border:1px solid rgba(52,211,153,.34);border-radius:14px;padding:14px 16px;box-shadow:0 22px 50px rgba(0,0,0,.45)}
.proto-bar{position:absolute;left:0;right:0;bottom:0;height:106px;border-top:1px solid rgba(255,255,255,.08);background:rgba(9,19,14,.72);display:flex;align-items:center}
.proto-inner{width:1280px;margin:0 auto;display:flex;align-items:center;justify-content:space-between}
.proto-pill{font-family:Consolas,monospace;font-size:12px;color:#c2d3c9;background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.08);padding:8px 13px;border-radius:8px}
.proto-new{color:#6ee7b7;border-color:rgba(52,211,153,.32);background:rgba(16,185,129,.1);font-family:inherit;font-weight:700}
</style></head><body><div class="bg"><div class="grid-overlay"></div>
<header class="topbar"><div class="wrap" style="display:flex;align-items:center">
  <div class="brand"><div class="brand-logo">${icon('bolt',22)}</div>Xboard<span class="branch-tag">增强分支</span></div>
  <nav class="nav"><a>产品功能</a><a>通信与 MQTT</a><a>远程运维</a><a>使用文档</a><a>开源说明</a></nav>
  <div style="margin-left:auto;display:flex;align-items:center;gap:12px">
    <span class="btn btn-outline" style="height:38px;padding:0 14px;font-size:13px">${icon('github',16)} GitHub</span>
    <span class="btn btn-green" style="height:38px;padding:0 18px;font-size:13px">${icon('download',15)} 下载 v1.3.4</span>
  </div>
</div></header>
<section class="hero wrap">
  <div>
    <div class="eyebrow">${icon('spark',14,'#34d399')} 基于程序员 Mars 开源 Xboard 持续演进</div>
    <h1>从<span>设备报文</span><br>到云端服务器，<br>一个窗口调通全链路</h1>
    <p class="lead">在开源 Xboard 强大的数据库、终端与 API 底座之上，新增串口 / 网口 / Modbus 通信调试、MQTT 工作台与 AI 报文解读，并把远程部署与连接管理做得更顺手。</p>
    <div style="display:flex;gap:14px;margin-top:34px">
      <span class="btn btn-green" style="height:50px;padding:0 26px;font-size:15px">${icon('download',18)} 下载 Windows 版 v1.3.4</span>
      <span class="btn btn-outline" style="height:50px;padding:0 22px;font-size:15px">了解新增功能 ${icon('arrow',17)}</span>
    </div>
    <div class="meta">
      <span>${icon('check',14,'#34d399')} Windows 10 / 11</span>
      <span>${icon('shield',14,'#34d399')} 连接默认仅存本地</span>
      <span>${icon('check',14,'#34d399')} BYOK 自带模型 Key</span>
    </div>
  </div>
  <div style="position:relative;padding-top:4px">
    <div style="display:flex;gap:8px;margin-bottom:14px;font-size:12px;font-weight:700;color:#94a89c">
      <span style="background:rgba(16,185,129,.16);color:#6ee7b7;border:1px solid rgba(52,211,153,.3);padding:6px 12px;border-radius:7px">通信调试 · 新增</span>
      <span style="padding:6px 12px">MQTT 调试 · 新增</span><span style="padding:6px 12px">数据库</span><span style="padding:6px 12px">SSH 运维</span>
    </div>
    ${commWindow()}
    <div class="ai-float">
      <div style="display:flex;align-items:center;gap:7px;color:#6ee7b7;font-weight:800;font-size:12.5px;margin-bottom:7px">${icon('spark',15,'#34d399')} AI 报文解读 · 跨协议辅助</div>
      <div style="color:#e6f2ec;font-size:12.5px;line-height:1.65">“03 读取 4 个保持寄存器，温度 25.0℃、设定值 18.0℃，CRC 校验正常，无异常帧。”</div>
      <div style="display:flex;justify-content:space-between;color:#7f998b;font-size:11px;margin-top:9px"><span>上下文自动采样，不含密码</span><span style="color:#34d399;font-weight:700">生成 → 手动发送</span></div>
    </div>
  </div>
</section>
${flowStrip}
<div class="proto-bar"><div class="proto-inner">
  <div style="color:#7f978b;font-size:12px;line-height:1.5;width:130px">统一连接底座<br><b style="color:#e2efe8;font-size:13px">数据 · 设备 · 云端</b></div>
  <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end">
    <span class="proto-pill proto-new">串口 Serial</span><span class="proto-pill proto-new">Modbus RTU / TCP</span><span class="proto-pill proto-new">MQTT / WebSocket</span><span class="proto-pill proto-new">TCP / UDP</span>
    <span class="proto-pill">MySQL</span><span class="proto-pill">PostgreSQL</span><span class="proto-pill">Redis</span><span class="proto-pill">SSH / SFTP</span><span class="proto-pill">HTTP 抓包</span>
  </div>
</div></div>
</div></body></html>`

// ---------------- Board 2: Features ----------------
const board2 = `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss}
body{width:1440px;height:1385px;background:#f5f8f6;color:var(--text)}
.board{padding:58px 0 48px}
.kicker{font-size:13px;font-weight:800;color:#059669;letter-spacing:.12em;text-transform:uppercase}
h2{font-size:36px;line-height:1.3;letter-spacing:-.8px;margin-top:10px;font-weight:900;color:#0e1c15}
.sub{color:#5f7066;font-size:16px;line-height:1.7;margin-top:12px}
.inherit{display:grid;grid-template-columns:1fr 1.22fr;gap:22px;margin-top:32px}
.card{background:#fff;border:1px solid #e1eae5;border-radius:20px;padding:26px 28px;box-shadow:0 8px 26px rgba(20,45,32,.03)}
.li-row{display:flex;align-items:flex-start;gap:10px;font-size:14px;color:#3c4d44;line-height:1.6;margin-top:11px}
.feature-band{margin-top:26px;border-radius:24px;background:#0d1d15;color:#f2faf6;padding:36px 38px;display:grid;grid-template-columns:395px 1fr;gap:34px;align-items:center;position:relative;overflow:hidden}
.feature-band:before{content:"";position:absolute;width:520px;height:520px;right:-160px;top:-220px;background:radial-gradient(circle,rgba(16,185,129,.2),transparent 70%)}
.bento{display:grid;grid-template-columns:1.18fr 1fr;gap:22px;margin-top:22px}
.thumb{border:1px solid #e4ece8;border-radius:11px;overflow:hidden;background:#fff;margin-top:18px}
.thumb img{width:100%;display:block;object-fit:cover}
.mini-btn{border:1px solid #dfe8e3;border-radius:6px;padding:5px 10px;font-size:11px;color:#334155;background:#fff;font-weight:600}
</style></head><body><div class="board"><div class="wrap">
  <div style="text-align:center">
    <div class="kicker">WHAT'S NEW &amp; WHAT'S INSIDE</div>
    <h2>保留上游成熟底座，把物联与现场调试做深</h2>
    <p class="sub" style="max-width:760px;margin-left:auto;margin-right:auto">从串口仪表、MQTT 消息到数据库和 Linux 服务器，常用开发调试工具不再来回切换。</p>
  </div>
  <div class="inherit">
    <div class="card">
      <div style="display:flex;align-items:center;justify-content:space-between"><b style="font-size:18px">继承自上游 Xboard</b><span class="tag" style="background:#f1f5f3;color:#475569">上游贡献 · 致谢 Mars</span></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 20px;margin-top:12px">
        <div class="li-row">${icon('db',18,'#64748b')} <div><b>数据库与 Redis</b><br><span style="color:#6b7c72;font-size:13px">多引擎查询、编辑与导出</span></div></div>
        <div class="li-row">${icon('terminal',18,'#64748b')} <div><b>SSH / SFTP 终端</b><br><span style="color:#6b7c72;font-size:13px">远程会话、文件与隧道</span></div></div>
        <div class="li-row">${icon('globe',18,'#64748b')} <div><b>API 测试与抓包</b><br><span style="color:#6b7c72;font-size:13px">cURL 导入与请求复现</span></div></div>
        <div class="li-row">${icon('server',18,'#64748b')} <div><b>本地软件服务</b><br><span style="color:#6b7c72;font-size:13px">多版本运行环境一键安装</span></div></div>
      </div>
    </div>
    <div class="card" style="border:1.5px solid #6ee7b7;background:linear-gradient(135deg,#f0fdf6,#ffffff 70%)">
      <div style="display:flex;align-items:center;justify-content:space-between"><b style="font-size:18px;color:#065f46">本分支新增与重点增强</b><span class="tag" style="background:#d1fae5;color:#047857">seazt 维护 · 持续迭代</span></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 20px;margin-top:12px">
        <div class="li-row"><span class="badge-new">NEW</span><div><b>串口 / TCP / UDP 通信调试</b><br><span style="color:#6b7c72;font-size:13px">Modbus RTU / TCP 解析组包</span></div></div>
        <div class="li-row"><span class="badge-new">NEW</span><div><b>MQTT 调试 + AI</b><br><span style="color:#6b7c72;font-size:13px">报文解读、订阅建议确认添加</span></div></div>
        <div class="li-row"><span class="badge-enhance">增强</span><div><b>连接管理与快切</b><br><span style="color:#6b7c72;font-size:13px">分组、置顶、环境色、Ctrl+K</span></div></div>
        <div class="li-row"><span class="badge-enhance">增强</span><div><b>远程运维与 Node 部署</b><br><span style="color:#6b7c72;font-size:13px">防火墙、启停控制、实时日志</span></div></div>
      </div>
    </div>
  </div>

  <div class="feature-band">
    <div style="position:relative">
      <span class="tag" style="background:rgba(52,211,153,.14);color:#6ee7b7;border:1px solid rgba(52,211,153,.28)">重点增强 · MQTT 工作台</span>
      <h2 style="color:#f5fbf8;font-size:31px;margin-top:16px">MQTT 调试，<br>也能有懂现场的 AI 副驾</h2>
      <p style="color:#adc2b6;font-size:14.5px;line-height:1.75;margin-top:14px">支持 TCP / WebSocket Broker、主题树与通配符订阅；结合最近报文一键解读字段、推荐主题过滤器。</p>
      <div style="margin-top:20px;display:grid;gap:10px;font-size:13.5px;color:#dcebe3">
        <div style="display:flex;gap:8px;align-items:center">${icon('check',15,'#34d399')} 单条消息「AI 解读」直接带入上下文</div>
        <div style="display:flex;gap:8px;align-items:center">${icon('check',15,'#34d399')} 订阅建议确认后再执行，重复订阅自动跳过</div>
        <div style="display:flex;gap:8px;align-items:center">${icon('check',15,'#34d399')} 发布内容仅填入发布框，绝不自动发布</div>
      </div>
    </div>
    <div style="position:relative">${mqttMock()}</div>
  </div>

  <div class="bento">
    <div class="card" style="padding:24px">
      <div style="display:flex;align-items:center;justify-content:space-between">
        <div><b style="font-size:20px">数据库与 Redis 工作台</b><p style="color:#687a70;font-size:13px;margin-top:6px">SQL 自动补全、表数据编辑、结构管理与结果导出</p></div>
        <span class="tag" style="background:#f1f5f9;color:#475569">上游成熟能力</span>
      </div>
      <div class="thumb"><img src="../assets/mysql-orders.png" style="height:292px;object-fit:cover;object-position:top left" alt="数据库"></div>
    </div>
    <div style="display:grid;gap:22px;grid-template-rows:1fr 1fr">
      <div class="card" style="padding:22px 24px">
        <div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:18px">远程部署与运维增强</b><span class="badge-enhance">增强</span></div>
        <div style="margin-top:14px;border:1px solid #e6eee9;border-radius:11px;overflow:hidden;font-size:11.5px">
          <div style="display:grid;grid-template-columns:1.4fr 1fr 1fr;background:#f8faf9;padding:8px 12px;color:#64748b;font-weight:700;border-bottom:1px solid #edf2ef"><span>项目</span><span>状态</span><span>操作</span></div>
          <div style="display:grid;grid-template-columns:1.4fr 1fr 1fr;padding:10px 12px;align-items:center"><b>xboard-web</b><span style="color:#059669;font-weight:700">● 运行中 · :8080</span><span style="display:flex;gap:6px"><i class="mini-btn" style="font-style:normal;padding:3px 8px">停止</i><i class="mini-btn" style="font-style:normal;padding:3px 8px">日志</i></span></div>
        </div>
        <p style="color:#64748b;font-size:12px;margin-top:10px">Node 安装进度实时可见，进程启停与日志同面板完成；另有防火墙规则面板。</p>
      </div>
      <div class="card" style="padding:22px 24px">
        <div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:18px">连接太多？Ctrl + K 一秒直达</b><span class="badge-enhance">增强</span></div>
        <div style="margin-top:13px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:11px 14px;box-shadow:0 8px 20px rgba(15,23,42,.05)">
          <div class="mono" style="font-size:12.5px;color:#1e293b;border-bottom:1px solid #e2e8f0;padding-bottom:8px;display:flex;align-items:center;gap:8px">${icon('search',14)} prod <span style="margin-left:auto;color:#94a3b8;font-size:11px">ESC 关闭</span></div>
          <div style="font-size:12px;padding:8px 6px 4px;display:flex;justify-content:space-between;color:#1e293b;font-weight:700"><span><span style="color:#f59e0b">★</span> 生产 MySQL 主库 <i style="font-style:normal;font-weight:500;color:#ef4444;background:#fef2f2;padding:1px 5px;border-radius:4px;font-size:10px;margin-left:4px">生产</i></span><kbd style="font-family:Consolas;font-size:10px;background:#e2e8f0;padding:2px 6px;border-radius:4px;color:#475569">Enter ↵</kbd></div>
          <div style="font-size:12px;padding:6px;color:#475569">工控网关 · MQTT <span style="color:#94a3b8">· 分组：现场设备</span></div>
        </div>
      </div>
    </div>
  </div>
</div></div></body></html>`

// ---------------- Board 3: Open source + Download ----------------
const board3 = `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss}
body{width:1440px;height:1735px;background:#f5f8f6;color:var(--text)}
.os-card{margin-top:20px;background:radial-gradient(700px 320px at 90% 0%,rgba(16,185,129,.24),transparent 60%),#0d1d15;border-radius:24px;padding:40px 44px;color:#eaf5ee;position:relative;overflow:hidden}
.os-link{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:14px;padding:18px 20px}
.dl-main{background:#fff;border:2px solid #10b981;border-radius:20px;padding:30px 32px;box-shadow:0 16px 40px rgba(16,185,129,.10);position:relative}
.side-dl{background:#fff;border:1px solid #dfe8e3;border-radius:20px;padding:24px 26px}
.faq-card{background:#fff;border:1px solid #e2ebe6;border-radius:16px;padding:22px 24px}
.footer{margin-top:54px;background:#0b1611;color:#a8bbb0;padding:42px 0 28px;font-size:13px}
</style></head><body><div class="wrap" style="padding-top:56px">
  <div class="kicker" style="font-size:13px;font-weight:800;color:#059669;letter-spacing:.12em">OPEN SOURCE &amp; ATTRIBUTION</div>
  <h2 style="font-size:36px;margin-top:10px;font-weight:900;letter-spacing:-.8px">开源说明：清楚署名，独立维护</h2>
  <p style="color:#5f7066;font-size:16px;margin-top:10px">本网站与软件为 Xboard 的独立维护分支，上游相关版权与许可证权利归属原项目及贡献者。</p>

  <div class="os-card">
    <div style="display:flex;align-items:center;gap:10px;color:#6ee7b7;font-size:13px;font-weight:700">${icon('github',17,'#6ee7b7')} 开源致谢与版本关系</div>
    <h2 style="color:#f5fbf8;font-size:30px;margin-top:12px;font-weight:900">站在开源之上，也认真回馈社区</h2>
    <div style="margin-top:20px;background:rgba(255,255,255,.055);border-left:4px solid #34d399;border-radius:0 12px 12px 0;padding:18px 22px;color:#dcebe3;font-size:15px;line-height:1.85">
      本软件基于<strong style="color:#6ee7b7">程序员 Mars</strong> 及 Xboard 项目贡献者发布的开源 Xboard 二次开发。原项目的基础架构与核心能力归功于原作者及社区贡献者；本网站所提供的版本由 <strong style="color:#fff">seazt</strong> 独立维护与发布，<strong style="color:#fbbf24">并非原作者官方发行版</strong>。
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:16px;margin-top:24px">
      <div class="os-link"><div style="color:#9fb8aa;font-size:12px">上游开源项目（致谢）</div><div style="font-weight:800;font-size:16px;margin-top:7px;color:#fff">程序员 Mars / Xboard</div><div class="mono" style="color:#6ee7b7;font-size:12px;margin-top:6px">github.com/mars-factory/Xboard ↗</div></div>
      <div class="os-link"><div style="color:#9fb8aa;font-size:12px">本增强版源码</div><div style="font-weight:800;font-size:16px;margin-top:7px;color:#fff">seazt / Xboard</div><div class="mono" style="color:#6ee7b7;font-size:12px;margin-top:6px">github.com/seazt/Xboard ↗</div></div>
      <div class="os-link"><div style="color:#9fb8aa;font-size:12px">许可证</div><div style="font-weight:800;font-size:16px;margin-top:7px;color:#fff">MITNC-1.0</div><div style="color:#cbd5e1;font-size:12px;margin-top:6px">MIT + NO CLAUDE 条款（非标准 MIT）</div></div>
    </div>
    <div style="color:#8aa597;font-size:12px;margin-top:20px;line-height:1.7">合规提示：所有副本与衍生作品须保留原版权声明、许可证文本，并继续遵守相同的 NO CLAUDE 排除条款；本站展示“基于开源项目二次开发”仅用于说明来源，不代表获得上游官方背书。</div>
  </div>

  <div style="margin-top:50px;text-align:center">
    <div class="kicker" style="font-size:13px;font-weight:800;color:#059669;letter-spacing:.12em">DOWNLOAD</div>
    <h2 style="font-size:34px;margin-top:8px;font-weight:900">下载适合你的版本</h2>
    <p style="color:#64748b;font-size:14px;margin-top:8px">推荐通过本站下载或客户端内置更新获取最新版本；源码公开，可自行审计与构建。</p>
  </div>
  <div style="display:grid;grid-template-columns:1.35fr 1fr;gap:22px;margin-top:26px">
    <div class="dl-main">
      <div style="position:absolute;right:24px;top:24px;background:#ecfdf5;color:#047857;font-weight:700;font-size:12px;padding:5px 11px;border-radius:99px">当前稳定版</div>
      <div style="display:flex;align-items:center;gap:16px">
        <div style="width:56px;height:56px;border-radius:14px;background:#e8f8ef;color:#059669;display:flex;align-items:center;justify-content:center"><b style="font-size:24px">W</b></div>
        <div><div style="font-size:24px;font-weight:900">Windows 桌面版</div><div style="color:#64748b;font-size:13px;margin-top:4px">Windows 10 / 11 · x64 · NSIS 安装包</div></div>
      </div>
      <div style="display:flex;gap:10px;margin-top:20px;font-size:12px;color:#475569"><span class="tag" style="background:#f1f5f9">v1.3.4</span><span class="tag" style="background:#f1f5f9">约 23.2 MB</span><span class="tag" style="background:#ecfdf5;color:#047857">内置 WebView2Loader.dll</span></div>
      <div style="display:flex;gap:12px;margin-top:26px">
        <span class="btn btn-green" style="flex:1;height:48px">${icon('download',17)} 立即下载 v1.3.4</span>
        <span class="btn" style="border:1px solid #dfe8e3;color:#334155;height:48px">${icon('copy',16)} 复制 SHA-256</span>
      </div>
      <div style="display:flex;gap:24px;margin-top:20px;font-size:13px;color:#059669;font-weight:700"><span>历史版本 →</span><span>更新日志 →</span><span>校验文件完整性 →</span></div>
    </div>
    <div style="display:grid;gap:18px">
      <div class="side-dl">
        <div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:18px">macOS 版本</b><span class="tag" style="background:#f1f5f9;color:#475569">按需构建</span></div>
        <p style="color:#64748b;font-size:13px;line-height:1.65;margin-top:9px">如暂未上架 macOS 安装包，不显示失效按钮；提供源码构建指引，上架后自动展示安装包。</p>
      </div>
      <div class="side-dl">
        <div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:18px">从源码自行构建</b>${icon('github',20,'#334155')}</div>
        <div class="mono" style="margin-top:10px;background:#0f1f18;color:#a7f3d0;padding:10px 12px;border-radius:8px;font-size:12px">git clone https://github.com/seazt/Xboard.git</div>
      </div>
    </div>
  </div>
  <p style="font-size:12px;color:#7b8a81;margin-top:14px">说明：当前安装包未配置商业代码签名证书，Windows SmartScreen 可能出现提示；官网提供 SHA-256 校验值方便用户核对。macOS 下载以服务端真实发布文件为准。</p>

  <div style="margin-top:42px;display:grid;grid-template-columns:1fr 1fr;gap:16px">
    <div class="faq-card"><b style="font-size:15px">Q：和 xboard.com.cn 官方版是什么关系？</b><p style="color:#5f7066;font-size:13px;line-height:1.7;margin-top:8px">本站是基于上游开源代码的独立增强分支，专注通信/MQTT 与运维场景；版本号独立演进，不跟随上游 2.x 版本，客户端更新也只请求本分支服务端。</p></div>
    <div class="faq-card"><b style="font-size:15px">Q：连接配置和报文数据会上传吗？</b><p style="color:#5f7066;font-size:13px;line-height:1.7;margin-top:8px">默认保存在本机。云端同步需主动开启并设置独立同步口令；AI 功能仅在主动调用时使用你自己配置的模型接口与 Key。</p></div>
    <div class="faq-card"><b style="font-size:15px">Q：为什么官网提供源码，许可证是 MITNC-1.0？</b><p style="color:#5f7066;font-size:13px;line-height:1.7;margin-top:8px">上游采用 MIT + NO CLAUDE（MITNC-1.0）许可，限制 Anthropic 及其关联方使用，但对其他个人与组织的复制、修改、分发保持宽松授权。本分支遵循同一许可。</p></div>
    <div class="faq-card"><b style="font-size:15px">Q：遇到问题去哪里反馈？</b><p style="color:#5f7066;font-size:13px;line-height:1.7;margin-top:8px">本分支特有问题请提交到 github.com/seazt/Xboard 的 Issues 或本站「问题反馈」；反馈时请隐藏密码、Token 与设备敏感参数。</p></div>
  </div>
</div>

<footer class="footer"><div class="wrap">
  <div style="display:grid;grid-template-columns:1.6fr 1fr 1fr 1.1fr;gap:30px">
    <div>
      <div style="display:flex;align-items:center;gap:9px;color:#fff;font-size:20px;font-weight:900"><span style="width:30px;height:30px;border-radius:8px;background:#10b981;color:#062016;display:flex;align-items:center;justify-content:center">${icon('bolt',19)}</span>Xboard <span class="branch-tag">增强分支</span></div>
      <p style="font-size:12px;line-height:1.75;margin-top:13px;color:#8ea699">基于程序员 Mars 开源 Xboard 二次开发。<br>非原作者官方发行版，由 seazt 独立维护。</p>
    </div>
    <div style="display:grid;gap:10px;align-content:start"><b style="color:#e6f2eb;margin-bottom:3px">产品</b><span>功能概览</span><span>下载客户端</span><span>更新日志</span><span>历史版本</span></div>
    <div style="display:grid;gap:10px;align-content:start"><b style="color:#e6f2eb;margin-bottom:3px">支持与文档</b><span>使用文档</span><span>问题反馈</span><span>GitHub Issues</span><span>源码构建指南</span></div>
    <div style="display:grid;gap:10px;align-content:start"><b style="color:#e6f2eb;margin-bottom:3px">开源与许可</b><span>上游原版仓库 ↗</span><span>本分支源码 ↗</span><span>MITNC-1.0 许可证</span></div>
  </div>
  <div style="border-top:1px solid rgba(255,255,255,.08);margin-top:32px;padding-top:20px;display:flex;justify-content:space-between;color:#6f877a;font-size:12px">
    <span>Copyright © 2026 Xboard 增强分支维护者 · 上游版权归原作者所有</span>
    <span>上游开源社区 · 本分支独立维护 · 欢迎提交 Issue</span>
  </div>
</div></footer>
</body></html>`

// ---------------- Board 4: Mobile presentation ----------------
const phoneFrame = (inner, label) => `
<div style="display:flex;flex-direction:column;align-items:center;gap:12px">
  <div style="width:376px;height:820px;border-radius:42px;background:#0b1310;padding:11px;box-shadow:0 28px 60px rgba(15,35,24,.20),0 0 0 1px #cbd5ce">
    <div style="width:354px;height:798px;border-radius:32px;background:#fff;overflow:hidden;position:relative">
      <div style="height:28px;background:#0b1611;display:flex;justify-content:center;align-items:center"><div style="width:94px;height:18px;border-radius:99px;background:#000"></div></div>
      ${inner}
      <div style="position:absolute;bottom:6px;left:0;right:0;height:5px;display:flex;justify-content:center"><div style="width:110px;height:5px;border-radius:99px;background:#cbd5e1"></div></div>
    </div>
  </div>
  <div style="font-size:14px;font-weight:800;color:#334155;background:#fff;padding:6px 18px;border-radius:99px;border:1px solid #dfe8e3">${label}</div>
</div>`

const mCss = `
.m-top{height:52px;background:#0b1611;color:#fff;display:flex;align-items:center;justify-content:space-between;padding:0 16px;font-size:16px;font-weight:900;border-bottom:1px solid rgba(255,255,255,.08)}
.m-hero{background:radial-gradient(260px 200px at 85% 20%,rgba(16,185,129,.22),transparent),#0b1611;color:#fff;padding:22px 18px 26px}
.m-h1{font-size:30px;line-height:1.22;font-weight:900;letter-spacing:-.6px;margin-top:14px}
.m-card{margin:14px 14px 0;background:#fff;border:1px solid #e2ebe6;border-radius:16px;padding:16px;box-shadow:0 6px 20px rgba(20,45,32,.04)}
`

const mobileScreen1 = `<div style="font-family:'Microsoft YaHei',sans-serif">
  <div class="m-top"><span>Xboard</span><span style="font-size:11px;background:rgba(16,185,129,.18);color:#6ee7b7;padding:3px 6px;border-radius:5px;margin-left:4px">增强版</span><span style="margin-left:auto">${icon('menu',21,'#e2efe8')}</span></div>
  <div class="m-hero">
    <div style="display:inline-flex;align-items:center;gap:5px;color:#6ee7b7;font-size:10.5px;border:1px solid rgba(52,211,153,.28);padding:5px 8px;border-radius:99px">基于 Mars 开源 Xboard 二次开发</div>
    <div class="m-h1">从设备报文到云端，<br><span style="color:#34d399">一个窗口调通</span></div>
    <p style="font-size:12.5px;line-height:1.7;color:#b6c6bd;margin-top:12px">串口 / 网口 / Modbus 通信调试、MQTT + AI 报文解读，以及数据库与服务器运维。</p>
    <div style="background:#10b981;color:#052115;font-weight:800;text-align:center;border-radius:10px;padding:12px;font-size:13.5px;margin-top:18px">下载 Windows 版 v1.3.4</div>
    <div style="border:1px solid rgba(255,255,255,.18);color:#e5efe9;font-weight:700;text-align:center;border-radius:10px;padding:11px;font-size:13px;margin-top:9px">查看 GitHub 源码</div>
  </div>
  <div class="m-card" style="margin-top:0;border-radius:0;border-left:0;border-right:0;padding:12px 16px;background:#f8fbfa">
    <div style="display:flex;gap:10px;font-size:10.5px;color:#047857;font-weight:700;flex-wrap:wrap"><span>✓ 本地优先</span><span>✓ 自带模型 Key</span><span>✓ Windows 10/11</span></div>
  </div>
  <div class="m-card">
    <div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:14px">通信调试</b><span class="badge-new">NEW</span></div>
    <div style="font-size:11px;color:#64748b;margin-top:5px">串口 + TCP/UDP + Modbus RTU/TCP</div>
    <div class="mono" style="background:#0f1f18;color:#a7f3d0;border-radius:10px;padding:10px;font-size:10px;line-height:1.75;margin-top:10px">TX 01 03 00 00 00 04 44 09<br><span style="color:#34d399">RX 01 03 08 00 FA 00 B4 ...</span></div>
  </div>
  <div class="m-card">
    <div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:14px">MQTT 调试 + AI</b><span class="badge-new">NEW</span></div>
    <p style="font-size:11.5px;color:#64748b;line-height:1.65;margin-top:7px">主题树订阅、报文 AI 解读、推荐过滤器确认后添加。</p>
  </div>
</div>`

const mobileScreen2 = `<div style="font-family:'Microsoft YaHei',sans-serif;background:#f5f8f6;padding-bottom:24px">
  <div class="m-top"><span>产品功能</span><span style="margin-left:auto">${icon('menu',21,'#e2efe8')}</span></div>
  <div class="m-card" style="margin-top:14px">
    <div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:15px">开源说明与致谢</b><span class="tag" style="background:#ecfdf5;color:#047857;font-size:10px;padding:3px 7px">非官方分支</span></div>
    <p style="font-size:11.5px;color:#4f6057;line-height:1.7;margin-top:9px">基于<strong>程序员 Mars</strong> 开源 Xboard 二次开发，由 seazt 独立维护。上游版权归原作者及贡献者所有。</p>
    <div style="display:flex;gap:8px;margin-top:11px;font-size:11px;font-weight:700;color:#047857"><span style="background:#ecfdf5;padding:6px 9px;border-radius:7px">上游仓库 ↗</span><span style="background:#f1f5f9;padding:6px 9px;border-radius:7px;color:#334155">本分支源码 ↗</span></div>
  </div>
  <div class="m-card">
    <div style="font-size:11px;font-weight:800;color:#059669">DOWNLOAD</div>
    <b style="font-size:19px;display:block;margin-top:4px">Windows 桌面版</b>
    <p style="font-size:11.5px;color:#64748b;margin-top:6px">v1.3.4 · x64 安装包 · 约 23.2 MB</p>
    <div style="background:#10b981;color:#052115;font-weight:800;text-align:center;border-radius:10px;padding:11px;font-size:13px;margin-top:12px">立即下载</div>
    <div style="display:flex;justify-content:center;gap:20px;color:#059669;font-size:11.5px;font-weight:700;margin-top:10px"><span>SHA-256</span><span>历史版本</span><span>源码构建</span></div>
  </div>
  <div class="m-card">
    <b style="font-size:13.5px">常见问题</b>
    <div style="font-size:12px;color:#334155;padding:11px 0 0;line-height:1.5">与官方版有什么区别？ <span style="float:right;color:#94a3b8">+</span></div>
    <div style="font-size:12px;color:#334155;padding:11px 0 0;line-height:1.5">连接配置会上传吗？ <span style="float:right;color:#94a3b8">+</span></div>
  </div>
  <div style="margin:16px 14px 0;background:#0b1611;color:#8ea699;border-radius:16px;padding:18px;font-size:11px;line-height:1.8">
    <div style="color:#fff;font-weight:900;font-size:16px">Xboard 增强分支</div>
    基于开源 Xboard 二次开发<br>上游：程序员 Mars / Xboard<br>许可：MITNC-1.0<br>© 2026 分支维护者
  </div>
</div>`

const board4 = `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss}
body{width:1440px;height:1060px;background:radial-gradient(circle at 50% 30%,#ffffff,#eaf2ed);color:var(--text)}
${mCss}
</style></head><body>
<div style="text-align:center;padding-top:40px">
  <div style="font-size:12px;font-weight:800;letter-spacing:.14em;color:#059669">MOBILE RESPONSIVE PREVIEW</div>
  <h2 style="font-size:30px;margin-top:8px;font-weight:900">移动端同样先讲清楚定位，下载与源码入口触手可及</h2>
  <p style="color:#64748b;font-size:14px;margin-top:8px">窄屏收敛为单列卡片，导航折叠进菜单；署名说明与下载区放在高优先级位置</p>
</div>
<div style="display:flex;justify-content:center;gap:84px;margin-top:34px">
  ${phoneFrame(mobileScreen1, '首屏 · 品牌定位 + 主 CTA + 亮点预览')}
  ${phoneFrame(mobileScreen2, '下半屏 · 开源署名 + 下载 + 精简页脚')}
</div>
</body></html>`

fs.writeFileSync(path.join(dir, 'board1-hero.html'), board1, 'utf8')
fs.writeFileSync(path.join(dir, 'board2-features.html'), board2, 'utf8')
fs.writeFileSync(path.join(dir, 'board3-opensource-download.html'), board3, 'utf8')
fs.writeFileSync(path.join(dir, 'board4-mobile.html'), board4, 'utf8')
console.log('generated 4 html boards')
