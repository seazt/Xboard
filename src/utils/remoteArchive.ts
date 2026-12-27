/**
 * 远程 Linux 压缩包安装模式（与本机安装一致：下载官方包 → 解压到指定目录 → 直接运行二进制）。
 * 覆盖范围：上游 FlyEnv 有 Linux 包的软件 + 官方提供现成 Linux 包的软件（版本表由后台维护并同步）。
 * 版本信息统一由后台 xb_soft_versions（os=linux, arch=x86/arm）维护，客户端不再内置兜底版本。
 * 其中 Redis / Memcached / Git / Apache 官方仅提供源码，由客户端在服务器上自动编译安装；
 * Erlang 使用 Hex 官方预编译包，解压后执行内置 Install 脚本生成启动文件。
 */

export type RemoteArch = 'x86' | 'arm'

export interface RemoteArchiveVersion {
  version: string
  mVersion?: string
  url: string
  mirrorUrl?: string
}

export const XB_BASE = '/opt/xboard'
export const XB_DEFAULT_INSTALL_ROOT = '/opt/xboard/softs'
export const XB_RUNTIME_ROOT = '/opt/xboard/runtime'
export const XB_REG_DIR = '/opt/xboard/registry'

export const ARCHIVE_APP_IDS = [
  'mysql',
  'mariadb',
  'mongodb',
  'rabbitmq',
  'nginx',
  'caddy',
  'docker',
  'tomcat',
  'node',
  'python',
  'php',
  'java',
  'maven',
  'go',
  'redis',
  'memcached',
  'apache',
  'git',
  'erlang',
] as const

const ARCHIVE_APP_SET = new Set<string>(ARCHIVE_APP_IDS)
/** 官方只提供源码、安装时需要自动编译的软件 */
export const SOURCE_BUILD_APP_IDS = ['redis', 'memcached', 'apache', 'git'] as const
const SOURCE_BUILD_APP_SET = new Set<string>(SOURCE_BUILD_APP_IDS)

export function isArchiveApp(id: string): boolean {
  return ARCHIVE_APP_SET.has(id)
}

export function isSourceBuildApp(id: string): boolean {
  return SOURCE_BUILD_APP_SET.has(id)
}

function shq(text: string): string {
  return `'${String(text).replace(/'/g, `'"'"'`)}'`
}

export function archiveRegFileName(appId: string, version: string): string {
  const safe = String(version).replace(/[^A-Za-z0-9._-]/g, '_')
  return `${appId}__${safe}.meta`
}

function appBinNames(appId: string): string[] {
  switch (appId) {
    case 'nginx':
      return ['nginx']
    case 'caddy':
      return ['caddy']
    case 'tomcat':
      return ['catalina.sh']
    case 'docker':
      return ['dockerd', 'docker']
    case 'mysql':
      return ['mysqld']
    case 'mariadb':
      return ['mysqld', 'mariadbd']
    case 'mongodb':
      return ['mongod']
    case 'rabbitmq':
      return ['rabbitmq-server']
    case 'java':
      return ['java']
    case 'go':
      return ['go']
    case 'maven':
      return ['mvn']
    case 'node':
      return ['node']
    case 'python':
      return ['python3', 'python']
    case 'php':
      // static-php-cli 的 FPM 包只带 php-fpm 一个可执行文件
      return ['php', 'php-fpm']
    case 'redis':
      return ['redis-server']
    case 'memcached':
      return ['memcached']
    case 'apache':
      return ['httpd']
    case 'git':
      return ['git']
    case 'erlang':
      return ['erl']
    default:
      return [appId]
  }
}

