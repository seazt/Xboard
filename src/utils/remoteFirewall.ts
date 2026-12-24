// 运维页防火墙（firewalld）：通过当前 SSH 会话查询规则、监听端口并执行增删规则
export type FirewallAction = 'allow' | 'deny'
export type FirewallRuleKind = 'service' | 'port' | 'rich'

export interface FirewallRule {
  id: string
  action: FirewallAction
  source: string
  ports: string
  protocol: string
  note: string
  kind: FirewallRuleKind
  raw: string
}

export interface ListeningPort {
  key: string
  port: number
  protocol: 'tcp' | 'udp'
  process: string
  name: string
  service: string
  desc: string
  color: string
  bind: string
  /** 该端口存在覆盖它的拒绝类 rich rule */
  denied: boolean
  /** 同一端口另一种协议（tcp/udp）已经放行 */
  otherProtocolAllowed: boolean
  /** 如果端口是 Docker 容器映射，记录容器名 */
  container?: string
  /** 被限定来源 IP 的 rich rule 放行（非所有 IP 放行） */
  partialAllowed?: boolean
}

export interface FirewallSnapshot {
  installed: boolean
  running: boolean
  zone: string
  target: string
  rules: FirewallRule[]
  listeners: ListeningPort[]
  error?: string
}

interface PortRange {
  start: number
  end: number
}

/** 动态查询失败时的兜底：常见 firewalld service 对应的端口/协议 */
const SERVICE_PORTS: Record<string, { port: number; protocol: 'tcp' | 'udp' }[]> = {
  ssh: [{ port: 22, protocol: 'tcp' }],
  http: [{ port: 80, protocol: 'tcp' }],
  https: [{ port: 443, protocol: 'tcp' }],
  mysql: [{ port: 3306, protocol: 'tcp' }],
  postgresql: [{ port: 5432, protocol: 'tcp' }],
  redis: [{ port: 6379, protocol: 'tcp' }],
  dns: [{ port: 53, protocol: 'tcp' }, { port: 53, protocol: 'udp' }],
  dhcp: [{ port: 67, protocol: 'udp' }, { port: 68, protocol: 'udp' }],
  'dhcpv6-client': [{ port: 546, protocol: 'udp' }],
  smtp: [{ port: 25, protocol: 'tcp' }],
  'smtps': [{ port: 465, protocol: 'tcp' }],
  'smtp-submission': [{ port: 587, protocol: 'tcp' }],
  pop3: [{ port: 110, protocol: 'tcp' }],
  pop3s: [{ port: 995, protocol: 'tcp' }],
  imap: [{ port: 143, protocol: 'tcp' }],
  imaps: [{ port: 993, protocol: 'tcp' }],
  ftp: [{ port: 21, protocol: 'tcp' }],
  ntp: [{ port: 123, protocol: 'udp' }],
  'kerberos': [{ port: 88, protocol: 'tcp' }, { port: 88, protocol: 'udp' }],
  'cockpit': [{ port: 9090, protocol: 'tcp' }],
  'docker-swarm': [{ port: 2377, protocol: 'tcp' }, { port: 7946, protocol: 'tcp' }, { port: 7946, protocol: 'udp' }, { port: 4789, protocol: 'udp' }],
  samba: [{ port: 139, protocol: 'tcp' }, { port: 445, protocol: 'tcp' }, { port: 137, protocol: 'udp' }, { port: 138, protocol: 'udp' }],
  rsyncd: [{ port: 873, protocol: 'tcp' }],
  'vnc-server': [{ port: 5900, protocol: 'tcp' }],
  telnet: [{ port: 23, protocol: 'tcp' }],
  ldap: [{ port: 389, protocol: 'tcp' }],
  ldaps: [{ port: 636, protocol: 'tcp' }],
  mdns: [{ port: 5353, protocol: 'udp' }],
  ipp: [{ port: 631, protocol: 'tcp' }, { port: 631, protocol: 'udp' }],
  'ipp-client': [{ port: 631, protocol: 'tcp' }],
}

