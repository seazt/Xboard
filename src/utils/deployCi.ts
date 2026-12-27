import type { DeployProject } from '@/stores/deployProjects'
import { cwdAliveSnippet, killAppLeftoversScript, sanitizeAppName } from '@/utils/remoteSites'

function shQuote(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

const APP_KINDS = ['node', 'go', 'python', 'net', 'java']

function defaultStartCmd(project: DeployProject, name: string) {
  switch (project.kind) {
    case 'node':
      return 'npm start'
    case 'go':
      return `./${name}`
    case 'python':
      return 'python3 app.py'
    case 'net':
      return 'dotnet run'
    default:
      return ''
  }
}

export function startDeployCommand(project: DeployProject) {
  const safeId = project.id.replace(/[^\w.-]/g, '_') || 'job'
  const log = `/tmp/xb-d-${safeId}.log`
  const flag = `/tmp/xb-d-${safeId}.status`
  const job = `/tmp/xb-d-${safeId}.job.sh`
  const name = sanitizeAppName(project.name)
  const path = project.path.trim() || `/www/wwwroot/${name}`
  const branch = project.branch.trim() || 'main'
  const port = project.port.trim().replace(/[^\d]/g, '') || '8080'
  const isApp = APP_KINDS.includes(project.kind)
  const appLog = `${path}/app.log`
  const startCmd = project.startCmd.trim() || defaultStartCmd(project, name)
  const steps: string[] = [
    `echo "== xboard deploy $(date '+%F %T') =="`,
    `echo "project=${name} kind=${project.kind}"`,
    `mkdir -p ${shQuote(path)}`,
    `cd ${shQuote(path)}`,
  ]
  if (project.kind !== 'proxy' && project.gitUrl.trim()) {
    steps.push(
      `if [ -d .git ]; then git fetch --all --prune; git checkout ${shQuote(branch)}; git pull --ff-only origin ${shQuote(branch)}; else git clone --branch ${shQuote(branch)} ${shQuote(project.gitUrl.trim())} .; fi`,
    )
  }
  if (project.buildCmd.trim()) {
    steps.push(`echo "== build =="`, project.buildCmd.trim())
  }
  if (project.kind === 'proxy' && project.domain && project.proxyTarget) {
    const conf = [
      'server {',
      '  listen 80;',
      `  server_name ${project.domain};`,
      '  location / {',
      `    proxy_pass ${project.proxyTarget.replace(/\/?$/, '/')};`,
      '    proxy_set_header Host $host;',
      '    proxy_set_header X-Real-IP $remote_addr;',
      '    proxy_http_version 1.1;',
      '    proxy_set_header Upgrade $http_upgrade;',
      '    proxy_set_header Connection "upgrade";',
      '  }',
      '}',
    ].join('\n')
    steps.push(
      `if [ -d /www/server/panel/vhost/nginx ]; then C=/www/server/panel/vhost/nginx/${name}.conf; else mkdir -p /etc/nginx/conf.d; C=/etc/nginx/conf.d/${name}.conf; fi`,
      `printf %s ${shQuote(conf)} > "$C"`,
      `(nginx -t && nginx -s reload) && echo nginx reloaded`,
    )
  }
  if (startCmd && !isApp) {
    steps.push(`echo "== start =="`, `export NAME=${shQuote(name)} PORT=${shQuote(port)}`, startCmd)
  } else if (startCmd) {
    // app 类：先按工作目录停掉旧进程，再后台脱离启动，避免旧进程占着端口导致新进程起不来；
    // 启动后校验端口/进程是否真的活着，没起来就让部署明确失败（而不是一直“部署中/已完成”）
    steps.push(
      `echo "== stop old process =="`,
      `D=${shQuote(path)}; DD=$(cd "$D" 2>/dev/null && pwd -P); [ -n "$DD" ] || DD="$D"`,
      ...killAppLeftoversScript(name, false),
      'sleep 0.5',
      ...killAppLeftoversScript(name, true),
      `export NAME=${shQuote(name)} PORT=${shQuote(port)}`,
      `echo "== start =="`,
      `echo ${shQuote(`[Deploy] 启动：${startCmd}`)}`,
      `setsid nohup /bin/bash -c ${shQuote(startCmd)} >> ${shQuote(appLog)} 2>&1 < /dev/null &`,
    )
    if (port) {
      steps.push(
        `ok=""; i=0`,
        'while [ $i -lt 40 ]; do',
        `  if ss -lnt 2>/dev/null | grep -qE ${shQuote(`[:.]${port}[[:space:]]`)}; then ok=1; break; fi`,
        '  i=$((i+1))',
        '  if [ $i -ge 6 ]; then',
        ...cwdAliveSnippet('    '),
        '    if [ -z "$alive" ]; then break; fi',
        '  fi',
        '  sleep 0.5',
        'done',
        'if [ -z "$ok" ]; then',
        `  echo ${shQuote(`[Deploy] 启动失败：端口 ${port} 未监听，最近日志：`)}`,
        `  tail -n 30 ${shQuote(appLog)} 2>/dev/null || true`,
        '  exit 1',
        'fi',
        `echo ${shQuote(`[Deploy] 端口 ${port} 已监听`)}`,
      )
    } else {
      steps.push(
        'sleep 1.5',
        ...cwdAliveSnippet(),
        'if [ -z "$alive" ]; then',
        `  echo ${shQuote('[Deploy] 启动失败：进程已退出，最近日志：')}`,
        `  tail -n 30 ${shQuote(appLog)} 2>/dev/null || true`,
        '  exit 1',
        'fi',
      )
    }
  }
  steps.push(`echo "== done $(date '+%F %T') =="`, `echo ok > ${flag}`)
  const body = [`set -e`, `trap 'echo fail > ${flag}; exit 1' ERR`, ...steps].join('\n')
  return [
    `rm -f ${flag}`,
    `echo running > ${flag}`,
    `printf %s ${shQuote(body)} > ${job}`,
    `echo "== $(date '+%F %T') start ==" > ${log}`,
    `setsid nohup bash ${job} >> ${log} 2>&1 < /dev/null & echo $!`,
  ].join('; ')
}

export function deployStatusCommand(id: string) {
  const safeId = id.replace(/[^\w.-]/g, '_') || 'job'
  const log = `/tmp/xb-d-${safeId}.log`
  const flag = `/tmp/xb-d-${safeId}.status`
  return `echo XB_STATUS=$(cat ${flag} 2>/dev/null || echo idle); echo XB_LOG_BEGIN; tail -n 160 ${log} 2>/dev/null; echo XB_LOG_END`
}

export function probeProjectCommand(project: DeployProject) {
  const name = sanitizeAppName(project.name)
  const path = project.path.trim() || `/www/wwwroot/${name}`
  const port = project.port.trim().replace(/[^\d]/g, '')
  const parts = [
    `D=${shQuote(path)}; DD=$(cd "$D" 2>/dev/null && pwd -P); [ -n "$DD" ] || DD="$D"; PID=""`,
    // 优先按进程工作目录匹配（npm/pm2 启动的进程 argv 里通常没有项目名）
    'for p in /proc/[0-9]*; do',
    '  pid=${p#/proc/}; if [ "$pid" = "$$" ]; then continue; fi; [ -L "$p/cwd" ] || continue',
    '  cwd=$(readlink "$p/cwd" 2>/dev/null || true); [ "$cwd" = "$D" ] || [ "$cwd" = "$DD" ] || continue',
    `  cmd=$(tr '\\0' ' ' < "$p/cmdline" 2>/dev/null || true)`,
    '  exe=${cmd%% *}; exe=${exe##*/}',
    '  case "$exe" in sh|bash|dash|zsh|ash|ksh|fish|su|setsid|nohup|env|timeout) continue ;; esac',
    '  PID=$pid; break',
    'done',
  ]
  if (port) {
    parts.push(
      // 工作目录没匹配到时，用监听该端口的进程 PID 兜底（需要 root 才能看到 pid）
      `if [ -z "$PID" ]; then PID=$(ss -lntp 2>/dev/null | grep -E ${shQuote(`[:.]${port}[[:space:]]`)} | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2); fi`,
      `echo XB_PORT_OPEN=$(ss -lnt 2>/dev/null | grep -cE ${shQuote(`[:.]${port}[[:space:]]`)} || true)`,
    )
  }
  parts.push('echo XB_PID=$PID')
  if (project.kind === 'node') parts.push('echo XB_NODE=$(node -v 2>/dev/null)')
  if (project.kind === 'php') parts.push('echo XB_PHP=$(php -v 2>/dev/null | head -1)')
  return parts.join('\n')
}

/** 日志弹窗读取：部署任务日志 / 安装日志 / 应用运行日志 */
export function readProjectLogCommand(project: DeployProject, lines = 160) {
  const safeId = project.id.replace(/[^\w.-]/g, '_') || 'job'
  const safeName = sanitizeAppName(project.name)
  const path = project.path.trim() || `/www/wwwroot/${safeName}`
  const jobLog = `/tmp/xb-d-${safeId}.log`
  const addLog = `/tmp/xb-add-${safeName}.log`
  const appLog = `${path}/app.log`
  return [
    `echo '===== 部署 / 安装日志 ====='`,
    `if [ -s ${shQuote(jobLog)} ]; then tail -n ${lines} ${shQuote(jobLog)}`,
    `elif [ -s ${shQuote(addLog)} ]; then tail -n ${lines} ${shQuote(addLog)}`,
    `else echo ${shQuote('（暂无部署日志：可能尚未部署过，或服务器临时日志已清理）')}; fi`,
    `echo ''`,
    `echo ${shQuote('===== 应用运行日志（app.log）=====')}`,
    `if [ -s ${shQuote(appLog)} ]; then tail -n ${lines} ${shQuote(appLog)}`,
    `else echo ${shQuote('（暂无应用日志）')}; fi`,
  ].join('\n')
}

/** 启动/停止项目（列表里的「启动/停止」按钮和状态点击） */
export function controlProjectCommand(project: DeployProject, action: 'start' | 'stop') {
  const name = sanitizeAppName(project.name)
  const path = project.path.trim() || `/www/wwwroot/${name}`
  const port = project.port.trim().replace(/[^\d]/g, '')
  const appLog = `${path}/app.log`
  const base = [
    `D=${shQuote(path)}; DD=$(cd "$D" 2>/dev/null && pwd -P); [ -n "$DD" ] || DD="$D"`,
    `if command -v systemctl >/dev/null 2>&1; then systemctl stop ${shQuote(`xb-${name}`)} >/dev/null 2>&1 || true; fi`,
    ...killAppLeftoversScript(name, false),
    'sleep 0.6',
    ...killAppLeftoversScript(name, true),
  ]
  if (action === 'stop') {
    const lines = [
      ...base,
      `if [ -n ${shQuote(port)} ] && ss -lnt 2>/dev/null | grep -qE ${shQuote(`[:.]${port}[[:space:]]`)}; then`,
      `  echo ${shQuote(`XB_CTL_OK:已停止 ${name}（端口 ${port} 仍被其他进程监听，请检查占用）`)}`,
      'else',
      `  echo ${shQuote(`XB_CTL_OK:已停止 ${name}`)}`,
      'fi',
    ]
    return lines.join('\n')
  }
  const startCmd = project.startCmd.trim() || defaultStartCmd(project, name)
  if (!startCmd) return `echo ${shQuote('XB_CTL_FAIL:没有可用的启动命令，请先在设置里填写')}`
  const lines = [
    ...base,
    `if [ ! -d "$D" ]; then echo ${shQuote(`XB_CTL_FAIL:项目目录不存在：${path}`)}; exit 0; fi`,
    `cd "$D" || { echo ${shQuote('XB_CTL_FAIL:无法进入项目目录')}; exit 0; }`,
    `export NAME=${shQuote(name)} PORT=${shQuote(port || '8080')}`,
    `setsid nohup /bin/bash -c ${shQuote(startCmd)} >> ${shQuote(appLog)} 2>&1 < /dev/null &`,
  ]
  if (port) {
    lines.push(
      `ok=""; i=0`,
      'while [ $i -lt 40 ]; do',
      `  if ss -lnt 2>/dev/null | grep -qE ${shQuote(`[:.]${port}[[:space:]]`)}; then ok=1; break; fi`,
      '  i=$((i+1))',
      '  if [ $i -ge 6 ]; then',
      ...cwdAliveSnippet('    '),
      '    if [ -z "$alive" ]; then break; fi',
      '  fi',
      '  sleep 0.5',
      'done',
      `if [ -z "$ok" ]; then echo ${shQuote(`XB_CTL_FAIL:启动后端口 ${port} 未监听，最近日志：`)}"$(tail -n 5 ${shQuote(appLog)} 2>/dev/null | tr '\\n' ' ')"; else echo ${shQuote(`XB_CTL_OK:已启动 ${name}`)}; fi`,
    )
  } else {
    lines.push(
      'sleep 1.5',
      ...cwdAliveSnippet(),
      `if [ -n "$alive" ]; then echo ${shQuote(`XB_CTL_OK:已启动 ${name}`)}; else echo ${shQuote('XB_CTL_FAIL:进程启动后立即退出，最近日志：')}"$(tail -n 5 ${shQuote(appLog)} 2>/dev/null | tr '\\n' ' ')"; fi`,
    )
  }
  return lines.join('\n')
}

export function parseDeployStatus(raw: string) {
  const status = (raw.match(/XB_STATUS=(\w+)/)?.[1] || 'idle') as 'idle' | 'running' | 'ok' | 'fail'
  const begin = raw.indexOf('XB_LOG_BEGIN')
  const end = raw.indexOf('XB_LOG_END')
  const log =
    begin >= 0 && end > begin ? raw.slice(begin + 'XB_LOG_BEGIN'.length, end).trim() : raw.trim()
  const mapped = status === 'ok' ? 'success' : status === 'fail' ? 'fail' : status === 'running' ? 'running' : 'idle'
  return { status: mapped as 'idle' | 'running' | 'success' | 'fail', log }
}

export function parseProbe(raw: string) {
  return {
    pid: raw.match(/XB_PID=(\S*)/)?.[1] || '',
    node: raw.match(/XB_NODE=(\S+)/)?.[1] || '',
    php: raw.match(/XB_PHP=(.+)/)?.[1]?.trim() || '',
    portOpen: /XB_PORT_OPEN=([1-9]\d*)/.test(raw),
  }
}