/** 安装后的运行控制片段（ctl.sh 在安装时写入运行目录，用于启停与读取版本/配置路径） */
function ctlScript(appId: string): string {
  const head = `#!/bin/bash
# 由 Xboard 安装时自动生成，请勿手动修改（升级/重装会覆盖）
xb_running() { [ -f "$1" ] && kill -0 "$(cat "$1" 2>/dev/null)" 2>/dev/null; }
xb_launch() { local pf="$1" lf="$2"; shift 2; mkdir -p "$(dirname "$pf")"; setsid nohup "$@" >> "$lf" 2>&1 < /dev/null & echo $! > "$pf"; }
xb_stop_pid() { local pf="$1" pid; [ -f "$pf" ] || return 0; pid=$(cat "$pf" 2>/dev/null || true); if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then kill "$pid" 2>/dev/null || true; for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done; kill -9 "$pid" 2>/dev/null || true; fi; rm -f "$pf"; }
xb_wait_start() { local pf="$1" lf="$2" i; for i in 1 2 3 4 5 6 7 8 9 10; do if xb_running "$pf"; then return 0; fi; sleep 0.5; done; echo "启动失败，最近日志：" >&2; tail -n 20 "$lf" >&2 2>/dev/null || true; return 1; }
xb_java_home() {
  local f line best=""
  for f in /opt/xboard/registry/java__*.meta; do
    [ -f "$f" ] || continue
    line=$( ( . "$f"; echo "$VER|$DIR" ) )
    if [ -x "$(echo "$line" | cut -d'|' -f2)/bin/java" ]; then best="$best
$line"; fi
  done
  if [ -n "$best" ]; then echo "$best" | sort -rV | head -1 | cut -d'|' -f2; return 0; fi
  if command -v java >/dev/null 2>&1; then dirname "$(dirname "$(readlink -f "$(command -v java)")")"; return 0; fi
  return 1
}
`
  switch (appId) {
    case 'nginx':
      return `${head}ctl_start() { mkdir -p "$RT/www" "$RT/temp" "$RT/logs"; xb_launch "$RT/run.pid" "$RT/error.log" "$BIN" -p "$RT" -c "$RT/nginx.conf" -g "daemon off;"; xb_wait_start "$RT/run.pid" "$RT/error.log"; }
ctl_stop() { xb_stop_pid "$RT/run.pid"; }
ctl_version() { "$BIN" -v 2>&1 | head -1; }
ctl_cfg() { echo "$RT/nginx.conf"; }
`
    case 'caddy':
      return `${head}ctl_start() { mkdir -p "$RT/data" "$RT/config"; HOME="$RT" XDG_DATA_HOME="$RT/data" XDG_CONFIG_HOME="$RT/config" xb_launch "$RT/run.pid" "$RT/caddy.log" "$BIN" run --config "$RT/Caddyfile" --adapter caddyfile; xb_wait_start "$RT/run.pid" "$RT/caddy.log"; }
ctl_stop() { xb_stop_pid "$RT/run.pid"; }
ctl_version() { "$BIN" version 2>/dev/null | head -1; }
ctl_cfg() { echo "$RT/Caddyfile"; }
`
    case 'tomcat':
      return `${head}ctl_start() {
  local jh
  jh=$(xb_java_home) || { echo "未找到 Java，请先安装 Java（OpenJDK）" >&2; return 1; }
  mkdir -p "$RT/temp"
  export JAVA_HOME="$jh" CATALINA_HOME="$DIR" CATALINA_BASE="$DIR" CATALINA_TMPDIR="$RT/temp"
  xb_launch "$RT/run.pid" "$RT/catalina.log" "$DIR/bin/catalina.sh" run
  xb_wait_start "$RT/run.pid" "$RT/catalina.log"
}
ctl_stop() { xb_stop_pid "$RT/run.pid"; }
ctl_version() { grep -o 'Apache Tomcat Version [0-9.]*' "$DIR/RELEASE-NOTES" 2>/dev/null | head -1 || echo "Tomcat $APP_VER"; }
ctl_cfg() { echo "$DIR/conf/server.xml"; }
`
    case 'docker':
      return `${head}ctl_start() {
  mkdir -p "$RT/data" "$RT/exec"
  export PATH="$DIR:$PATH"
  xb_launch "$RT/run.pid" "$RT/dockerd.log" "$DIR/dockerd" --data-root "$RT/data" --exec-root "$RT/exec" --pidfile "$RT/dockerd.pid" --host "unix:///var/run/docker.sock"
  xb_wait_start "$RT/run.pid" "$RT/dockerd.log"
}
ctl_stop() { local pid; pid=$(cat "$RT/run.pid" 2>/dev/null || true); if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then kill "$pid" 2>/dev/null || true; for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done; kill -9 "$pid" 2>/dev/null || true; fi; rm -f "$RT/run.pid" "$RT/dockerd.pid"; }
ctl_version() { "$DIR/docker" --version 2>/dev/null | head -1; }
ctl_cfg() { echo "/etc/docker/daemon.json"; }
`
    case 'mysql':
    case 'mariadb':
      return `${head}ctl_start() {
  mkdir -p "$RT/data" "$RT/logs"
  xb_launch "$RT/run.pid" "$RT/console.log" "$DIR/bin/mysqld" --defaults-file="$RT/my.cnf" --user=root
  xb_wait_start "$RT/run.pid" "$RT/console.log"
}
ctl_stop() { xb_stop_pid "$RT/run.pid"; }
ctl_version() { "$DIR/bin/mysqld" --version 2>/dev/null | head -1; }
ctl_cfg() { echo "$RT/my.cnf"; }
`
    case 'mongodb':
      return `${head}ctl_start() {
  mkdir -p "$RT/data"
  xb_launch "$RT/run.pid" "$RT/mongod.log" "$DIR/bin/mongod" --config "$RT/mongod.conf"
  xb_wait_start "$RT/run.pid" "$RT/mongod.log"
}
ctl_stop() { xb_stop_pid "$RT/run.pid"; }
ctl_version() { "$DIR/bin/mongod" --version 2>/dev/null | head -1; }
ctl_cfg() { echo "$RT/mongod.conf"; }
`
    case 'php':
      return `${head}ctl_start() {
  [ -n "$BIN_FPM" ] && [ -x "$BIN_FPM" ] || { echo "未找到 php-fpm 可执行文件" >&2; return 1; }
  PHPRC="$RT" xb_launch "$RT/run.pid" "$RT/php-fpm.log" "$BIN_FPM" -y "$RT/php-fpm.conf" -c "$RT/php.ini" -F -R
  xb_wait_start "$RT/run.pid" "$RT/php-fpm.log"
}
ctl_stop() { xb_stop_pid "$RT/run.pid"; }
ctl_version() { "$BIN" -v 2>/dev/null | head -1; }
ctl_cfg() { echo "$RT/php.ini"; }
`
    case 'rabbitmq':
      return `${head}ctl_start() {
  export RABBITMQ_MNESIA_BASE="$RT/mnesia" RABBITMQ_LOG_BASE="$RT/log" RABBITMQ_CONFIG_FILE="$RT/rabbitmq" RABBITMQ_ENABLED_PLUGINS_FILE="$RT/enabled_plugins" RABBITMQ_PID_FILE="$RT/run.pid" RABBITMQ_NODENAME="rabbit@localhost" HOME="$RT"
  mkdir -p "$RT/mnesia" "$RT/log"
  rm -f "$RT/run.pid"
  "$DIR/sbin/rabbitmq-server" -detached >> "$RT/console.log" 2>&1 || return 1
  xb_wait_start "$RT/run.pid" "$RT/console.log"
}
ctl_stop() {
  export RABBITMQ_NODENAME="rabbit@localhost" HOME="$RT"
  "$DIR/sbin/rabbitmqctl" stop >/dev/null 2>&1 || true
  sleep 1
  xb_stop_pid "$RT/run.pid"
}
ctl_version() { echo "RabbitMQ $APP_VER"; }
ctl_cfg() { echo "$RT/rabbitmq.conf"; }
`
    case 'java':
      return `${head}ctl_version() { "$DIR/bin/java" -version 2>&1 | head -1; }
ctl_cfg() { echo ""; }
`
    case 'maven':
      return `${head}ctl_version() { local jh; jh=$(xb_java_home || true); JAVA_HOME="$jh" "$DIR/bin/mvn" -v 2>/dev/null | head -1; }
ctl_cfg() { echo ""; }
`
    case 'go':
      return `${head}ctl_version() { "$DIR/bin/go" version 2>/dev/null | head -1; }
ctl_cfg() { echo ""; }
`
    case 'node':
      return `${head}ctl_version() { "$DIR/bin/node" -v 2>/dev/null | head -1; }
ctl_cfg() { echo ""; }
`
    case 'python':
      return `${head}ctl_version() { "$DIR/bin/python3" --version 2>&1 | head -1; }
ctl_cfg() { echo ""; }
`
    case 'redis':
      return `${head}ctl_start() {
  mkdir -p "$RT/data"
  xb_launch "$RT/run.pid" "$RT/redis.log" "$BIN" "$RT/redis.conf"
  xb_wait_start "$RT/run.pid" "$RT/redis.log"
}
ctl_stop() { xb_stop_pid "$RT/run.pid"; }
ctl_version() { "$BIN" --version 2>/dev/null | head -1; }
ctl_cfg() { echo "$RT/redis.conf"; }
`
    case 'memcached':
      return `${head}ctl_start() {
  local u="" mem=256
  [ "$(id -u)" = "0" ] && u="-u root"
  [ -f "$RT/memcached.conf" ] && . "$RT/memcached.conf"
  xb_launch "$RT/run.pid" "$RT/memcached.log" "$BIN" $u -p "$PORT" -l 127.0.0.1 -m "\${MEM_MB:-$mem}" -vv
  xb_wait_start "$RT/run.pid" "$RT/memcached.log"
}
ctl_stop() { xb_stop_pid "$RT/run.pid"; }
ctl_version() { "$BIN" -h 2>&1 | head -1; }
ctl_cfg() { echo "$RT/memcached.conf"; }
`
    case 'apache':
      return `${head}ctl_start() {
  mkdir -p "$RT"
  export LD_LIBRARY_PATH="$DIR/lib:\${LD_LIBRARY_PATH:-}"
  xb_launch "$RT/run.pid" "$RT/httpd.log" "$DIR/bin/httpd" -f "$DIR/conf/httpd.conf" -DFOREGROUND
  xb_wait_start "$RT/run.pid" "$RT/httpd.log"
}
ctl_stop() { xb_stop_pid "$RT/run.pid"; }
ctl_version() { LD_LIBRARY_PATH="$DIR/lib:\${LD_LIBRARY_PATH:-}" "$DIR/bin/httpd" -v 2>&1 | head -1; }
ctl_cfg() { echo "$DIR/conf/httpd.conf"; }
`
    case 'git':
      return `${head}ctl_version() { "$DIR/bin/git" --version 2>/dev/null | head -1; }
ctl_cfg() { echo ""; }
`
    case 'erlang':
      return `${head}ctl_version() { "$DIR/bin/erl" -noshell -eval 'io:format("Erlang/OTP ~s~n",[erlang:system_info(otp_release)]), halt().' 2>/dev/null | head -1; }
ctl_cfg() { echo ""; }
`
    default:
      return `${head}ctl_version() { echo "$APP_VER"; }
ctl_cfg() { echo ""; }
`
  }
}