// 与 SERVICE_PORTS 保持一致的已知服务名列表，这些服务无需再远程执行 --info-service
const KNOWN_SERVICE_CASE = Object.keys(SERVICE_PORTS).map((k) => k.replace(/[^a-zA-Z0-9_-]/g, '')).join('|')

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

const MARK = '__XB_FW__'

/** 单个 POSIX shell 命令查询全部状态：--list-all 一次拿全 + ss/docker/陌生 service 并发执行，避免串行启动十几次 firewall-cmd */
export function firewallSnapshotCommand(): string {
  const dockerFmt = "'{{.Names}}|{{.Image}}|{{.Ports}}'"
  return [
    't=$(mktemp -d 2>/dev/null || echo /tmp/.xb_fw_$$); mkdir -p "$t"',
    'S=""; if [ "$(id -u)" -ne 0 ] && sudo -n true 2>/dev/null; then S="sudo -n"; fi',
    '( ( $S ss -H -lntup 2>/dev/null || ss -H -lntup 2>/dev/null || ss -H -lntu 2>/dev/null || netstat -lntu 2>/dev/null || true ) > "$t/ss" 2>&1 ) &',
    `( ( docker ps --format ${dockerFmt} 2>/dev/null || sudo -n docker ps --format ${dockerFmt} 2>/dev/null || true ) > "$t/docker" 2>&1 ) &`,
    'c=$(command -v firewall-cmd >/dev/null 2>&1 && echo 1 || echo 0)',
    'echo "FW_INSTALLED=$c"',
    'echo "FW_STATE=$(firewall-cmd --state 2>&1)"',
    'z=$(firewall-cmd --get-default-zone 2>/dev/null | head -n1); [ -z "$z" ] && z=public',
    'echo "FW_ZONE=$z"',
    'L=$(firewall-cmd --zone="$z" --list-all 2>&1)',
    `echo ${MARK}`,
    'printf "%s\\n" "$L"',
    `echo ${MARK}`,
    'svcs=$(printf "%s\\n" "$L" | sed -n \'s/^[[:space:]]*services:[[:space:]]*//p\' | head -n1)',
    `for s in $svcs; do case "$s" in ${KNOWN_SERVICE_CASE}) continue ;; esac; ( p=$(firewall-cmd --info-service="$s" 2>/dev/null | grep -oE "[0-9]+(-[0-9]+)?/(tcp|udp)" | tr "\\n" " "); echo "SVC $s $p" > "$t/svc_$s" ) & done`,
    'wait',
    'for f in "$t"/svc_*; do [ -f "$f" ] && cat "$f"; done',
    `echo ${MARK}`,
    'cat "$t/ss"',
    `echo ${MARK}`,
    'cat "$t/docker"',
    'rm -rf "$t"',
  ].join('\n')
}

function field(head: string, key: string): string {
  const m = head.match(new RegExp(`(?:^|\\r?\\n)${key}=(.*)`))
  return m ? m[1].trim() : ''
}

function parsePortSpec(value: string): { protocol: string; range: PortRange } | null {
  const m = value.trim().match(/^(\d+)(?:-(\d+))?\/(tcp|udp|sctp|dccp)$/i)
  if (!m) return null
  const start = Number(m[1])
  const end = Number(m[2] || m[1])
  if (!start || !end || end < start || end > 65535) return null
  return { protocol: m[3].toLowerCase(), range: { start, end } }
}

function pushRange(map: Map<string, PortRange[]>, protocol: string, range: PortRange) {
  const list = map.get(protocol) || []
  list.push(range)
  map.set(protocol, list)
}

function addPortSpec(map: Map<string, PortRange[]>, spec: string) {
  const parsed = parsePortSpec(spec)
  if (parsed) pushRange(map, parsed.protocol, parsed.range)
}

function covers(map: Map<string, PortRange[]>, protocol: string, port: number): boolean {
  return (map.get(protocol) || []).some((r) => port >= r.start && port <= r.end)
}

