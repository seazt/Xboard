export type EnvAppId = 'docker' | 'node' | 'python' | 'nginx' | 'pm2' | 'git'

export interface EnvVersionOption {
  label: string
  value: string
}

export interface EnvAppMeta {
  id: EnvAppId
  name: string
  subtitle: string
  description: string
  badge: string
  color: string
  versions?: EnvVersionOption[]
  defaultVersion?: string
  note?: string
}

export interface EnvAppStatus {
  installed: boolean
  version: string
}

export type EnvStatusMap = Record<EnvAppId, EnvAppStatus>

export const ENV_APPS: EnvAppMeta[] = [
  {
    id: 'docker',
    name: 'Docker',
    subtitle: '容器运行环境',
    description: '安装 Docker 引擎并设为开机自启，安装后可直接在「Docker」面板管理容器和镜像。',
    badge: 'Dk',
    color: '#2496ed',
  },
  {
    id: 'node',
    name: 'Node.js',
    subtitle: '前端 / 后端运行时',
    description: '安装 Node.js 与 npm，用于运行网站项目、构建前端或执行 npm 脚本。',
    badge: 'Js',
    color: '#539e43',
    versions: [
      { label: '22 LTS（推荐）', value: '22' },
      { label: '20 LTS', value: '20' },
      { label: '18 LTS', value: '18' },
    ],
    defaultVersion: '22',
  },
  {
    id: 'python',
    name: 'Python 3',
    subtitle: '脚本与后端运行时',
    description: '安装 Python 3、pip 和虚拟环境组件（venv），支持部署 Python 应用和脚本。',
    badge: 'Py',
    color: '#3776ab',
  },
  {
    id: 'nginx',
    name: 'Nginx',
    subtitle: 'Web 服务器 / 反向代理',
    description: '安装 Nginx 并启动服务，用于静态网站托管、反向代理和绑定域名。',
    badge: 'Nx',
    color: '#009639',
  },
  {
    id: 'pm2',
    name: 'PM2',
    subtitle: 'Node 进程守护',
    description: '全局安装 PM2，用于后台守护 Node.js 进程、自动重启和查看运行日志。',
    badge: 'Pm',
    color: '#6b4de6',
    note: '需先安装 Node.js',
  },
  {
    id: 'git',
    name: 'Git',
    subtitle: '代码拉取工具',
    description: '安装 Git，方便后续从代码仓库克隆项目、拉取更新和部署。',
    badge: 'Git',
    color: '#f05032',
  },
]

export const ENV_APP_MAP: Record<EnvAppId, EnvAppMeta> = Object.fromEntries(
  ENV_APPS.map((app) => [app.id, app]),
) as Record<EnvAppId, EnvAppMeta>

export function emptyEnvStatusMap(): EnvStatusMap {
  return {
    docker: { installed: false, version: '' },
    node: { installed: false, version: '' },
    python: { installed: false, version: '' },
    nginx: { installed: false, version: '' },
    pm2: { installed: false, version: '' },
    git: { installed: false, version: '' },
  }
}

function normalizeNodeVersion(version?: string) {
  return ['18', '20', '22'].includes(String(version || '')) ? String(version) : '22'
}

export function envDetectCommand() {
  return [
    'echo @@docker; (docker --version 2>/dev/null | head -1 || true)',
    'echo @@node; (node -v 2>/dev/null | head -1 || true)',
    'echo @@python; (python3 --version 2>&1 | head -1 || true)',
    'echo @@nginx; (nginx -v 2>&1 | head -1 || true)',
    'echo @@pm2; (pm2 -v 2>/dev/null | tail -1 || true)',
    'echo @@git; (git --version 2>/dev/null | head -1 || true)',
  ].join('\n')
}

export function parseEnvStatuses(output: string): EnvStatusMap {
  const map = emptyEnvStatusMap()
  let current: EnvAppId | null = null
  for (const rawLine of output.replace(/\r/g, '').split('\n')) {
    const line = rawLine.trim()
    const marker = line.match(/^@@(docker|node|python|nginx|pm2|git)$/)
    if (marker) {
      current = marker[1] as EnvAppId
      continue
    }
    if (!current || !line) continue
    if (!map[current].version) map[current].version = line
  }
  for (const app of ENV_APPS) {
    map[app.id].installed = Boolean(map[app.id].version)
  }
  return map
}