function postExtractSetup(appId: string, installDir: string, rtDir: string, port: number): string {
  switch (appId) {
    case 'nginx':
      return `log "生成 Nginx 配置..."
$SUDO mkdir -p "$RT/www" "$RT/temp" "$RT/logs"
printf '%s\\n' '<!doctype html><html><head><meta charset="utf-8"><title>Xboard Nginx</title></head><body><h1>Nginx is running</h1></body></html>' > "$DIR/www-index.html"
$SUDO cp "$DIR/www-index.html" "$RT/www/index.html"
cat > "$DIR/nginx.conf.gen" <<EOF
worker_processes auto;
pid $RT/nginx.pid;
error_log $RT/error.log warn;
events { worker_connections 1024; }
http {
  default_type application/octet-stream;
  access_log $RT/access.log;
  sendfile on;
  client_body_temp_path $RT/temp/client;
  proxy_temp_path $RT/temp/proxy;
  fastcgi_temp_path $RT/temp/fastcgi;
  uwsgi_temp_path $RT/temp/uwsgi;
  scgi_temp_path $RT/temp/scgi;
  server {
    listen $PORT;
    server_name _;
    root $RT/www;
    index index.html;
    location / { try_files \\$uri \\$uri/ =404; }
  }
}
EOF
$SUDO cp "$DIR/nginx.conf.gen" "$RT/nginx.conf"`

    case 'caddy':
      return `log "生成 Caddy 配置..."
$SUDO mkdir -p "$RT/www" "$RT/data" "$RT/config"
printf '%s\\n' '<!doctype html><html><head><meta charset="utf-8"><title>Xboard Caddy</title></head><body><h1>Caddy is running</h1></body></html>' > "$DIR/www-index.html"
$SUDO cp "$DIR/www-index.html" "$RT/www/index.html"
cat > "$DIR/Caddyfile.gen" <<EOF
{
	admin off
	auto_https off
}
:$PORT {
	root * $RT/www
	file_server
}
EOF
$SUDO cp "$DIR/Caddyfile.gen" "$RT/Caddyfile"`

    case 'tomcat':
      return `log "配置 Tomcat 端口..."
if [ -f "$INSTALL_DIR/conf/server.xml" ]; then
  $SUDO sed -i 's/port="8080"/port="${port}"/g' "$INSTALL_DIR/conf/server.xml"
  $SUDO mkdir -p "$RT/temp"
fi`

    case 'php':
      return `BIN_FPM=$(xb_find_bin "$INSTALL_DIR" php-fpm || true)
if [ -n "$BIN_FPM" ]; then $SUDO chmod +x "$BIN_FPM" 2>/dev/null || true; fi
log "生成 PHP / PHP-FPM 配置..."
cat > "$DIR/php.ini.gen" <<EOF
[PHP]
display_errors = Off
log_errors = On
error_log = $RT/php-error.log
memory_limit = 256M
upload_max_filesize = 64M
post_max_size = 64M
date.timezone = Asia/Shanghai
EOF
$SUDO cp "$DIR/php.ini.gen" "$RT/php.ini"
cat > "$DIR/php-fpm.conf.gen" <<EOF
[global]
pid = $RT/run.pid
error_log = $RT/php-fpm.log
daemonize = no
[www]
listen = 127.0.0.1:$PORT
pm = dynamic
pm.max_children = 8
pm.start_servers = 2
pm.min_spare_servers = 1
pm.max_spare_servers = 4
catch_workers_output = yes
EOF
$SUDO cp "$DIR/php-fpm.conf.gen" "$RT/php-fpm.conf"`

    case 'docker':
      return `log "初始化 Docker 配置..."
if [ ! -f /etc/docker/daemon.json ]; then
  $SUDO mkdir -p /etc/docker
  cat > "$DIR/daemon.json.gen" <<EOF
{
  "registry-mirrors": ["https://docker.1ms.run", "https://docker.m.daocloud.io"]
}
EOF
  $SUDO cp "$DIR/daemon.json.gen" /etc/docker/daemon.json
fi
[ -x "$INSTALL_DIR/docker" ] && $SUDO chmod +x "$INSTALL_DIR/docker" 2>/dev/null || true
[ -x "$INSTALL_DIR/dockerd" ] && $SUDO chmod +x "$INSTALL_DIR/dockerd" 2>/dev/null || true`

    case 'mysql':
    case 'mariadb':
      return `log "初始化 ${appId === 'mariadb' ? 'MariaDB' : 'MySQL'} 数据目录与配置..."
$SUDO mkdir -p "$RT/data" "$RT/logs"
if [ "$PM" = "apt" ]; then pkg_install libaio1 libnuma1 >/dev/null 2>&1 || true; elif [ -n "$PM" ]; then pkg_install libaio numactl-libs >/dev/null 2>&1 || true; fi
# 运行时配置目录归 root 所有，ctl.sh 以 root 身份启动守护进程
if [ ! -d "$RT/data/mysql" ]; then
  MARIA_INIT=""
  if [ "${appId}" = "mariadb" ]; then
    for f in "$INSTALL_DIR/scripts/mariadb-install-db" "$INSTALL_DIR/bin/mariadb-install-db"; do
      [ -x "$f" ] && MARIA_INIT="$f"
    done
  fi
  if [ -n "$MARIA_INIT" ]; then
    $SUDO "$MARIA_INIT" --basedir="$INSTALL_DIR" --datadir="$RT/data" --user=root --auth-root-authentication-method=normal > "$DIR/db-init.log" 2>&1 || { tail -n 30 "$DIR/db-init.log" >&2 || true; fail "MariaDB 数据目录初始化失败"; }
  else
    $SUDO "$INSTALL_DIR/bin/mysqld" --initialize-insecure --basedir="$INSTALL_DIR" --datadir="$RT/data" --user=root > "$DIR/db-init.log" 2>&1 || { tail -n 30 "$DIR/db-init.log" >&2 || true; fail "MySQL 数据目录初始化失败（服务器可能缺少 libaio / libnuma 依赖）"; }
  fi
fi
cat > "$DIR/my.cnf.gen" <<EOF
[mysqld]
basedir=${installDir}
datadir=${rtDir}/data
port=${port}
bind-address=127.0.0.1
socket=${rtDir}/mysql.sock
pid-file=${rtDir}/mysqld.pid
log-error=${rtDir}/error.log
skip-name-resolve
character-set-server=utf8mb4
[client]
socket=${rtDir}/mysql.sock
EOF
$SUDO cp "$DIR/my.cnf.gen" "$RT/my.cnf"`

    case 'mongodb':
      return `log "初始化 MongoDB 配置..."
$SUDO mkdir -p "$RT/data"
cat > "$DIR/mongod.conf.gen" <<EOF
storage:
  dbPath: ${rtDir}/data
systemLog:
  destination: file
  path: ${rtDir}/mongod.log
  logAppend: true
net:
  port: ${port}
  bindIp: 127.0.0.1
processManagement:
  pidFilePath: ${rtDir}/mongod.pid
EOF
$SUDO cp "$DIR/mongod.conf.gen" "$RT/mongod.conf"`

    case 'rabbitmq':
      return `log "准备 RabbitMQ 运行环境..."
if ! command -v erl >/dev/null 2>&1; then
  log "安装 Erlang 运行时（RabbitMQ 依赖）..."
  repo_refresh || true
  if [ "$PM" = "apt" ]; then
    try_pkg "erlang-base erlang-crypto erlang-ssl erlang-inets erlang-mnesia erlang-os-mon erlang-public-key erlang-runtime-tools erlang-syntax-tools erlang-tools erlang-xmerl" "erlang-nox" "erlang" || true
  else
    try_pkg "erlang" || true
  fi
fi
command -v erl >/dev/null 2>&1 || fail "RabbitMQ 需要 Erlang 运行时，请先安装 erlang 后重试"
$SUDO mkdir -p "$RT/mnesia" "$RT/log"
printf '[].\\n' > "$DIR/enabled_plugins.gen"
$SUDO cp "$DIR/enabled_plugins.gen" "$RT/enabled_plugins"
cat > "$DIR/rabbitmq.conf.gen" <<EOF
listeners.tcp.default = ${port}
loopback_users.guest = false
EOF
$SUDO cp "$DIR/rabbitmq.conf.gen" "$RT/rabbitmq.conf"`

    case 'redis':
      return `log "生成 Redis 配置..."
$SUDO mkdir -p "$RT/data"
cat > "$DIR/redis.conf.gen" <<EOF
bind 127.0.0.1
protected-mode yes
port ${port}
daemonize no
supervised no
dir ${rtDir}/data
logfile ""
save ""
appendonly no
EOF
if [ -n "$DBPASS_ENV" ]; then
  printf 'requirepass "%s"\\n' "$DBPASS_ENV" >> "$DIR/redis.conf.gen"
  printf '%s' "$DBPASS_ENV" > "$DIR/.dbpass_saved"
  chmod 600 "$DIR/.dbpass_saved" 2>/dev/null || true
fi
$SUDO cp "$DIR/redis.conf.gen" "$RT/redis.conf"`

    case 'memcached':
      return `log "生成 Memcached 配置..."
cat > "$DIR/memcached.conf.gen" <<EOF
MEM_MB=256
EOF
$SUDO cp "$DIR/memcached.conf.gen" "$RT/memcached.conf"`

    case 'apache':
      return `log "生成 Apache 配置..."
$SUDO mkdir -p "$RT"
$SUDO sed -i -E "s|^Listen .*|Listen ${port}|; s|^#?ServerName .*|ServerName localhost:${port}|; s|^ErrorLog .*|ErrorLog \\"${rtDir}/error.log\\"|; s|^CustomLog .*|CustomLog \\"${rtDir}/access.log\\" combined|" "$INSTALL_DIR/conf/httpd.conf"`

    default:
      return ''
  }
}