function isLoopbackBind(bind: string): boolean {
  const b = bind.toLowerCase().replace(/^\[|\]$/g, '')
  return b === 'localhost' || b === '::1' || b === '::ffff:127.0.0.1' || b.startsWith('127.')
}

export function parseFirewallSnapshot(raw: string): FirewallSnapshot {
  const sections = raw.split(/^__XB_FW__$/m).map((s) => s.trim())
  const head = sections[0] || ''
  const installed = field(head, 'FW_INSTALLED') === '1'
  const stateText = field(head, 'FW_STATE')
  const running = installed && stateText === 'running'
  const zone = running ? field(head, 'FW_ZONE').split(/\r?\n/)[0].trim() : ''
  const listLines = running ? (sections[1] || '').split(/\r?\n/) : []
  let target = 'default'
  let servicesText = ''
  let portsText = ''
  const richLines: string[] = []
  let inRich = false
  for (const rawLine of listLines) {
    const line = rawLine.trim()
    if (!line) continue
    const m = line.match(/^(target|services|ports|rich rules):\s*(.*)$/)
    if (m) {
      inRich = m[1] === 'rich rules'
      if (m[1] === 'target' && /^(default|accept|drop|reject|%%reject%%)$/i.test(m[2].trim())) target = m[2].trim()
      if (m[1] === 'services') servicesText = m[2]
      if (m[1] === 'ports') portsText = m[2]
      continue
    }
    if (inRich && line.startsWith('rule ')) richLines.push(line)
    else inRich = false
  }
  const services = servicesText.split(/\s+/).filter((s) => /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(s))
  const portSpecs = portsText.split(/\s+/).filter((s) => !!parsePortSpec(s))

  // 动态解析出的 service → 端口列表，解析失败时回退到内置映射
  const svcPorts = new Map<string, string[]>()
  for (const line of (sections[2] || '').split(/\r?\n/)) {
    const m = line.trim().match(/^SVC\s+(\S+)\s*(.*)$/)
    if (!m) continue
    svcPorts.set(m[1], m[2].split(/\s+/).filter((t) => !!parsePortSpec(t)))
  }

  const allowed = new Map<string, PortRange[]>()
  const partialAllowed = new Map<string, PortRange[]>()
  const denied = new Map<string, PortRange[]>()

  const rules: FirewallRule[] = []
  // 系统默认自带的预置服务规则不在界面显示，但仍计入已放行端口避免误判监听列表
  const HIDDEN_RULE_SERVICES = new Set(['cockpit', 'dhcpv6-client'])
  for (const service of services) {
    const tokens = svcPorts.get(service) || []
    const fallback = (SERVICE_PORTS[service] || []).map((p) => `${p.port}/${p.protocol}`)
    const specs = tokens.length ? tokens : fallback
    for (const spec of specs) addPortSpec(allowed, spec)
    if (HIDDEN_RULE_SERVICES.has(service)) continue
    const protocols = [...new Set(specs.map((s) => s.split('/')[1]?.toUpperCase()).filter(Boolean))]
    const portPart = (spec: string) => spec.split('/')[0]
    const ports = protocols.length === 1
      ? specs.map(portPart).join(', ')
      : specs.map((s) => {
          const [p, proto] = s.split('/')
          return `${portPart(p)} ${(proto || '').toUpperCase()}`.trim()
        }).join(', ')
    rules.push({
      id: `service:${service}`,
      action: 'allow',
      source: '所有 IP',
      ports: ports || service,
      protocol: protocols.length === 1 ? protocols[0] : ports ? 'TCP/UDP' : '-',
      note: `service ${service}`,
      kind: 'service',
      raw: service,
    })
  }
  for (const value of portSpecs) {
    addPortSpec(allowed, value)
    const [port, protocol] = value.split('/')
    rules.push({
      id: `port:${value}`,
      action: 'allow',
      source: '所有 IP',
      ports: port,
      protocol: protocol.toUpperCase(),
      note: '-',
      kind: 'port',
      raw: value,
    })
  }
  const applyRuleSpecs = (map: Map<string, PortRange[]>, service: string, portRange: string, protocol: string) => {
    if (portRange && protocol) addPortSpec(map, `${portRange}/${protocol}`)
    if (service) {
      const tokens = svcPorts.get(service) || []
      const fallback = (SERVICE_PORTS[service] || []).map((p) => `${p.port}/${p.protocol}`)
      for (const spec of tokens.length ? tokens : fallback) addPortSpec(map, spec)
    }
  }
  for (const text of richLines) {
    const family = text.match(/\bfamily="([^"]+)"/)?.[1] || ''
    const source = text.match(/\bsource\s+address="([^"]+)"/)?.[1] || '所有 IP'
    const actionWord = text.match(/\b(accept|reject|drop)\b/)?.[1]?.toLowerCase() || ''
    const isAllow = actionWord === 'accept'
    const isDeny = actionWord === 'drop' || actionWord === 'reject'
    const port = text.match(/\bport\s+port="([^"]+)"/)?.[1] || ''
    const protocol = text.match(/\bport\s+port="[^"]+"\s+protocol="([^"]+)"/)?.[1]?.toLowerCase() || ''
    const service = text.match(/\bservice\s+name="([^"]+)"/)?.[1] || ''
    const portRange = /^\d+(?:-\d+)?$/.test(port) ? port : ''

    if (isAllow) {
      // 只有不限来源（所有 IP）的 rich rule 才算完整放行；限定来源只记为部分放行
      applyRuleSpecs(source === '所有 IP' ? allowed : partialAllowed, service, portRange, protocol)
    } else if (isDeny) {
      applyRuleSpecs(denied, service, portRange, protocol)
    }

    rules.push({
      id: `rich:${text}`,
      action: isDeny ? 'deny' : 'allow',
      source: family && source !== '所有 IP' ? `${source} (${family})` : source,
      ports: port || service || '-',
      protocol: protocol ? protocol.toUpperCase() : service ? 'service' : '-',
      note: 'rich rule',
      kind: 'rich',
      raw: text,
    })
  }

  const dockerPorts = new Map<string, { container: string; image: string }>()
  for (const line of (sections[4] || '').split(/\r?\n/)) {
    const [container, image, ports] = line.trim().split('|')
    if (!container || !ports) continue
    for (const m of ports.matchAll(/:(\d+)->\d+\/(tcp|udp)/g)) {
      dockerPorts.set(`${m[1]}/${m[2]}`, { container: container.trim(), image: (image || '').trim() })
    }
  }

  const rawListeners: { protocol: string; bind: string; port: number; process: string }[] = []
  for (const line of (sections[3] || '').split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 5) continue
    const protocol = parts[0].toLowerCase().replace(/6$/, '')
    if (protocol !== 'tcp' && protocol !== 'udp') continue
    const addr = parts[4]
    if (!addr.includes(':')) continue
    const at = addr.lastIndexOf(':')
    const port = Number(addr.slice(at + 1))
    if (!port) continue
    const bind = addr.slice(0, at).replace(/^\[|\]$/g, '')
    const process = line.match(/users:\(\("([^"]+)"/)?.[1] || ''
    rawListeners.push({ protocol, bind, port, process })
  }

  const listeners: ListeningPort[] = []
  const seen = new Set<string>()
  for (const item of rawListeners) {
    const protocol = item.protocol as 'tcp' | 'udp'
    const port = item.port
    const key = `${port}/${protocol}`
    if (seen.has(key)) continue
    seen.add(key)
    // 只监听回环地址的端口无法从外部访问，不列入“未放行”
    if (isLoopbackBind(item.bind)) continue
    // 已被服务 / 端口 / rich rule 放行（含端口范围）的不列入
    if (covers(allowed, protocol, port)) continue
    const docker = dockerPorts.get(key)
    const service = docker ? identifyDocker(port, docker.container, docker.image) : identifyService(port, item.process)
    const otherProtocol = protocol === 'tcp' ? 'udp' : 'tcp'
    const otherListening = rawListeners.some((l) => l.port === port && l.protocol === otherProtocol && !isLoopbackBind(l.bind))
    listeners.push({
      key,
      port,
      protocol,
      process: item.process,
      name: service.name,
      service: service.service,
      desc: service.desc,
      color: service.color,
      bind: item.bind,
      denied: covers(denied, protocol, port),
      otherProtocolAllowed: otherListening && covers(allowed, otherProtocol, port),
      container: docker?.container,
      partialAllowed: covers(partialAllowed, protocol, port),
    })
  }
  return {
    installed,
    running,
    zone,
    target,
    rules,
    listeners,
    error: running ? '' : stateText,
  }
}