function b64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]!)
  return btoa(bin)
}

function scriptPreamble(id: EnvAppId) {
  return `#!/bin/bash
set -e
export DEBIAN_FRONTEND=noninteractive
STATUS=/tmp/xb-env-${id}.status
trap 'ec=$?; if [ $ec -ne 0 ] && [ ! -f "$STATUS" ]; then echo "fail|安装过程出错（退出码 $ec），请查看日志" > "$STATUS"; fi' EXIT
log() { printf '[Xboard] %s\\n' "$*"; }
fail() { echo "[错误] $1" >&2; echo "fail|$1" > "$STATUS"; exit 1; }
SUDO=""
if [ "$(id -u)" != "0" ]; then
  command -v sudo >/dev/null 2>&1 || fail "当前不是 root 账号且系统没有 sudo"
  if ! sudo -n true 2>/dev/null; then
    fail "当前账号需要输入 sudo 密码，请使用 root 账号或配置免密 sudo 后重试"
  fi
  SUDO="sudo -n"
fi
if [ -f /etc/os-release ]; then . /etc/os-release; fi
PM=""
if command -v apt-get >/dev/null 2>&1; then PM="apt"
elif command -v dnf >/dev/null 2>&1; then PM="dnf"
elif command -v yum >/dev/null 2>&1; then PM="yum"
else fail "暂不支持当前系统（未找到 apt / dnf / yum）"; fi
log "系统：$PRETTY_NAME（包管理器：$PM）"
repo_refresh() {
  if [ "$PM" = "apt" ]; then $SUDO apt-get update -y
  else $SUDO "$PM" makecache -y >/dev/null 2>&1 || true
  fi
}
pkg_install() {
  if [ "$PM" = "apt" ]; then $SUDO apt-get install -y --no-install-recommends "$@"
  else $SUDO "$PM" install -y "$@"
  fi
}
`
}

export function dockerInstallBody() {
  return `log "开始安装 Docker..."
if command -v docker >/dev/null 2>&1; then
  log "检测到 Docker 已安装：$(docker --version 2>/dev/null || true)"
else
  installed=0
  log "尝试使用 Docker 官方安装脚本..."
  if curl -fsSL --connect-timeout 15 --max-time 60 https://get.docker.com -o /tmp/xb-get-docker.sh 2>/dev/null; then
    if $SUDO sh /tmp/xb-get-docker.sh; then installed=1; fi
  fi
  if [ "$installed" != "1" ]; then
    if [ "$PM" = "apt" ]; then
      log "官方脚本失败，改用系统源安装 docker.io..."
      repo_refresh || true
      if pkg_install docker.io; then installed=1; fi
      pkg_install docker-compose-v2 >/dev/null 2>&1 || true
    else
      log "官方脚本失败，尝试系统仓库 docker-ce..."
      if $SUDO "$PM" install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin; then installed=1; fi
    fi
  fi
  [ "$installed" = "1" ] || fail "Docker 安装失败（软件源不可达或系统不受支持）"
fi
log "设置 Docker 开机自启并启动服务..."
$SUDO systemctl enable --now docker >/dev/null 2>&1 || log "警告：systemctl 启动 Docker 失败，请检查系统是否使用 systemd"
if [ "$(id -u)" != "0" ]; then
  $SUDO usermod -aG docker "$(id -un)" >/dev/null 2>&1 || true
  log "已将当前用户加入 docker 用户组（重新登录 SSH 后生效）"
fi
command -v docker >/dev/null 2>&1 || fail "未找到 docker 命令"
docker --version
log "Docker 安装完成"
`
}

function dockerScript() {
  return scriptPreamble('docker') + dockerInstallBody() + `echo ok > "$STATUS"\n`
}