function dbPasswordInit(appId: string, rtDir: string): string {
  if (appId !== 'mysql' && appId !== 'mariadb') return ''
  return `    DB_PASS="$DBPASS_ENV"
    DB_CLI="$INSTALL_DIR/bin/mysql"; [ -x "$DB_CLI" ] || DB_CLI="$INSTALL_DIR/bin/mariadb"
    DB_ADMIN="$INSTALL_DIR/bin/mysqladmin"; [ -x "$DB_ADMIN" ] || DB_ADMIN="$INSTALL_DIR/bin/mariadb-admin"
    if $SUDO "$DB_CLI" --socket="$RT/mysql.sock" -uroot -e "SELECT 1" >/dev/null 2>&1; then
      if $SUDO "$DB_ADMIN" --socket="$RT/mysql.sock" -uroot password "$DB_PASS" >/dev/null 2>&1; then
        printf '%s' "$DB_PASS" > "$DIR/.dbpass_saved"
        chmod 600 "$DIR/.dbpass_saved" 2>/dev/null || true
        printf '%s' "$DB_PASS" | $SUDO tee "$RT/root.pass" >/dev/null
        $SUDO chmod 600 "$RT/root.pass" 2>/dev/null || true
        log "${appId === 'mariadb' ? 'MariaDB' : 'MySQL'} 数据库密码已初始化并安全保管"
      else
        log "提示：数据库已配置原有 root 密码或密码策略不同，已保留原密码"
      fi
    fi
`
  void rtDir
}