const KNOWN_SERVICES: Record<string, { service: string; desc: string; color: string }> = {
  '3306': { service: 'mysql', desc: 'MySQL 数据库', color: '#00758f' },
  '33060': { service: 'mysql', desc: 'MySQL X Protocol', color: '#00758f' },
  '6379': { service: 'redis', desc: 'Redis 缓存', color: '#d82c20' },
  '5432': { service: 'postgresql', desc: 'PostgreSQL 数据库', color: '#336791' },
  '27017': { service: 'mongodb', desc: 'MongoDB 数据库', color: '#47a248' },
  '8080': { service: 'java', desc: 'Java / Web 应用', color: '#ea2d2e' },
  '80': { service: 'nginx', desc: 'HTTP Web 服务', color: '#009639' },
  '443': { service: 'nginx', desc: 'HTTPS Web 服务', color: '#009639' },
  '22': { service: 'ssh', desc: 'SSH 远程连接', color: '#4d4d4d' },
  '2375': { service: 'docker', desc: 'Docker API', color: '#2496ed' },
  '9000': { service: 'php', desc: 'PHP-FPM / 应用服务', color: '#777bb4' },
}

interface ServiceInfo {
  name: string
  service: string
  desc: string
  color: string
}

const PROCESS_SERVICES: { test: RegExp; info: ServiceInfo }[] = [
  { test: /mysqld|mariadb|mariadbd/i, info: { name: 'mysql', service: 'mysql', desc: 'MySQL / MariaDB 数据库', color: '#00758f' } },
  { test: /redis/i, info: { name: 'redis', service: 'redis', desc: 'Redis 缓存', color: '#d82c20' } },
  { test: /postgres/i, info: { name: 'postgres', service: 'postgresql', desc: 'PostgreSQL 数据库', color: '#336791' } },
  { test: /mongo/i, info: { name: 'mongodb', service: 'mongodb', desc: 'MongoDB 数据库', color: '#47a248' } },
  { test: /influxd/i, info: { name: 'influxdb', service: 'influxdb', desc: 'InfluxDB 时序数据库', color: '#22adf6' } },
  { test: /caddy/i, info: { name: 'caddy', service: 'caddy', desc: 'Caddy Web 服务器', color: '#1f88c0' } },
  { test: /nginx/i, info: { name: 'nginx', service: 'nginx', desc: 'Nginx Web 服务', color: '#009639' } },
  { test: /httpd|apache/i, info: { name: 'apache', service: 'apache', desc: 'Apache Web 服务器', color: '#d22128' } },
  { test: /emqx/i, info: { name: 'emqx', service: 'emqx', desc: 'EMQX MQTT Broker', color: '#0ea5e9' } },
  { test: /mosquitto/i, info: { name: 'mosquitto', service: 'mosquitto', desc: 'Mosquitto MQTT Broker', color: '#3c5280' } },
  { test: /java/i, info: { name: 'java', service: 'java', desc: 'Java 应用', color: '#ea2d2e' } },
  { test: /docker-proxy/i, info: { name: 'docker', service: 'docker', desc: 'Docker 容器端口映射', color: '#2496ed' } },
  { test: /docker|containerd/i, info: { name: 'docker', service: 'docker', desc: 'Docker 容器服务', color: '#2496ed' } },
  { test: /node/i, info: { name: 'node', service: 'nodejs', desc: 'Node.js 应用', color: '#339933' } },
  { test: /sshd/i, info: { name: 'ssh', service: 'ssh', desc: 'SSH 远程连接', color: '#4d4d4d' } },
]