export function nodeInstallBody(version?: string) {
  const ver = normalizeNodeVersion(version)
  return `VER="${ver}"
log "开始安装 Node.js $VER LTS..."
node_ok=0
if [ "$PM" = "apt" ]; then
  log "尝试使用 NodeSource 官方源..."
  if curl -fsSL --connect-timeout 15 --max-time 90 "https://deb.nodesource.com/setup_$VER.x" -o /tmp/xb-ns.sh 2>/dev/null; then
    if $SUDO bash /tmp/xb-ns.sh && $SUDO apt-get install -y nodejs; then node_ok=1; fi
  fi
else
  log "尝试使用 NodeSource 官方源..."
  if curl -fsSL --connect-timeout 15 --max-time 90 "https://rpm.nodesource.com/setup_$VER.x" -o /tmp/xb-ns.sh 2>/dev/null; then
    if $SUDO bash /tmp/xb-ns.sh && $SUDO "$PM" install -y nodejs; then node_ok=1; fi
  fi
fi
if [ "$node_ok" != "1" ]; then
  log "NodeSource 安装失败，改用官方压缩包安装..."
  arch=$(uname -m)
  case "$arch" in
    x86_64|amd64) narch=x64 ;;
    aarch64|arm64) narch=arm64 ;;
    *) fail "不支持的 CPU 架构：$arch" ;;
  esac
  file=""
  for base in https://nodejs.org/dist https://npmmirror.com/mirrors/node; do
    sums=$(curl -fsSL --connect-timeout 15 --max-time 30 "$base/latest-v$VER.x/SHASUMS256.txt" 2>/dev/null || true)
    file=$(printf '%s\\n' "$sums" | awk '{print $2}' | grep -E "^node-v[0-9.]+-linux-$narch\\.tar\\.gz$" | head -1 || true)
    if [ -n "$file" ]; then break; fi
  done
  [ -n "$file" ] || fail "无法获取 Node.js $VER 下载地址（网络不可达）"
  downloaded=0
  for base in https://nodejs.org/dist https://npmmirror.com/mirrors/node; do
    log "下载 $file ..."
    if curl -fL --connect-timeout 15 --max-time 600 "$base/latest-v$VER.x/$file" -o "/tmp/$file"; then downloaded=1; break; fi
  done
  [ "$downloaded" = "1" ] || fail "下载 Node.js 安装包失败"
  dir="\${file%.tar.gz}"
  $SUDO rm -rf "/usr/local/lib/nodejs/$dir"
  $SUDO mkdir -p /usr/local/lib/nodejs
  $SUDO tar -xzf "/tmp/$file" -C /usr/local/lib/nodejs
  for bin in node npm npx corepack; do
    if [ -e "/usr/local/lib/nodejs/$dir/bin/$bin" ]; then
      $SUDO ln -sf "/usr/local/lib/nodejs/$dir/bin/$bin" "/usr/local/bin/$bin"
    fi
  done
  rm -f "/tmp/$file"
  hash -r 2>/dev/null || true
fi
command -v node >/dev/null 2>&1 || fail "Node.js 安装后仍找不到 node 命令"
log "Node.js 版本：$(node -v)"
log "npm 版本：$(npm -v)"
log "Node.js 安装完成"
`
}

function nodeScript(version?: string) {
  return scriptPreamble('node') + nodeInstallBody(version) + `echo ok > "$STATUS"\n`
}

export function pythonInstallBody() {
  return `log "开始安装 Python 3..."
repo_refresh
if [ "$PM" = "apt" ]; then
  pkg_install python3 python3-pip python3-venv
else
  pkg_install python3 python3-pip
fi
command -v python3 >/dev/null 2>&1 || fail "Python 3 安装后仍找不到 python3 命令"
python3 --version
python3 -m pip --version 2>/dev/null || log "提示：pip 可能未安装成功，可按需手动检查"
log "Python 3 安装完成"
`
}

function pythonScript() {
  return scriptPreamble('python') + pythonInstallBody() + `echo ok > "$STATUS"\n`
}

export function nginxInstallBody() {
  return `log "开始安装 Nginx..."
repo_refresh
pkg_install nginx
log "设置 Nginx 开机自启并启动服务..."
$SUDO systemctl enable --now nginx >/dev/null 2>&1 || log "警告：systemctl 启动 Nginx 失败，请检查系统是否使用 systemd"
command -v nginx >/dev/null 2>&1 || fail "Nginx 安装后仍找不到 nginx 命令"
nginx -v 2>&1 | head -1
log "Nginx 安装完成"
`
}

function nginxScript() {
  return scriptPreamble('nginx') + nginxInstallBody() + `echo ok > "$STATUS"\n`
}