/** CLI 工具类软件顺手链接到 /usr/local/bin，方便直接敲命令（服务类软件不做全局链接，避免和系统包冲突） */
function cliLinks(appId: string): string {
  const sets: Record<string, string[]> = {
    node: ['node', 'npm', 'npx'],
    go: ['go', 'gofmt'],
    java: ['java', 'javac', 'jar'],
    maven: ['mvn'],
    python: ['python3', 'pip3'],
    docker: ['docker'],
    redis: ['redis-cli'],
    git: ['git'],
    erlang: ['erl', 'erlc', 'escript'],
  }
  const names = sets[appId]
  if (!names?.length) return ''
  const sub = appId === 'python' ? '' : 'bin/'
  const lines = names.map(
    (n) => `[ -e "$INSTALL_DIR/${sub}${n}" ] && $SUDO ln -sf "$INSTALL_DIR/${sub}${n}" /usr/local/bin/${n} || true`,
  )
  return lines.join('\n')
}

const DEP_LIBEVENT_URL =
  'https://github.com/libevent/libevent/releases/download/release-2.1.12-stable/libevent-2.1.12-stable.tar.gz'
const DEP_LIBEVENT_MIRROR =
  'https://mirrors.aliyun.com/debian/pool/main/libe/libevent/libevent_2.1.12-stable.orig.tar.gz'
const DEP_CURL_URL = 'https://curl.se/download/curl-7.88.1.tar.gz'
const DEP_CURL_MIRROR = 'https://mirrors.aliyun.com/debian/pool/main/c/curl/curl_7.88.1.orig.tar.gz'
const DEP_ZLIB_URL = 'https://zlib.net/fossils/zlib-1.2.11.tar.gz'
const DEP_ZLIB_MIRROR = 'https://mirrors.aliyun.com/debian/pool/main/z/zlib/zlib_1.2.11.dfsg.orig.tar.gz'
const DEP_APR_MIRROR = 'https://mirrors.aliyun.com/apache/apr/apr-1.7.6.tar.gz'
const DEP_APRUTIL_MIRROR = 'https://mirrors.aliyun.com/debian/pool/main/a/apr-util/apr-util_1.6.6.orig.tar.bz2'
const DEP_PCRE2_MIRROR = 'https://mirrors.aliyun.com/debian/pool/main/p/pcre2/pcre2_10.42.orig.tar.gz'
const DEP_EXPAT_URL = 'https://github.com/libexpat/libexpat/releases/download/R_2_5_0/expat-2.5.0.tar.gz'

const ENSURE_BUILD_TOOLS = `if ! command -v gcc >/dev/null 2>&1 || ! command -v make >/dev/null 2>&1; then
  log "安装编译工具 gcc / make..."
  repo_refresh || true
  if [ "$PM" = "apt" ]; then pkg_install gcc make libc6-dev >/dev/null 2>&1 || try_pkg gcc make || true; else try_pkg gcc make || try_pkg gcc gcc-c++ make || true; fi
fi
command -v gcc >/dev/null 2>&1 && command -v make >/dev/null 2>&1 || fail "源码编译需要 gcc 与 make，请先在服务器安装编译工具链"
JOBS=$(nproc 2>/dev/null || echo 2); [ "$JOBS" -gt 4 ] 2>/dev/null && JOBS=4`