function identifyService(port: number, process: string): ServiceInfo {
  const match = PROCESS_SERVICES.find((item) => item.test.test(process))
  if (match) return match.info
  const known = KNOWN_SERVICES[String(port)]
  if (known) return { name: known.service, ...known }
  return { name: process || `端口 ${port}`, service: 'generic', desc: process ? `${process} 服务` : '自定义应用服务', color: '#64748b' }
}

const DOCKER_SERVICES: { test: RegExp; info: ServiceInfo }[] = [
  { test: /mariadb|mysql/i, info: { name: 'mysql', service: 'mysql', desc: 'MySQL / MariaDB 数据库', color: '#00758f' } },
  { test: /redis/i, info: { name: 'redis', service: 'redis', desc: 'Redis 缓存', color: '#d82c20' } },
  { test: /influxdb/i, info: { name: 'influxdb', service: 'influxdb', desc: 'InfluxDB 时序数据库', color: '#22adf6' } },
  { test: /postgres/i, info: { name: 'postgres', service: 'postgresql', desc: 'PostgreSQL 数据库', color: '#336791' } },
  { test: /mongo/i, info: { name: 'mongodb', service: 'mongodb', desc: 'MongoDB 数据库', color: '#47a248' } },
  { test: /caddy/i, info: { name: 'caddy', service: 'caddy', desc: 'Caddy Web 服务器', color: '#1f88c0' } },
  { test: /nginx/i, info: { name: 'nginx', service: 'nginx', desc: 'Nginx Web 服务', color: '#009639' } },
  { test: /emqx/i, info: { name: 'emqx', service: 'emqx', desc: 'EMQX MQTT Broker', color: '#0ea5e9' } },
  { test: /mosquitto/i, info: { name: 'mosquitto', service: 'mosquitto', desc: 'Mosquitto MQTT Broker', color: '#3c5280' } },
  { test: /openjdk|java|tomcat|jdk/i, info: { name: 'java', service: 'java', desc: 'Java 应用', color: '#ea2d2e' } },
  { test: /nginx|openresty/i, info: { name: 'nginx', service: 'nginx', desc: 'Nginx Web 服务', color: '#009639' } },
  { test: /node/i, info: { name: 'node', service: 'nodejs', desc: 'Node.js 应用', color: '#339933' } },
]