export function pm2InstallBody() {
  return `log "检查 Node.js 环境..."
command -v node >/dev/null 2>&1 || fail "请先安装 Node.js，再安装 PM2"
command -v npm >/dev/null 2>&1 || fail "未找到 npm，请先安装 Node.js"
log "当前 Node.js：$(node -v)"
if command -v pm2 >/dev/null 2>&1; then
  log "检测到 PM2 已安装：$(pm2 -v 2>/dev/null | tail -1)"
else
  log "全局安装 PM2..."
  if ! $SUDO npm install -g pm2 --no-audit --no-fund; then
    log "默认 npm 源失败，改用 npmmirror 源重试..."
    $SUDO npm install -g pm2 --no-audit --no-fund --registry=https://registry.npmmirror.com
  fi
fi
hash -r 2>/dev/null || true
command -v pm2 >/dev/null 2>&1 || fail "PM2 安装后仍找不到 pm2 命令，请检查 npm 全局 bin 路径"
pm2 -v 2>/dev/null | tail -1
log "PM2 安装完成"
`
}

function pm2Script() {
  return scriptPreamble('pm2') + pm2InstallBody() + `echo ok > "$STATUS"\n`
}

export function gitInstallBody() {
  return `log "开始安装 Git..."
repo_refresh
pkg_install git
command -v git >/dev/null 2>&1 || fail "Git 安装后仍找不到 git 命令"
git --version
log "Git 安装完成"
`
}

function gitScript() {
  return scriptPreamble('git') + gitInstallBody() + `echo ok > "$STATUS"\n`
}

function buildEnvScript(app: EnvAppId, version?: string) {
  switch (app) {
    case 'docker':
      return dockerScript()
    case 'node':
      return nodeScript(version || '22')
    case 'python':
      return pythonScript()
    case 'nginx':
      return nginxScript()
    case 'pm2':
      return pm2Script()
    case 'git':
      return gitScript()
  }
}

/** 把安装脚本放到服务器后台执行并立即返回，前端通过 envInstallPollCommand 轮询进度 */
export function envInstallLaunchCommand(app: EnvAppId, version?: string) {
  const script = buildEnvScript(app, version)
  const b64 = b64Utf8(script)
  return [
    `rm -f /tmp/xb-env-${app}.log /tmp/xb-env-${app}.status`,
    `printf %s '${b64}' | base64 -d > /tmp/xb-env-${app}.sh`,
    `setsid nohup /bin/bash /tmp/xb-env-${app}.sh > /tmp/xb-env-${app}.log 2>&1 < /dev/null & echo XB_ENV_STARTED`,
  ].join('\n')
}

export type EnvInstallState = 'running' | 'ok' | 'fail'

export interface EnvInstallPollResult {
  log: string
  state: EnvInstallState
  message: string
}

export function envInstallPollCommand(app: EnvAppId) {
  const log = `/tmp/xb-env-${app}.log`
  const status = `/tmp/xb-env-${app}.status`
  return [
    `echo XB_ENV_LOG_BEGIN; if [ -f "${log}" ]; then tail -n 160 "${log}"; else echo XB_ENV_LOG_MISSING; fi; echo XB_ENV_LOG_END`,
    `echo XB_ENV_STATUS_BEGIN; if [ -f "${status}" ]; then cat "${status}"; else echo running; fi; echo XB_ENV_STATUS_END`,
  ].join('\n')
}

export function parseEnvInstallPoll(output: string): EnvInstallPollResult {
  const text = output.replace(/\r/g, '')
  const logMatch = text.match(/XB_ENV_LOG_BEGIN\n?([\s\S]*?)\n?XB_ENV_LOG_END/)
  const statusMatch = text.match(/XB_ENV_STATUS_BEGIN\n?([\s\S]*?)\n?XB_ENV_STATUS_END/)
  const log = (logMatch?.[1] || '').replace(/^XB_ENV_LOG_MISSING$/m, '').trim()
  const statusLine = (statusMatch?.[1] || 'running').trim().split('\n').filter(Boolean).pop() || 'running'
  if (statusLine === 'ok') return { log, state: 'ok', message: '' }
  if (statusLine.startsWith('fail|')) return { log, state: 'fail', message: statusLine.slice(5).trim() || '安装失败' }
  return { log, state: 'running', message: '' }
}