/** 官方只提供源码的软件：下载源码后在服务器本地编译，再安装到指定目录 */
function buildSourceInstallScript(appId: string, version: string): string {
  const tailLog = `tail -n 30 "$DIR/build.log" >&2 || true`
  if (appId === 'redis') {
    return `log "准备编译 Redis ${version}（官方源码）..."
${ENSURE_BUILD_TOOLS}
SRC="$DIR/src-build-redis"
xb_extract_to "$TMP_PKG" "$SRC"
rm -f "$TMP_PKG"
log "正在编译 Redis（约 1~2 分钟）..."
if ! ( cd "$SRC" && make -j"$JOBS" BUILD_TLS=no MALLOC=libc ) > "$DIR/build.log" 2>&1; then
  ${tailLog}
  fail "Redis 源码编译失败"
fi
$SUDO mkdir -p "$INSTALL_DIR/bin"
$SUDO cp "$SRC/src/redis-server" "$SRC/src/redis-cli" "$INSTALL_DIR/bin/"
rm -rf "$SRC"`
  }
  if (appId === 'memcached') {
    return `log "准备编译 Memcached ${version}（官方源码 + libevent 静态依赖）..."
${ENSURE_BUILD_TOOLS}
SRC="$DIR/src-build-memcached"
DEPS="$DIR/deps-memcached"
xb_extract_to "$TMP_PKG" "$SRC"
rm -f "$TMP_PKG"
log "下载 libevent 源码..."
xb_fetch ${shq(DEP_LIBEVENT_URL)} ${shq(DEP_LIBEVENT_MIRROR)} "$DIR/libevent-src.tar.gz" || fail "libevent 源码下载失败"
xb_extract_to "$DIR/libevent-src.tar.gz" "$DEPS/libevent-src"
rm -f "$DIR/libevent-src.tar.gz"
log "正在编译 libevent..."
if ! ( cd "$DEPS/libevent-src" && ./configure --prefix="$DEPS/libevent" --disable-shared --enable-static --disable-openssl --disable-samples --disable-libevent-regress && make -j"$JOBS" && make install ) > "$DIR/build.log" 2>&1; then
  ${tailLog}
  fail "libevent 编译失败"
fi
log "正在编译 Memcached（约 1 分钟）..."
if ! ( cd "$SRC" && ./configure --prefix="$INSTALL_DIR" --with-libevent="$DEPS/libevent" --disable-docs && make -j"$JOBS" && make install ) >> "$DIR/build.log" 2>&1; then
  ${tailLog}
  fail "Memcached 源码编译失败"
fi
rm -rf "$SRC" "$DEPS"`
  }
  if (appId === 'git') {
    return `log "准备编译 Git ${version}（官方源码）..."
${ENSURE_BUILD_TOOLS}
SRC="$DIR/src-build-git"
DEPS="$DIR/deps-git"
xb_extract_to "$TMP_PKG" "$SRC"
rm -f "$TMP_PKG"
rm -rf "$DEPS"; mkdir -p "$DEPS"
CURLDIR=""
CURLSO=$(ldconfig -p 2>/dev/null | awk '/libcurl\\.so\\.4 /{print $NF; exit}' || true)
if [ -z "$CURLSO" ]; then CURLSO=$(find /usr/lib /usr/lib64 /lib /lib64 -name 'libcurl.so.4*' 2>/dev/null | head -1 || true); fi
if [ -n "$CURLSO" ] && [ -e "$CURLSO" ]; then
  log "准备 Git HTTPS 支持（复用系统 libcurl）..."
  if xb_fetch ${shq(DEP_CURL_URL)} ${shq(DEP_CURL_MIRROR)} "$DIR/curl-hdr.tar.gz"; then
    mkdir -p "$DEPS/curl-unpack" "$DEPS/include" "$DEPS/lib"
    if tar xzf "$DIR/curl-hdr.tar.gz" -C "$DEPS/curl-unpack" 2>/dev/null; then
      CURLH=$(find "$DEPS/curl-unpack" -type d -path '*/include/curl' | head -1 || true)
      if [ -n "$CURLH" ]; then
        cp -r "$CURLH" "$DEPS/include/"
        ln -sf "$CURLSO" "$DEPS/lib/libcurl.so"
        CURLDIR="$DEPS"
      fi
    fi
    rm -f "$DIR/curl-hdr.tar.gz"
  fi
fi
[ -n "$CURLDIR" ] || log "提示：未找到可用的 libcurl，Git 将不支持 HTTPS 远程仓库"
ZLIBDIR=""
if [ ! -f /usr/include/zlib.h ] && [ ! -f /usr/local/include/zlib.h ]; then
  log "未找到 zlib 头文件，正在编译 zlib 依赖..."
  if xb_fetch ${shq(DEP_ZLIB_URL)} ${shq(DEP_ZLIB_MIRROR)} "$DIR/zlib-src.tar.gz"; then
    ZB="$DIR/zlib-build-$$"; rm -rf "$ZB"; mkdir -p "$ZB"
    if tar xzf "$DIR/zlib-src.tar.gz" -C "$ZB" 2>/dev/null; then
      ZSRC=$(find "$ZB" -mindepth 1 -maxdepth 1 -type d | head -1 || true)
      [ -n "$ZSRC" ] || ZSRC="$ZB"
      if ( cd "$ZSRC" && ./configure --prefix="$DEPS/zlib" && make -j"$JOBS" && make install ) >> "$DIR/build.log" 2>&1; then ZLIBDIR="$DEPS/zlib"; fi
    fi
    rm -f "$DIR/zlib-src.tar.gz"
  fi
fi
cat > "$SRC/config.mak" <<EOF
prefix=$INSTALL_DIR
gitexecdir=$INSTALL_DIR/libexec/git-core
template_dir=$INSTALL_DIR/share/git-core/templates
NO_GETTEXT=YesPlease
NO_TCLTK=YesPlease
NO_PERL=YesPlease
NO_PYTHON=YesPlease
NO_OPENSSL=YesPlease
NO_EXPAT=YesPlease
EOF
if [ -n "$CURLDIR" ]; then printf 'CURLDIR=%s\\nCURL_LDFLAGS=-lcurl\\n' "$CURLDIR" >> "$SRC/config.mak"; else echo 'NO_CURL=YesPlease' >> "$SRC/config.mak"; fi
if [ -n "$ZLIBDIR" ]; then printf 'ZLIB_CFLAGS=-I%s/include\\nZLIB_LIBS=-L%s/lib -lz\\n' "$ZLIBDIR" "$ZLIBDIR" >> "$SRC/config.mak"; fi
log "正在编译 Git（约 1~2 分钟）..."
if ! ( cd "$SRC" && make -j"$JOBS" && make install ) > "$DIR/build.log" 2>&1; then
  ${tailLog}
  fail "Git 源码编译失败"
fi
rm -rf "$SRC" "$DEPS"`
  }
  if (appId === 'apache') {
    return `log "准备编译 Apache ${version}（官方源码 + 内置依赖）..."
${ENSURE_BUILD_TOOLS}
SRC="$DIR/src-build-apache"
DEPS="$DIR/deps-apache"
rm -rf "$DEPS"; mkdir -p "$DEPS"
xb_extract_to "$TMP_PKG" "$SRC"
rm -f "$TMP_PKG"
xb_build_dep() {
  local name="$1" dir="$2"; shift 2
  log "编译依赖 $name..."
  if ! ( cd "$dir" && ./configure --prefix="$INSTALL_DIR" "$@" && make -j"$JOBS" && make install ) >> "$DIR/build.log" 2>&1; then
    ${tailLog}
    fail "Apache 依赖 $name 编译失败"
  fi
}
xb_fetch ${shq(DEP_EXPAT_URL)} "" "$DIR/expat-src.tar.gz" || fail "Expat 源码下载失败"
xb_extract_to "$DIR/expat-src.tar.gz" "$DEPS/expat"; rm -f "$DIR/expat-src.tar.gz"
xb_build_dep "Expat" "$DEPS/expat" --disable-static
xb_fetch ${shq(DEP_APR_MIRROR)} "" "$DIR/apr-src.tar.gz" || fail "APR 源码下载失败"
xb_extract_to "$DIR/apr-src.tar.gz" "$DEPS/apr"; rm -f "$DIR/apr-src.tar.gz"
xb_build_dep "APR" "$DEPS/apr" --disable-static
xb_fetch ${shq(DEP_APRUTIL_MIRROR)} "" "$DIR/apr-util-src.tar.bz2" || fail "APR-util 源码下载失败"
xb_extract_to "$DIR/apr-util-src.tar.bz2" "$DEPS/apr-util"; rm -f "$DIR/apr-util-src.tar.bz2"
xb_build_dep "APR-util" "$DEPS/apr-util" --with-apr="$INSTALL_DIR" --with-expat="$INSTALL_DIR" --disable-static
xb_fetch ${shq(DEP_PCRE2_MIRROR)} "" "$DIR/pcre2-src.tar.gz" || fail "PCRE2 源码下载失败"
xb_extract_to "$DIR/pcre2-src.tar.gz" "$DEPS/pcre2"; rm -f "$DIR/pcre2-src.tar.gz"
xb_build_dep "PCRE2" "$DEPS/pcre2" --disable-static
log "正在编译 Apache（约 2~3 分钟）..."
if ! ( cd "$SRC" && LDFLAGS="-L$INSTALL_DIR/lib -Wl,-rpath,$INSTALL_DIR/lib" ./configure --prefix="$INSTALL_DIR" --with-apr="$INSTALL_DIR" --with-apr-util="$INSTALL_DIR" --with-pcre="$INSTALL_DIR/bin/pcre2-config" --enable-mpms-shared=all --enable-modules=most && make -j"$JOBS" && make install ) >> "$DIR/build.log" 2>&1; then
  ${tailLog}
  fail "Apache 源码编译失败"
fi
rm -rf "$SRC" "$DEPS"`
  }
  return ''
}