function identifyDocker(port: number, container: string, image: string): ServiceInfo {
  const text = `${container} ${image}`
  const match = DOCKER_SERVICES.find((item) => item.test.test(text))
  if (match) return { ...match.info, desc: `${match.info.desc} · 容器 ${container}` }
  const shortImage = image.split('/').pop()?.split(':')[0] || ''
  if (!container && !image) return identifyService(port, '')
  return {
    name: (container || shortImage || `端口 ${port}`).toLowerCase(),
    service: 'docker',
    desc: `Docker 容器${container ? ` ${container}` : ''}${shortImage ? ` · ${shortImage}` : ''}`,
    color: '#2496ed',
  }
}

function parseInputPorts(value: string): string[] {
  const list = value.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean)
  if (!list.length) throw new Error('请输入端口，多个端口用英文逗号分隔')
  for (const item of list) {
    const m = item.match(/^(\d+)(?:-(\d+))?$/)
    if (!m) throw new Error(`端口格式不正确：${item}（示例：80 或 8000-9000）`)
    const start = Number(m[1])
    const end = Number(m[2] || m[1])
    if (start < 1 || end > 65535 || end < start) throw new Error(`端口范围不正确：${item}`)
  }
  return list
}

function validateRule(source: string, note: string) {
  if (note && /[\r\n"']/.test(note)) throw new Error('备注不能包含换行或引号')
  const src = source.trim()
  if (src && !/^([0-9a-fA-F:.]+(?:\/\d{1,3})?)$/.test(src)) {
    throw new Error('来源请输入 IP、IPv6 或 CIDR 网段，例如 103.45.6.7/32；所有 IP 请留空')
  }
  return src
}

/** 永久配置 + 运行时同时写入，立即生效且无需 --reload；删除对已不存在的规则做幂等忽略 */
function writeBoth(kind: 'rich-rule' | 'port' | 'service', value: string, action: 'add' | 'remove'): string {
  const flag = `--${action}-${kind}=${shQuote(value)}`
  const runtime = `( firewall-cmd ${flag} >/dev/null 2>&1 || true )`
  if (action === 'remove') {
    const perm = `( o=$(firewall-cmd --permanent ${flag} 2>&1) || case "$o" in *NOT_ENABLED*|*ALREADY_DISABLED*|*INVALID_RULE*|*INVALID_PORT*|*INVALID_SERVICE*) : ;; *) printf '%s\\n' "$o" ;; esac )`
    return `${perm} && ${runtime}`
  }
  return `( firewall-cmd --permanent ${flag} && ${runtime} )`
}

/** 常见端口用途说明（用于规则列表备注列自动展示服务名） */
const PORT_USAGE_DESC: Record<string, string> = {
  '20': 'FTP 文件传输', '21': 'FTP 文件传输', '22': 'SSH 远程连接', '23': 'Telnet 远程终端',
  '25': 'SMTP 邮件发送', '53': 'DNS 域名解析', '80': 'HTTP Web 服务', '110': 'POP3 邮件接收',
  '143': 'IMAP 邮件接收', '443': 'HTTPS 加密 Web', '465': 'SMTPS 加密邮件', '587': 'SMTP 邮件提交',
  '993': 'IMAPS 加密邮件', '995': 'POP3S 加密邮件',
  '3306': 'MySQL / MariaDB 数据库', '5432': 'PostgreSQL 数据库', '6379': 'Redis 缓存', '27017': 'MongoDB 数据库',
  '9200': 'Elasticsearch 搜索', '9300': 'Elasticsearch 集群',
  '5672': 'RabbitMQ 消息队列', '15672': 'RabbitMQ 管理台',
  '1883': 'MQTT 消息服务 (EMQX)', '8883': 'MQTTS 加密消息', '8083': 'MQTT WebSocket', '18083': 'EMQX 管理后台',
  '2181': 'ZooKeeper 协调服务', '9092': 'Kafka 消息队列',
  '3389': 'Windows 远程桌面', '5900': 'VNC 远程桌面',
  '8080': 'Web 应用 / 反向代理', '8081': 'Web 应用备用端口', '8443': 'HTTPS 备用端口',
  '9090': 'Cockpit 管理面板', '9000': '应用服务 / MinIO', '8888': '宝塔面板 / Web 服务',
  '2375': 'Docker API', '2376': 'Docker TLS API',
  '1521': 'Oracle 数据库', '1433': 'SQL Server 数据库', '11211': 'Memcached 缓存', '9042': 'Cassandra 数据库',
  '9001': 'Supervisor 管理', '4848': 'GlassFish 管理',
}

const SERVICE_USAGE_DESC: Record<string, string> = {
  ssh: 'SSH 远程连接', http: 'HTTP Web 服务', https: 'HTTPS 加密 Web', ftp: 'FTP 文件传输',
  smtp: 'SMTP 邮件发送', smtps: 'SMTPS 加密邮件', 'smtp-submission': 'SMTP 邮件提交',
  imap: 'IMAP 邮件接收', imaps: 'IMAPS 加密邮件', pop3: 'POP3 邮件接收', pop3s: 'POP3S 加密邮件',
  dns: 'DNS 域名解析', dhcp: 'DHCP 地址分配', ntp: 'NTP 时间同步',
  mysql: 'MySQL / MariaDB 数据库', postgresql: 'PostgreSQL 数据库', redis: 'Redis 缓存',
  samba: 'Samba 文件共享', nfs: 'NFS 网络文件系统', rsyncd: 'Rsync 数据同步',
  docker: 'Docker 服务', dockerd: 'Docker 服务', nodejs: 'Node.js 应用', java: 'Java 应用',
  cockpit: 'Cockpit 管理面板', 'dhcpv6-client': 'DHCPv6 自动分配',
}

/** 根据规则的端口或服务名推断用途描述，未识别时返回空字符串 */
export function describeRuleService(rule: Pick<FirewallRule, 'kind' | 'raw' | 'ports'>): string {
  if (rule.kind === 'service') {
    const known = SERVICE_USAGE_DESC[rule.raw]
    if (known) return known
  }
  const firstNum = String(rule.ports || '').match(/\d+/)?.[0] || ''
  return (firstNum && PORT_USAGE_DESC[firstNum]) || ''
}

export function buildRichRuleText(action: FirewallAction, source: string, port: string, protocol: 'tcp' | 'udp'): string {
  const src = source.trim()
  return [
    'rule',
    src ? `family="${src.includes(':') ? 'ipv6' : 'ipv4'}"` : '',
    src ? `source address="${src}"` : '',
    `port port="${port}" protocol="${protocol}"`,
    action === 'allow' ? 'accept' : 'drop',
  ].filter(Boolean).join(' ')
}

/** rich rule 用来支持来源、拒绝动作、端口范围和多端口；每个端口生成一条规则 */
export function firewallAddRuleCommand(action: FirewallAction, source: string, ports: string, protocol: 'tcp' | 'udp', note: string): string {
  const src = validateRule(source, note)
  const list = parseInputPorts(ports)
  const commands = list.map((port) => writeBoth('rich-rule', buildRichRuleText(action, src, port, protocol), 'add'))
  return wrapPrivileged(commands.join(' && '))
}

export function firewallAllowPortCommand(port: number, protocol: 'tcp' | 'udp'): string {
  return wrapPrivileged(writeBoth('port', `${port}/${protocol}`, 'add'))
}

/** 批量放行端口：仅写配置与运行时，不做 --reload */
export function firewallAllowPortsCommand(ports: { port: number; protocol: 'tcp' | 'udp' }[]): string {
  if (!ports.length) throw new Error('没有可放行的端口')
  const cmds = ports.map((p) => writeBoth('port', `${p.port}/${p.protocol}`, 'add'))
  return wrapPrivileged(cmds.join(' && '))
}

export function firewallStartCommand(): string {
  return wrapPrivileged('systemctl enable --now firewalld')
}

/** 批量删除：每条同时移除永久配置与运行时规则，无需 --reload */
export function firewallRemoveRulesCommand(rules: FirewallRule[]): string {
  if (!rules.length) throw new Error('未选择规则')
  const cmds = rules.map((rule) => {
    if (rule.kind === 'service') return writeBoth('service', rule.raw, 'remove')
    if (rule.kind === 'port') return writeBoth('port', rule.raw, 'remove')
    return writeBoth('rich-rule', rule.raw, 'remove')
  })
  return wrapPrivileged(cmds.join(' ; '))
}

export function firewallRemoveRuleCommand(rule: FirewallRule): string {
  if (rule.kind === 'service') return wrapPrivileged(writeBoth('service', rule.raw, 'remove'))
  if (rule.kind === 'port') return wrapPrivileged(writeBoth('port', rule.raw, 'remove'))
  return wrapPrivileged(writeBoth('rich-rule', rule.raw, 'remove'))
}

function wrapPrivileged(command: string): string {
  // 用 sh -c 包裹完整脚本，确保 sudo 提权作用于所有子命令而不只是第一条。
  const quoted = shQuote(command)
  return `if [ "$(id -u)" -eq 0 ]; then sh -c ${quoted}; elif command -v sudo >/dev/null 2>&1; then sudo sh -c ${quoted}; else echo "需要 root 或 sudo 权限执行 firewalld 操作" >&2; exit 1; fi`
}