/** 生成某个压缩包软件在远程服务器上的安装主体脚本（由 buildTaskFiles 放进独立 step.sh 执行） */
export function buildArchiveInstallBody(
  appId: string,
  appName: string,
  version: string,
  port: number,
  installDir: string,
  rtDir: string,
  hasService: boolean,
): string {
  const binNames = appBinNames(appId)
  const findExpr = binNames.map((n) => shq(n)).join(' ')
  const cleanupLog = appId === 'mysql' || appId === 'mariadb' ? '"$DIR/db-init.log"' : '""'
  return `log "下载 ${appName} ${version} 安装包..."
[ -n "$APP_URL" ] || fail "未找到该版本的 Linux 下载地址，请在后台「软件版本」中同步或添加"
TMP_PKG="$DIR/pkg-${appId}"
xb_fetch "$APP_URL" "$MIRROR_URL" "$TMP_PKG" || fail "安装包下载失败，请检查服务器网络或稍后重试（$APP_URL）"
${
  isSourceBuildApp(appId)
    ? buildSourceInstallScript(appId, version)
    : `log "解压安装包到 ${installDir} ..."
xb_extract_to "$TMP_PKG" "$INSTALL_DIR"
rm -f "$TMP_PKG"${
      appId === 'erlang'
        ? `
log "初始化 Erlang/OTP 启动脚本..."
if ! $SUDO bash -c 'cd "$1" && bash ./Install -minimal "$1"' _ "$INSTALL_DIR" > "$DIR/build.log" 2>&1; then
  tail -n 30 "$DIR/build.log" >&2 || true
  fail "Erlang/OTP 初始化失败"
fi`
        : ''
    }`
}
$SUDO mkdir -p "$RT" "$XB_REG"
BIN=$(xb_find_bin "$INSTALL_DIR" ${findExpr} || true)
if [ -z "$BIN" ] && [ "${appId}" != "tomcat" ]; then
  fail "压缩包解压后未找到可执行文件（${binNames.join(' / ')}）"
fi
[ -n "$BIN" ] && $SUDO chmod +x "$BIN" 2>/dev/null || true
${cliLinks(appId)}
BIN_FPM=""
${postExtractSetup(appId, installDir, rtDir, port)}
cat > "$DIR/rt-meta.env" <<EOF
APP=${appId}
VER=${version}
PORT=${port}
DIR=$INSTALL_DIR
RT=$RT
BIN=$BIN
BIN_FPM=$BIN_FPM
EOF
$SUDO cp "$DIR/rt-meta.env" "$RT/meta.env"
cat > "$DIR/ctl.sh" <<'XBCTLEOF'
${ctlScript(appId)}XBCTLEOF
$SUDO cp "$DIR/ctl.sh" "$RT/ctl.sh"
$SUDO chmod +x "$RT/ctl.sh"
cat > "$DIR/reg.meta" <<EOF
APP=${appId}
VER=${version}
PORT=${port}
DIR=$INSTALL_DIR
RT=$RT
BIN=$BIN
BIN_FPM=$BIN_FPM
EOF
$SUDO cp "$DIR/reg.meta" "$XB_REG/${archiveRegFileName(appId, version)}"
$SUDO chmod 644 "$XB_REG/${archiveRegFileName(appId, version)}"
${
  hasService
    ? `log "首次启动 ${appName}..."
if $SUDO bash -c ". '$RT/meta.env'; . '$RT/ctl.sh'; ctl_start"; then
${dbPasswordInit(appId, rtDir)}  sleep 1
else
  log "提示：首次启动未成功，可稍后在软件详情页查看日志并手动启动"
fi`
    : ''
}
: ${cleanupLog}`
}

// ---------------- 运行期管理命令（状态 / 启停 / 配置 / 日志 / 卸载） ----------------

const ARCHIVE_BASE_LIB = `XB_BASE=/opt/xboard
XB_REG="$XB_BASE/registry"
xb_find_meta() {
  local app="$1" ver="$2" f b
  if [ -n "$ver" ]; then
    for f in "$XB_REG/"*"__"*.meta; do
      [ -f "$f" ] || continue
      b=$(basename "$f")
      if [ "$b" = "$app"__"$ver.meta" ]; then echo "$f"; return 0; fi
    done
    for f in "$XB_REG/"*"__"*.meta; do
      [ -f "$f" ] || continue
      b=$(basename "$f")
      case "$b" in "$app"__"$ver"*) echo "$f"; return 0;; esac
    done
  fi
  for f in "$XB_REG/"*"__"*.meta; do
    [ -f "$f" ] || continue
    b=$(basename "$f")
    case "$b" in "$app"__*) echo "$f"; return 0;; esac
  done
  return 1
}
xb_running() { [ -f "$1" ] && kill -0 "$(cat "$1" 2>/dev/null)" 2>/dev/null; }
`

export function buildArchiveStatusCommand(appId: string, ports: number[]): string {
  const portList = ports.join(' ')
  return `${ARCHIVE_BASE_LIB}
ACTIVE="inactive"; ACTVER=""; MEM=0
for f in "$XB_REG/"*"__"*.meta; do
  [ -f "$f" ] || continue
  b=$(basename "$f")
  case "$b" in "${appId}"__*) ;; *) continue;; esac
  APP=""; VER=""; RT=""
  . "$f"
  if [ -n "$RT" ] && xb_running "$RT/run.pid"; then
    ACTIVE="active"; ACTVER="$VER"
    P=$(cat "$RT/run.pid" 2>/dev/null || true)
    if [ -n "$P" ]; then MEM=$(ps -o rss= -p "$P" 2>/dev/null | awk '{print int($1/1024)}'); fi
    break
  fi
done
echo @@SVC_META_BEGIN
echo "unit=archive:$ACTVER"
echo "active=$ACTIVE"
echo "enabled=disabled"
echo "mem_mb=\${MEM:-0}"
PORTLIST="${portList}"
METAPORTS=""
for f in "$XB_REG/"*"__"*.meta; do
  [ -f "$f" ] || continue
  case "$(basename "$f")" in "${appId}"__*) ;; *) continue;; esac
  MP=$( ( PORT=""; . "$f"; echo "$PORT" ) 2>/dev/null || true )
  [ -n "$MP" ] && METAPORTS="$METAPORTS $MP"
done
[ -n "$(echo "$METAPORTS" | tr -d " ")" ] && PORTLIST="$METAPORTS"
for p in $PORTLIST; do if (ss -lnt 2>/dev/null || netstat -lnt 2>/dev/null) | awk '{print $4}' | grep -qE "[:.]$p\\$"; then echo "port_$p=1"; else echo "port_$p=0"; fi; done
echo @@SVC_META_END`
}

export function buildArchiveActionCommand(
  action: 'start' | 'stop' | 'restart' | 'enable' | 'disable',
  appId: string,
  version?: string,
): string {
  const act = action === 'enable' || action === 'disable' ? 'noop' : action
  const ver = shq(version || '')
  return `if [ "$(id -u)" = "0" ]; then SUDO=""; else SUDO="sudo -n"; fi
T=$(mktemp /tmp/.xb-act-XXXXXX)
cat > "$T" <<'XBACT'
set -u
${ARCHIVE_BASE_LIB}
META=$(xb_find_meta ${shq(appId)} ${ver}) || { echo "XB_SVC_NO_META"; exit 0; }
. "$META"
[ -f "$RT/ctl.sh" ] || { echo "XB_SVC_NO_CTL"; exit 0; }
. "$RT/ctl.sh"
ACTION="${act}"
if [ "$ACTION" = "start" ] || [ "$ACTION" = "restart" ]; then
  for f in "$XB_REG/"*"__"*.meta; do
    [ -f "$f" ] || continue
    [ "$f" = "$META" ] && continue
    b=$(basename "$f")
    case "$b" in "${appId}"__*) ;; *) continue;; esac
    ( APP=""; VER=""; RT=""; DIR=""; BIN=""; PORT=""; . "$f"; if [ -n "$RT" ] && [ -f "$RT/ctl.sh" ]; then . "$RT/ctl.sh"; type ctl_stop >/dev/null 2>&1 && ctl_stop >/dev/null 2>&1 || true; fi )
  done
fi
if [ "$ACTION" = "stop" ]; then
  ctl_stop
elif [ "$ACTION" = "restart" ]; then
  ctl_stop
  sleep 1
  ctl_start || exit 1
elif [ "$ACTION" = "start" ]; then
  ctl_start || exit 1
fi
echo XB_SVC_OK
XBACT
$SUDO bash "$T"
RC=$?
rm -f "$T"
exit $RC`
}

export function buildArchiveLogsCommand(appId: string, version?: string): string {
  return `${ARCHIVE_BASE_LIB}
META=$(xb_find_meta ${shq(appId)} ${shq(version || '')}) || true
if [ -n "$META" ]; then
  . "$META"
  if [ -n "$RT" ] && [ -d "$RT" ]; then
    for f in "$RT"/*.log "$RT"/logs/*.log "$RT"/log/*.log "$RT"/console.log; do
      [ -f "$f" ] || continue
      echo "===== $f ====="
      tail -n 80 "$f" 2>/dev/null || true
    done
  fi
fi`
}

export function buildArchiveConfigReadCommand(appId: string, version?: string): string {
  return `${ARCHIVE_BASE_LIB}
META=$(xb_find_meta ${shq(appId)} ${shq(version || '')}) || true
F=""
if [ -n "$META" ]; then
  . "$META"
  if [ -n "$RT" ] && [ -f "$RT/ctl.sh" ]; then
    . "$RT/ctl.sh"
    type ctl_cfg >/dev/null 2>&1 && F=$(ctl_cfg | head -1)
  fi
fi
echo @@CFG_INFO_BEGIN; echo "$F"; echo @@CFG_INFO_END
echo @@CFG_BODY_BEGIN; if [ -n "$F" ] && [ -f "$F" ]; then head -c 400000 "$F"; fi; echo @@CFG_BODY_END`
}

export function buildArchiveUninstallCommand(appId: string, version: string | undefined, removeData: boolean): string {
  const ver = shq(version || '')
  return `if [ "$(id -u)" = "0" ]; then SUDO=""; else SUDO="sudo -n"; fi
T=$(mktemp /tmp/.xb-un-XXXXXX)
cat > "$T" <<'XBUN'
set -u
${ARCHIVE_BASE_LIB}
META=$(xb_find_meta ${shq(appId)} ${ver}) || { echo "XB_UNINSTALL_OK"; exit 0; }
. "$META"
if [ -n "\${RT:-}" ] && [ -f "$RT/ctl.sh" ]; then
  . "$RT/ctl.sh"
  type ctl_stop >/dev/null 2>&1 && ctl_stop >/dev/null 2>&1 || true
fi
if [ -n "\${DIR:-}" ] && [ "$DIR" != "/" ] && [ -n "\${RT:-}" ] && [ "$DIR" != "$RT" ]; then
  rm -rf -- "$DIR"
fi
rm -f "$META"
${removeData ? 'if [ -n "${RT:-}" ] && [ "$RT" != "/" ]; then rm -rf -- "$RT"; fi\necho XB_DATA_REMOVED' : 'echo XB_DATA_KEPT'}
echo XB_UNINSTALL_OK
XBUN
$SUDO bash "$T"
RC=$?
rm -f "$T"
exit $RC`
}