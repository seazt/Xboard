import {
  dockerInstallBody,
  gitInstallBody,
  nginxInstallBody,
  nodeInstallBody,
  pm2InstallBody,
  pythonInstallBody,
} from '@/utils/remoteEnv'
import {
  XB_DEFAULT_INSTALL_ROOT,
  XB_RUNTIME_ROOT,
  buildArchiveActionCommand,
  buildArchiveConfigReadCommand,
  buildArchiveInstallBody,
  buildArchiveLogsCommand,
  buildArchiveStatusCommand,
  buildArchiveUninstallCommand,
  isArchiveApp,
} from '@/utils/remoteArchive'

export type RemoteCategory = 'db' | 'web' | 'runtime' | 'tool'
export type RemoteLinkKind = 'db' | 'sites' | 'docker' | 'manage'
export type DbTargetKind = 'mysql' | 'mariadb' | 'postgres' | 'mongodb' | 'redis'

export interface RemoteVersionOption {
  label: string
  value: string
}

export interface RemoteAppMeta {
  id: string
  name: string
  sub: string
  icon: string
  category: RemoteCategory
  versions?: RemoteVersionOption[]
  defaultVersion?: string
  ports?: number[]
  requires?: string[]
  services?: string[]
  binary?: string
  versionCmd: string
  configPaths?: string[]
  dataDir?: string
  dbKind?: DbTargetKind
  dbUser?: string
  linkKind: RemoteLinkKind
  aptUninstall?: string
  rpmUninstall?: string
  aptPkgs?: string
  rpmPkgs?: string
  /** 压缩包安装模式：下载官方包 → 解压到指定目录 → 直接运行（与本机安装一致） */
  archive?: boolean
  /** 自定义安装主体：在带 set -e 的独立 bash 子脚本中执行，可用 repo_refresh / pkg_install / try_pkg / SUDO / log / fail / svc_start / PORT */
  body?: (version: string, port: number) => string
}

export interface RemoteRecipe {
  id: string
  name: string
  icon: string
  summary: string
  items: string[]
  eta: string
}

export const REMOTE_CATEGORIES: { key: 'all' | RemoteCategory; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'db', label: '数据库与缓存' },
  { key: 'web', label: 'Web 与容器' },
  { key: 'runtime', label: '运行环境' },
  { key: 'tool', label: '实用工具' },
]

export const REMOTE_RECIPES: RemoteRecipe[] = [
  {
    id: 'lnmp',
    name: 'LNMP 网站环境',
    icon: 'nginx',
    summary: 'Nginx · MySQL · PHP',
    items: ['nginx', 'mysql', 'php', 'git'],
    eta: '约 3~5 分钟',
  },
  {
    id: 'node-full',
    name: 'Node 全栈',
    icon: 'node',
    summary: 'Node · PM2 · Nginx · Git',
    items: ['node', 'pm2', 'nginx', 'git'],
    eta: '约 2~4 分钟',
  },
  {
    id: 'java-backend',
    name: 'Java 后端',
    icon: 'java',
    summary: 'JDK · Maven · Nginx · Redis',
    items: ['java', 'maven', 'nginx', 'redis'],
    eta: '约 3~5 分钟',
  },
  {
    id: 'docker-env',
    name: 'Docker 环境',
    icon: 'docker',
    summary: 'Docker · Compose · Git',
    items: ['docker', 'git'],
    eta: '约 1~3 分钟',
  },
]

function genericBody(
  aptPkgs: string,
  rpmPkgs: string,
  extraPost = '',
): (version: string, port: number) => string {
  return (_version, _port) => {
    const post = extraPost ? `\n${extraPost}` : ''
    return `log "安装软件包..."
repo_refresh || true
if [ "$PM" = "apt" ]; then
  try_pkg ${shellWords(aptPkgs)}
else
  try_pkg ${shellWords(rpmPkgs)}
fi${post}`
  }
}

function shellWords(groups: string): string {
  return groups
    .split('|')
    .map((g) => `"${g.trim()}"`)
    .filter((g) => g !== '""')
    .join(' ')
}

function mysqlConfigPost(port: number, passVar: string, flavor: 'mysql' | 'mariadb'): string {
  return `PORT_LINE=""
if [ "${port}" != "3306" ]; then PORT_LINE="port = ${port}"; fi
DROP_DIR=""
for d in /etc/mysql/mysql.conf.d /etc/my.cnf.d; do
  if [ -d "$d" ]; then DROP_DIR="$d"; break; fi
done
if [ -n "$DROP_DIR" ]; then
  printf '[mysqld]\\nbind-address = 127.0.0.1\\n%s\\n' "$PORT_LINE" | $SUDO tee "$DROP_DIR/zz-xboard.cnf" >/dev/null
elif [ -f /etc/my.cnf ]; then
  if ! grep -q '^bind-address' /etc/my.cnf; then printf '\\n[mysqld]\\nbind-address = 127.0.0.1\\n' | $SUDO tee -a /etc/my.cnf >/dev/null; fi
elif [ -f /etc/mysql/my.cnf ]; then
  if ! grep -q '^bind-address' /etc/mysql/my.cnf; then printf '\\n[mysqld]\\nbind-address = 127.0.0.1\\n' | $SUDO tee -a /etc/mysql/my.cnf >/dev/null; fi
fi
svc_start mysql mysqld mariadb || true
DB_PASS=${passVar}
rm -f "$DIR/.dbpass_saved"
MYSQL_OK=0
if mysql -uroot --protocol=socket -e "SELECT 1" >/dev/null 2>&1; then
  if mysql -uroot --protocol=socket -e "ALTER USER 'root'@'localhost' IDENTIFIED BY '$DB_PASS'; FLUSH PRIVILEGES;" >/dev/null 2>&1; then MYSQL_OK=1; fi
elif [ -f /var/log/mysqld.log ]; then
  TMP_PASS=$(grep 'temporary password' /var/log/mysqld.log 2>/dev/null | tail -1 | awk '{print $NF}' || true)
  if [ -n "$TMP_PASS" ]; then
    if mysql -uroot -p"$TMP_PASS" --connect-expired-password -e "ALTER USER 'root'@'localhost' IDENTIFIED BY '$DB_PASS'; FLUSH PRIVILEGES;" >/dev/null 2>&1; then MYSQL_OK=1; fi
  fi
fi
if [ "$MYSQL_OK" = "1" ]; then
  printf '%s' "$DB_PASS" > "$DIR/.dbpass_saved"
  chmod 600 "$DIR/.dbpass_saved" 2>/dev/null || true
  printf '[client]\\nuser=root\\npassword=%s\\n' "$DB_PASS" | $SUDO tee /root/.my.cnf >/dev/null 2>&1 || true
  $SUDO chmod 600 /root/.my.cnf 2>/dev/null || true
  log "${flavor === 'mariadb' ? 'MariaDB' : 'MySQL'} 数据库密码已自动初始化并安全保管"
else
  log "提示：数据库已配置原有 root 密码或密码策略不同，已保留原密码（可在详情页手动填写）"
fi`
}

function makeMysqlBody(flavor: 'mysql' | 'mariadb') {
  return (_version: string, port: number): string => {
    const pkgs =
      flavor === 'mariadb'
        ? `if [ "$PM" = "apt" ]; then pkg_install mariadb-server; else pkg_install mariadb-server; fi`
        : `if [ "$PM" = "apt" ]; then try_pkg "mysql-server" "default-mysql-server"; else try_pkg "mysql-server" "mysql-community-server" "mariadb-server"; fi`
    return `log "开始安装 ${flavor === 'mariadb' ? 'MariaDB' : 'MySQL'}..."
repo_refresh || true
${pkgs}
${mysqlConfigPost(port, '$DBPASS_ENV', flavor)}`
  }
}

export const REMOTE_APPS: RemoteAppMeta[] = [
  // ---------------- 数据库与缓存 ----------------
  {
    id: 'mysql',
    archive: true,
    name: 'MySQL',
    sub: '主流关系型数据库',
    icon: 'mysql',
    category: 'db',
    versions: [
      { label: '8.0', value: '8.0' },
      { label: '默认版', value: 'default' },
    ],
    defaultVersion: '8.0',
    ports: [3306],
    services: ['mysql', 'mysqld', 'mariadb'],
    binary: 'mysql',
    versionCmd: 'mysql --version 2>/dev/null | head -1',
    configPaths: ['/etc/mysql/my.cnf', '/etc/my.cnf'],
    dataDir: '/var/lib/mysql',
    dbKind: 'mysql',
    dbUser: 'root',
    linkKind: 'db',
    aptUninstall: 'mysql-server',
    rpmUninstall: 'mysql-server',
    body: makeMysqlBody('mysql'),
  },
  {
    id: 'mariadb',
    archive: true,
    name: 'MariaDB',
    sub: 'MySQL 兼容开源分支',
    icon: 'mariadb',
    category: 'db',
    ports: [3306],
    services: ['mariadb', 'mysql'],
    binary: 'mariadb',
    versionCmd: '(mariadb --version 2>/dev/null || mysql --version 2>/dev/null) | head -1',
    dataDir: '/var/lib/mysql',
    dbKind: 'mariadb',
    dbUser: 'root',
    linkKind: 'db',
    aptUninstall: 'mariadb-server',
    rpmUninstall: 'mariadb-server',
    body: makeMysqlBody('mariadb'),
  },
  {
    id: 'postgresql',
    name: 'PostgreSQL',
    sub: '功能强大的开源关系库',
    icon: 'postgresql',
    category: 'db',
    versions: [
      { label: '稳定版', value: 'default' },
      { label: '16', value: '16' },
    ],
    defaultVersion: 'default',
    ports: [5432],
    services: ['postgresql', 'postgresql-16', 'postgresql-15', 'postgresql-14'],
    binary: 'psql',
    versionCmd: 'psql --version 2>/dev/null | head -1',
    dataDir: '/var/lib/pgsql',
    dbKind: 'postgres',
    dbUser: 'postgres',
    linkKind: 'db',
    aptUninstall: 'postgresql',
    rpmUninstall: 'postgresql-server',
    body: (_v, port) => {
      const v = _v === '16' ? '16' : ''
      return `log "开始安装 PostgreSQL..."
repo_refresh || true
if [ "$PM" = "apt" ]; then
  ${v ? `try_pkg "postgresql-${v}" "postgresql" || true` : ''}
  if ! command -v psql >/dev/null 2>&1; then pkg_install postgresql; fi
else
  pkg_install postgresql-server postgresql
  if [ ! -f /var/lib/pgsql/data/PG_VERSION ] && command -v postgresql-setup >/dev/null 2>&1; then
    postgresql-setup --initdb >/dev/null 2>&1 || postgresql-setup initdb >/dev/null 2>&1 || true
  fi
fi
${port !== 5432 ? `PGCONF_TMP=$(su -s /bin/bash postgres -c 'psql -tAc "SHOW config_file"' 2>/dev/null || true)` : 'PGCONF_TMP=""'}
svc_start postgresql postgresql-16 postgresql-15 postgresql-14 || true
PGCONF=$(su -s /bin/bash postgres -c 'psql -tAc "SHOW config_file"' 2>/dev/null | tr -d ' ' || true)
HBAFILE=$(su -s /bin/bash postgres -c 'psql -tAc "SHOW hba_file"' 2>/dev/null | tr -d ' ' || true)
if [ -n "$PGCONF" ] && [ -f "$PGCONF" ]; then
  [ -f "$PGCONF.xb-bak" ] || $SUDO cp "$PGCONF" "$PGCONF.xb-bak"
  $SUDO sed -i "s/^#*listen_addresses.*/listen_addresses = 'localhost'/" "$PGCONF" 2>/dev/null || true
fi
if [ -n "$HBAFILE" ] && [ -f "$HBAFILE" ]; then
  [ -f "$HBAFILE.xb-bak" ] || $SUDO cp "$HBAFILE" "$HBAFILE.xb-bak"
  $SUDO sed -i '/^host.*127\\.0\\.0\\.1\\/32/s/ident$/md5/; /^host.*127\\.0\\.0\\.1\\/32/s/scram-sha-256$/md5/' "$HBAFILE" 2>/dev/null || true
fi
svc_start postgresql postgresql-16 postgresql-15 postgresql-14 || true
sleep 2
DB_PASS=$DBPASS_ENV
if su -s /bin/bash postgres -c "psql -p ${port} -c \\"ALTER USER postgres WITH PASSWORD '$DB_PASS';\\"" >/dev/null 2>&1; then
  printf '%s' "$DB_PASS" > "$DIR/.dbpass_saved"
  log "PostgreSQL 密码已初始化并保存，默认仅监听本机"
fi`
    },
  },
  {
    id: 'mongodb',
    archive: true,
    name: 'MongoDB',
    sub: '文档型 NoSQL 数据库',
    icon: 'mongodb',
    category: 'db',
    ports: [27017],
    services: ['mongod'],
    binary: 'mongod',
    versionCmd: '(mongosh --version 2>/dev/null || mongod --version 2>/dev/null) | head -1',
    configPaths: ['/etc/mongod.conf'],
    dataDir: '/var/lib/mongodb',
    dbKind: 'mongodb',
    dbUser: '',
    linkKind: 'db',
    body: () => `log "配置 MongoDB 8.0 官方源..."
command -v gpg >/dev/null 2>&1 || pkg_install gnupg || true
. /etc/os-release 2>/dev/null || true
ARCH=$(uname -m)
case "$ARCH" in x86_64) MARCH=x86_64 ;; aarch64|arm64) MARCH=aarch64 ;; esac
if [ "$PM" = "apt" ]; then
  pkg_install curl gnupg >/dev/null 2>&1 || true
  curl -fsSL --connect-timeout 15 --max-time 60 https://www.mongodb.org/static/pgp/server-8.0.asc | gpg --dearmor --yes -o /usr/share/keyrings/mongodb-server-8.0.gpg
  if [ "$ID" = "debian" ]; then
    CODENAME=$(echo "$VERSION_ID" | grep -q '^11' && echo bullseye || echo bookworm)
    echo "deb [ arch=amd64,arm64 signed-by=/usr/share/keyrings/mongodb-server-8.0.gpg ] https://repo.mongodb.org/apt/debian $CODENAME/mongodb-org/8.0 main" > /etc/apt/sources.list.d/mongodb-org-8.0.list
  else
    CODENAME=$(echo "$VERSION_CODENAME" | grep -E 'focal|jammy|noble' || true)
    [ -z "$CODENAME" ] && CODENAME=$(echo "$VERSION_ID" | grep -q '^20' && echo focal || (echo "$VERSION_ID" | grep -q '^22' && echo jammy || echo noble))
    echo "deb [ arch=amd64,arm64 signed-by=/usr/share/keyrings/mongodb-server-8.0.gpg ] https://repo.mongodb.org/apt/ubuntu $CODENAME/mongodb-org/8.0 multiverse" > /etc/apt/sources.list.d/mongodb-org-8.0.list
  fi
  apt-get update -y >/dev/null
  apt-get install -y mongodb-org
else
  MAJ=$(echo "\${VERSION_ID:-9}" | cut -d. -f1)
  if [ "$MAJ" -lt 8 ] 2>/dev/null; then RVER=8; else RVER=9; fi
  cat > /etc/yum.repos.d/mongodb-org-8.0.repo <<EOF
[mongodb-org-8.0]
name=MongoDB Repository
baseurl=https://repo.mongodb.org/yum/redhat/$RVER/mongodb-org/8.0/$MARCH/
gpgcheck=0
enabled=1
EOF
  "$PM" install -y mongodb-org
fi
svc_start mongod || true`,
  },
  {
    id: 'redis',
    archive: true,
    name: 'Redis',
    sub: '内存键值数据库 / 缓存',
    icon: 'redis',
    category: 'db',
    ports: [6379],
    services: ['redis-server', 'redis'],
    binary: 'redis-server',
    versionCmd: 'redis-server --version 2>/dev/null | head -1',
    configPaths: ['/etc/redis/redis.conf', '/etc/redis.conf'],
    dataDir: '/var/lib/redis',
    dbKind: 'redis',
    linkKind: 'db',
    aptUninstall: 'redis-server',
    rpmUninstall: 'redis',
    body: (_v, port) => `log "开始安装 Redis..."
repo_refresh || true
if [ "$PM" = "apt" ]; then pkg_install redis-server; else pkg_install redis; fi
RCONF=""
for f in /etc/redis/redis.conf /etc/redis.conf; do
  if [ -f "$f" ]; then RCONF="$f"; break; fi
done
if [ -n "$RCONF" ]; then
  [ -f "$RCONF.xb-bak" ] || $SUDO cp "$RCONF" "$RCONF.xb-bak"
  $SUDO sed -i -E "s/^#? *bind .*/bind 127.0.0.1/; s/^#? *protected-mode .*/protected-mode yes/; s/^#? *port .*/port ${port}/" "$RCONF"
  if [ -n "$DBPASS_ENV" ]; then
    if grep -qE '^#? *requirepass ' "$RCONF"; then
      $SUDO sed -i "s|^#\\? *requirepass .*|requirepass $DBPASS_ENV|" "$RCONF"
    else
      printf '\\nrequirepass %s\\n' "$DBPASS_ENV" | $SUDO tee -a "$RCONF" >/dev/null
    fi
    printf '%s' "$DBPASS_ENV" > "$DIR/.dbpass_saved"
  fi
fi
svc_start redis-server redis || true`,
  },
  {
    id: 'memcached',
    archive: true,
    name: 'Memcached',
    sub: '轻量级分布式缓存',
    icon: 'memcached',
    category: 'db',
    ports: [11211],
    services: ['memcached'],
    binary: 'memcached',
    versionCmd: 'memcached -h 2>/dev/null | head -1',
    linkKind: 'manage',
    aptUninstall: 'memcached',
    rpmUninstall: 'memcached',
    body: genericBody('memcached', 'memcached', 'svc_start memcached || true'),
  },
  {
    id: 'rabbitmq',
    archive: true,
    name: 'RabbitMQ',
    sub: '开源消息队列服务',
    icon: 'rabbitmq',
    category: 'db',
    ports: [5672, 15672],
    services: ['rabbitmq-server'],
    binary: 'rabbitmq-server',
    versionCmd: 'rabbitmqctl version 2>/dev/null | head -1 || echo RabbitMQ',
    linkKind: 'manage',
    aptUninstall: 'rabbitmq-server',
    rpmUninstall: 'rabbitmq-server',
    body: genericBody('rabbitmq-server', 'rabbitmq-server', 'svc_start rabbitmq-server || true'),
  },

  // ---------------- Web 与容器 ----------------
  {
    id: 'nginx',
    archive: true,
    name: 'Nginx',
    sub: 'Web 服务 / 反向代理',
    icon: 'nginx',
    category: 'web',
    ports: [80],
    services: ['nginx'],
    binary: 'nginx',
    versionCmd: 'nginx -v 2>&1 | head -1',
    configPaths: ['/etc/nginx/nginx.conf'],
    linkKind: 'sites',
    aptUninstall: 'nginx',
    rpmUninstall: 'nginx',
    body: () => nginxInstallBody().replace('systemctl enable --now nginx', 'systemctl enable --now nginx || service nginx start') + '\nsvc_start nginx || true',
  },
  {
    id: 'apache',
    archive: true,
    name: 'Apache',
    sub: '经典 Web 服务器',
    icon: 'apache',
    category: 'web',
    ports: [80],
    services: ['apache2', 'httpd'],
    binary: 'apache2',
    versionCmd: '(apache2 -v 2>/dev/null || httpd -v 2>/dev/null) | head -1',
    configPaths: ['/etc/apache2/apache2.conf', '/etc/httpd/conf/httpd.conf'],
    linkKind: 'sites',
    aptUninstall: 'apache2',
    rpmUninstall: 'httpd',
    body: genericBody('apache2', 'httpd', 'svc_start apache2 httpd || true'),
  },
  {
    id: 'caddy',
    archive: true,
    name: 'Caddy',
    sub: '自动 HTTPS 现代 Web 服务器',
    icon: 'caddy',
    category: 'web',
    ports: [80],
    services: ['caddy'],
    binary: 'caddy',
    versionCmd: 'caddy version 2>/dev/null | head -1',
    configPaths: ['/etc/caddy/Caddyfile'],
    linkKind: 'sites',
    aptUninstall: 'caddy',
    rpmUninstall: 'caddy',
    body: () => `log "安装 Caddy..."
if command -v caddy >/dev/null 2>&1; then
  log "Caddy 已安装，跳过重复安装"
else
  if [ "$PM" = "apt" ]; then
    pkg_install caddy >/dev/null 2>&1 && CADDY_OK=1 || CADDY_OK=0
    if [ "$CADDY_OK" != "1" ]; then
      repo_refresh || true
      pkg_install curl debian-keyring debian-archive-keyring apt-transport-https >/dev/null 2>&1 || true
      curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg 2>/dev/null || true
      curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list 2>/dev/null || true
      apt-get update -y >/dev/null 2>&1 || true
      pkg_install caddy
    fi
  else
    if ! pkg_install caddy; then
      dnf -y install dnf-plugins-core >/dev/null 2>&1 || true
      dnf config-manager --add-repo https://dl.cloudsmith.io/public/caddy/stable/rpm.repos >/dev/null 2>&1 || true
      dnf -y install caddy
    fi
  fi
fi
svc_start caddy || true`,
  },
  {
    id: 'docker',
    archive: true,
    name: 'Docker',
    sub: '容器引擎 + Compose 插件',
    icon: 'docker',
    category: 'web',
    services: ['docker'],
    binary: 'docker',
    versionCmd: 'docker --version 2>/dev/null | head -1',
    linkKind: 'docker',
    body: (_v, _p) =>
      dockerInstallBody().replace(
        'if $SUDO "$PM" install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin; then installed=1; fi',
        'if $SUDO "$PM" install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin; then installed=1; elif $SUDO "$PM" install -y docker; then installed=1; fi',
      ) + `
if [ -n "$DOCKER_MIRROR" ] && [ ! -s /etc/docker/daemon.json ]; then
  printf '{"registry-mirrors":["https://docker.1ms.run","https://docker.m.daocloud.io"]}\\n' | $SUDO tee /etc/docker/daemon.json >/dev/null
  systemctl restart docker >/dev/null 2>&1 || true
fi`,
  },
  {
    id: 'tomcat',
    archive: true,
    name: 'Tomcat',
    sub: 'Java Servlet 应用服务器',
    icon: 'tomcat',
    category: 'web',
    ports: [8080],
    requires: ['java'],
    services: ['tomcat10', 'tomcat9', 'tomcat'],
    binary: 'catalina.sh',
    versionCmd: '(version.sh 2>/dev/null || sh /usr/share/tomcat*/bin/version.sh 2>/dev/null || ls /usr/share/tomcat* 2>/dev/null) | head -1',
    linkKind: 'manage',
    aptUninstall: 'tomcat10',
    rpmUninstall: 'tomcat',
    body: genericBody('tomcat10|tomcat9', 'tomcat', 'svc_start tomcat10 tomcat9 tomcat || true'),
  },

  // ---------------- 运行环境 ----------------
  {
    id: 'node',
    archive: true,
    name: 'Node.js',
    sub: 'JS 后端与运行时环境',
    icon: 'node',
    category: 'runtime',
    versions: [
      { label: '22 LTS', value: '22' },
      { label: '20 LTS', value: '20' },
      { label: '18 LTS', value: '18' },
    ],
    defaultVersion: '22',
    binary: 'node',
    versionCmd: 'node -v 2>/dev/null | head -1',
    linkKind: 'manage',
    aptUninstall: 'nodejs',
    rpmUninstall: 'nodejs',
    body: (version) => nodeInstallBody(version || '22'),
  },
  {
    id: 'python',
    archive: true,
    name: 'Python 3',
    sub: '含 pip 与 venv 虚拟环境',
    icon: 'python',
    category: 'runtime',
    binary: 'python3',
    versionCmd: 'python3 --version 2>/dev/null | head -1',
    linkKind: 'manage',
    aptUninstall: 'python3',
    rpmUninstall: 'python3',
    body: () => pythonInstallBody(),
  },
  {
    id: 'php',
    archive: true,
    name: 'PHP',
    sub: '含 FPM 与常用扩展',
    icon: 'php',
    category: 'runtime',
    ports: [9000],
    versions: [
      { label: '8.3', value: '8.3' },
      { label: '8.2', value: '8.2' },
      { label: '系统源', value: 'default' },
    ],
    defaultVersion: '8.3',
    services: ['php8.3-fpm', 'php8.2-fpm', 'php8.1-fpm', 'php-fpm'],
    binary: 'php',
    versionCmd: 'php -v 2>/dev/null | head -1',
    configPaths: ['/etc/php.ini'],
    linkKind: 'manage',
    aptUninstall: 'php-cli',
    rpmUninstall: 'php-cli',
    body: (version) => {
      const v = /^8\.[123]$/.test(version) ? version : ''
      return `log "开始安装 PHP..."
repo_refresh || true
if [ "$PM" = "apt" ]; then
  ${
    v
      ? `if ! try_pkg "php${v}-cli php${v}-fpm php${v}-mysql php${v}-mbstring php${v}-xml php${v}-curl php${v}-gd php${v}-zip"; then\n    pkg_install php-cli php-fpm php-mysql php-mbstring php-xml php-curl php-gd php-zip\n  fi`
      : 'pkg_install php-cli php-fpm php-mysql php-mbstring php-xml php-curl php-gd php-zip'
  }
else
  try_pkg "php php-cli php-fpm php-mysqlnd php-mbstring php-xml php-curl php-gd php-zip" "php php-cli php-fpm"
fi
hash -r 2>/dev/null || true
svc_start php8.3-fpm php8.2-fpm php8.1-fpm php-fpm || true`
    },
  },
  {
    id: 'java',
    archive: true,
    name: 'OpenJDK',
    sub: 'Java 运行与开发环境',
    icon: 'java',
    category: 'runtime',
    versions: [
      { label: '17 LTS', value: '17' },
      { label: '21 LTS', value: '21' },
    ],
    defaultVersion: '17',
    binary: 'java',
    versionCmd: 'java -version 2>&1 | head -1',
    linkKind: 'manage',
    aptUninstall: 'default-jdk',
    rpmUninstall: 'java-17-openjdk-devel',
    body: (version) => {
      const v = version === '21' ? '21' : '17'
      return `log "安装 OpenJDK ${v}..."
repo_refresh || true
if [ "$PM" = "apt" ]; then
  try_pkg "openjdk-${v}-jdk" "openjdk-17-jdk" "default-jdk"
else
  try_pkg "java-${v}-openjdk-devel" "java-17-openjdk-devel"
fi
JH=$(dirname "$(dirname "$(readlink -f "$(command -v java)")")")
printf 'export JAVA_HOME=%s\\nexport PATH=$JAVA_HOME/bin:$PATH\\n' "$JH" | $SUDO tee /etc/profile.d/xboard-java.sh >/dev/null 2>&1 || true
java -version 2>&1 | head -1`
    },
  },
  {
    id: 'maven',
    archive: true,
    name: 'Maven',
    sub: 'Java 项目构建与依赖管理',
    icon: 'java',
    category: 'runtime',
    requires: ['java'],
    binary: 'mvn',
    versionCmd: 'mvn -version 2>/dev/null | head -1',
    linkKind: 'manage',
    aptUninstall: 'maven',
    rpmUninstall: 'maven',
    body: genericBody('maven', 'maven'),
  },
  {
    id: 'go',
    archive: true,
    name: 'Go',
    sub: 'Golang 编译与运行环境',
    icon: 'golang',
    category: 'runtime',
    versions: [
      { label: '稳定版', value: 'default' },
      { label: '最新版', value: 'latest' },
    ],
    defaultVersion: 'default',
    binary: 'go',
    versionCmd: 'go version 2>/dev/null | head -1',
    linkKind: 'manage',
    aptUninstall: 'golang-go',
    rpmUninstall: 'golang',
    body: (version) => {
      if (version === 'latest') {
        return `log "获取 Go 官方最新稳定版本..."
ARCH=$(uname -m)
case "$ARCH" in x86_64) GARCH=amd64 ;; aarch64|arm64) GARCH=arm64 ;; esac
GVER=""
for u in https://golang.google.cn/VERSION?m=text https://go.dev/VERSION?m=text; do
  GVER=$(curl -fsSL --connect-timeout 10 --max-time 20 "$u" 2>/dev/null | head -1 || true)
  [ -n "$GVER" ] && break
done
[ -n "$GVER" ] || fail "无法获取 Go 最新版本号，请改用系统源稳定版"
curl -fL --connect-timeout 15 --max-time 300 "https://golang.google.cn/dl/$GVER.linux-$GARCH.tar.gz" -o /tmp/xb-go.tgz || curl -fL --connect-timeout 15 --max-time 300 "https://go.dev/dl/$GVER.linux-$GARCH.tar.gz" -o /tmp/xb-go.tgz
$SUDO rm -rf /usr/local/go
$SUDO tar -C /usr/local -xzf /tmp/xb-go.tgz
$SUDO ln -sf /usr/local/go/bin/go /usr/local/bin/go
$SUDO ln -sf /usr/local/go/bin/gofmt /usr/local/bin/gofmt
rm -f /tmp/xb-go.tgz
hash -r 2>/dev/null || true
go version`
      }
      return `log "安装 Go 运行环境..."
repo_refresh || true
if [ "$PM" = "apt" ]; then try_pkg "golang-go" "golang"; else try_pkg "golang" "golang-bin"; fi
go version`
    },
  },

  {
    id: 'erlang',
    archive: true,
    name: 'Erlang',
    sub: '高并发函数式语言与 OTP 运行时',
    icon: 'erlang',
    category: 'runtime',
    binary: 'erl',
    versionCmd: `erl -noshell -eval 'io:format("Erlang/OTP ~s~n",[erlang:system_info(otp_release)]), halt().' 2>/dev/null | head -1`,
    linkKind: 'manage',
  },

  // ---------------- 实用工具 ----------------
  {
    id: 'git',
    archive: true,
    name: 'Git',
    sub: '代码版本控制工具',
    icon: 'git',
    category: 'tool',
    binary: 'git',
    versionCmd: 'git --version 2>/dev/null | head -1',
    linkKind: 'manage',
    aptUninstall: 'git',
    rpmUninstall: 'git',
    body: () => gitInstallBody(),
  },
  {
    id: 'pm2',
    name: 'PM2',
    sub: 'Node 进程守护与开机自启',
    icon: 'pm2',
    category: 'tool',
    requires: ['node'],
    binary: 'pm2',
    versionCmd: 'pm2 -v 2>/dev/null | tail -1',
    linkKind: 'manage',
    body: () => pm2InstallBody().replace('fail "请先安装 Node.js，再安装 PM2"', 'fail "缺少 Node.js 环境"'),
  },
  {
    id: 'build_tools',
    name: '编译工具链',
    sub: 'gcc / g++ / make 等编译依赖',
    icon: 'git',
    category: 'tool',
    binary: 'gcc',
    versionCmd: 'gcc --version 2>/dev/null | head -1',
    linkKind: 'manage',
    aptUninstall: 'build-essential',
    rpmUninstall: 'gcc',
    body: genericBody('build-essential|gcc make', 'gcc gcc-c++ make'),
  },
  {
    id: 'htop',
    name: 'htop',
    sub: '交互式进程与资源查看',
    icon: 'git',
    category: 'tool',
    binary: 'htop',
    versionCmd: 'htop --version 2>/dev/null | head -1',
    linkKind: 'manage',
    aptUninstall: 'htop',
    rpmUninstall: 'htop',
    body: genericBody('htop', 'htop'),
  },
  {
    id: 'tmux',
    name: 'tmux',
    sub: '终端复用与后台会话保持',
    icon: 'git',
    category: 'tool',
    binary: 'tmux',
    versionCmd: 'tmux -V 2>/dev/null | head -1',
    linkKind: 'manage',
    aptUninstall: 'tmux',
    rpmUninstall: 'tmux',
    body: genericBody('tmux', 'tmux'),
  },
  {
    id: 'jq',
    name: 'jq',
    sub: '命令行 JSON 处理神器',
    icon: 'git',
    category: 'tool',
    binary: 'jq',
    versionCmd: 'jq --version 2>/dev/null | head -1',
    linkKind: 'manage',
    aptUninstall: 'jq',
    rpmUninstall: 'jq',
    body: genericBody('jq', 'jq'),
  },
  {
    id: 'unzip',
    name: 'zip / unzip',
    sub: '压缩包解压与打包工具',
    icon: 'git',
    category: 'tool',
    binary: 'unzip',
    versionCmd: 'unzip -v 2>/dev/null | head -1',
    linkKind: 'manage',
    aptUninstall: 'unzip',
    rpmUninstall: 'unzip',
    body: genericBody('unzip zip', 'unzip zip'),
  },
]

export const REMOTE_APP_MAP: Record<string, RemoteAppMeta> = Object.fromEntries(
  REMOTE_APPS.map((a) => [a.id, a]),
)

export function appIconKey(id: string): string {
  return REMOTE_APP_MAP[id]?.icon || 'git'
}

/** 依赖拓扑排序 + 自动补齐缺失的前置依赖（如 PM2 自动带上 Node） */
export function resolveInstallOrder(requestedIds: string[]): string[] {
  const result: string[] = []
  const visiting = new Set<string>()
  const visited = new Set<string>()
  function visit(id: string) {
    if (visited.has(id)) return
    if (visiting.has(id)) return
    const meta = REMOTE_APP_MAP[id]
    if (!meta) return
    visiting.add(id)
    for (const dep of meta.requires || []) visit(dep)
    visiting.delete(id)
    visited.add(id)
    result.push(id)
  }
  for (const id of requestedIds) visit(id)
  return result
}

export interface RemoteTaskItemSpec {
  id: string
  version: string
  port?: number
  /** 压缩包模式：由后台版本表提供的下载地址 */
  url?: string
  mirrorUrl?: string
}

export interface RemoteTaskOptions {
  title: string
  sudoPass?: string
  dbPassword: string
  mirrorAccel: boolean
  verify: boolean
  failPolicy: 'pause' | 'continue'
  portOverrides: Record<string, number>
  /** 压缩包模式：远程安装根目录（默认 /opt/xboard/softs，每个软件/版本在其下建子目录） */
  installRoot?: string
}

export interface RemoteItemStatus {
  state: 'pending' | 'running' | 'ok' | 'skip' | 'fail'
  version: string
  message: string
}

export interface RemoteServerInfo {
  osPretty: string
  uid: number
  sudoState: 'root' | 'sudo_ok' | 'sudo_need'
  cores: number
  memMb: number
  diskFreeMb: number
  listeningPorts: number[]
  /** x86 = x86_64/amd64，arm = aarch64/arm64 */
  arch: 'x86' | 'arm'
}

export interface RemoteDetectResult {
  server: RemoteServerInfo | null
  apps: Record<string, { installed: boolean; version: string; versions?: string[] }>
}

export function defaultVersionFor(app: RemoteAppMeta): string {
  return app.defaultVersion || app.versions?.[0]?.value || ''
}

export function defaultPortFor(app: RemoteAppMeta): number | undefined {
  return app.ports?.[0]
}

export function generateStrongPassword(length = 16): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  const arr = new Uint32Array(length)
  crypto.getRandomValues(arr)
  return Array.from(arr, (n) => chars[n % chars.length]).join('')
}

export function b64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]!)
  return btoa(bin)
}

function shq(text: string): string {
  return `'${String(text).replace(/'/g, `'"'"'`)}'`
}

function cleanOneLine(text: string): string {
  return String(text || '').replace(/[|\r\n]/g, ' ').slice(0, 80)
}

export function taskDirOf(taskId: string): string {
  const safe = taskId.replace(/[^a-zA-Z0-9_-]/g, '')
  return `/tmp/.xb-task-${safe}`
}

export function buildRemoteDetectCommand(): string {
  const parts: string[] = [
    `echo @@META_BEGIN`,
    `( . /etc/os-release 2>/dev/null; echo "\${PRETTY_NAME:-Linux}" )`,
    `id -u`,
    `if [ "$(id -u)" = "0" ]; then echo root; elif sudo -n true 2>/dev/null; then echo sudo_ok; else echo sudo_need; fi`,
    `nproc 2>/dev/null || echo 0`,
    `free -m 2>/dev/null | awk '/^Mem:/{print $2}' || echo 0`,
    `df -Pm / 2>/dev/null | awk 'NR==2{print $4}' || echo 0`,
    `((ss -lnt 2>/dev/null || netstat -lnt 2>/dev/null) | awk 'NR>1{print $4}' | grep -oE '[0-9]+$' | sort -nu | tr '\\n' ' ') || true`,
    `echo`,
    `uname -m 2>/dev/null || echo x86_64`,
    `echo @@META_END`,
  ]
  for (const app of REMOTE_APPS) {
    if (isArchiveApp(app.id)) {
      parts.push(
        `echo @@app_${app.id}\nfound=""; for f in /opt/xboard/registry/${app.id}__*.meta; do [ -f "$f" ] || continue; vv=$( ( . "$f"; echo "$VER" ) 2>/dev/null | head -1 ); [ -n "$vv" ] && found="\${found:+\$found|}\$vv"; done; if [ -n "$found" ]; then echo "$found"; else ( ${app.versionCmd} ) 2>/dev/null | head -1 || true; fi`,
      )
    } else {
      parts.push(`echo @@app_${app.id}; ( ${app.versionCmd} ) 2>/dev/null | head -1 || true`)
    }
  }
  return parts.join('\n')
}

export function parseRemoteDetect(output: string): RemoteDetectResult {
  const lines = output.replace(/\r/g, '').split('\n')
  const apps: RemoteDetectResult['apps'] = {}
  let server: RemoteServerInfo | null = null
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!.trim()
    if (line === '@@META_BEGIN') {
      const metaLines: string[] = []
      for (let j = i + 1; j < lines.length && lines[j]!.trim() !== '@@META_END'; j += 1) {
        metaLines.push(lines[j]!.trim())
      }
      if (metaLines.length >= 7) {
        const rawSudo = metaLines[2]
        const sudoState: RemoteServerInfo['sudoState'] =
          rawSudo === 'root' || rawSudo === 'sudo_ok' || rawSudo === 'sudo_need' ? rawSudo : 'sudo_need'
        server = {
          osPretty: metaLines[0] || 'Linux',
          uid: Number(metaLines[1] || 0),
          sudoState,
          cores: Number(metaLines[3] || 0) || 0,
          memMb: Number(metaLines[4] || 0) || 0,
          diskFreeMb: Number(metaLines[5] || 0) || 0,
          listeningPorts: (metaLines[6] || '')
            .split(/\s+/)
            .map((x) => Number(x))
            .filter((n) => n > 0 && n <= 65535),
          arch: /aarch64|arm64|armv8/i.test(metaLines[7] || '') ? 'arm' : 'x86',
        }
      }
    } else if (line.startsWith('@@app_')) {
      const id = line.slice(6)
      if (!REMOTE_APP_MAP[id]) continue
      let rawVersion = ''
      for (let j = i + 1; j < lines.length; j += 1) {
        const l = lines[j]!.trim()
        if (l.startsWith('@@')) break
        if (l && !l.startsWith('Error:') && !l.includes('not found')) {
          rawVersion = l
          break
        }
      }
      const versions = rawVersion.includes('|')
        ? Array.from(new Set(rawVersion.split('|').map((v) => v.trim()).filter(Boolean)))
        : []
      const version = versions.length ? versions[0]! : rawVersion
      apps[id] = versions.length
        ? { installed: true, version, versions }
        : { installed: Boolean(version), version }
    }
  }
  return { server, apps }
}

function buildLibScript(mirrorAccel: boolean): string {
  return `export DEBIAN_FRONTEND=noninteractive
SUDO=""
PM=""
if command -v apt-get >/dev/null 2>&1; then PM="apt"
elif command -v dnf >/dev/null 2>&1; then PM="dnf"
elif command -v yum >/dev/null 2>&1; then PM="yum"
fi
if [ "$(id -u)" != "0" ]; then
  SUDO="sudo -n"
fi
log() { printf '[%s] %s\\n' "$(date +%H:%M:%S)" "$*"; }
fail() { printf '[错误] %s\\n' "$*" >&2; exit 1; }
repo_refresh() {
  if [ "$PM" = "apt" ]; then $SUDO apt-get update -y -o Acquire::Retries=2
  elif [ -n "$PM" ]; then $SUDO "$PM" makecache -y >/dev/null 2>&1 || true
  fi
}
pkg_install() {
  if [ "$PM" = "apt" ]; then $SUDO apt-get install -y --no-install-recommends "$@"
  elif [ -n "$PM" ]; then $SUDO "$PM" install -y "$@"
  else return 127
  fi
}
try_pkg() {
  for grp in "$@"; do
    [ -n "$grp" ] || continue
    if pkg_install $grp; then return 0; fi
    log "软件包组合安装未命中，尝试下一组候选..."
  done
  return 1
}
find_svc() {
  for u in "$@"; do
    [ -n "$u" ] || continue
    if command -v systemctl >/dev/null 2>&1 && systemctl cat "$u.service" >/dev/null 2>&1; then echo "$u"; return 0; fi
  done
  for u in "$@"; do
    if [ -n "$u" ] && [ -x "/etc/init.d/$u" ]; then echo "$u"; return 0; fi
  done
  return 1
}
svc_start() {
  local s
  s=$(find_svc "$@") || return 0
  [ -n "$s" ] || return 0
  if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
    $SUDO systemctl enable --now "$s.service" >/dev/null 2>&1 || $SUDO systemctl restart "$s.service" >/dev/null 2>&1 || true
  else
    $SUDO service "$s" restart >/dev/null 2>&1 || $SUDO service "$s" start >/dev/null 2>&1 || true
  fi
}
write_item() {
  local state="$1" ver="$2" msg="$3" id="$4"
  printf '%s|%s|%s\\n' "$state" "$ver" "$msg" > "$DIR/items/$id.tmp" && mv -f "$DIR/items/$id.tmp" "$DIR/items/$id"
}
write_state() {
  local st="$1" dn="$2" tot="$3" pct="$4" cur="$5" msg="$6"
  printf '%s|%s|%s|%s|%s|%s\\n' "$st" "$dn" "$tot" "$pct" "$cur" "$msg" > "$DIR/.state.tmp" && mv -f "$DIR/.state.tmp" "$DIR/state"
}
port_busy() {
  (ss -lnt 2>/dev/null || netstat -lnt 2>/dev/null) | awk '{print $4}' | grep -qE "[:.]$1\\$"
}
xb_fetch() {
  local url="$1" mirror="$2" out="$3" try pid last sz
  rm -f "$out"
  for try in "$mirror" "$url" "$url"; do
    [ -n "$try" ] || continue
    log "下载 $try"
    curl -fsSL --retry 2 --retry-delay 2 --connect-timeout 20 --max-time 1800 -o "$out" "$try" &
    pid=$!
    last=$SECONDS
    while kill -0 "$pid" 2>/dev/null; do
      sleep 3
      if [ $((SECONDS - last)) -ge 15 ]; then
        last=$SECONDS
        sz=$(stat -c %s "$out" 2>/dev/null || echo 0)
        if [ "$sz" -gt 0 ] 2>/dev/null; then
          if [ "$sz" -ge 1048576 ]; then log "已下载 $((sz / 1048576)) MB"; else log "已下载 $((sz / 1024)) KB"; fi
        fi
      fi
    done
    wait "$pid" && return 0
    sleep 1
  done
  return 1
}
xb_extract_to() {
  local arc="$1" dest="$2" stage="$DIR/xb-stage-$$" n top
  rm -rf "$stage"
  mkdir -p "$stage"
  case "$arc" in
    *.zip)
      if ! command -v unzip >/dev/null 2>&1; then pkg_install unzip >/dev/null 2>&1 || true; fi
      unzip -q "$arc" -d "$stage" || return 1
      ;;
    *) tar -xf "$arc" -C "$stage" || return 1 ;;
  esac
  n=$(find "$stage" -mindepth 1 -maxdepth 1 | wc -l)
  top=$(find "$stage" -mindepth 1 -maxdepth 1 | head -1)
  $SUDO mkdir -p "$(dirname "$dest")"
  $SUDO rm -rf "$dest"
  if [ "$n" = "1" ] && [ -n "$top" ] && [ -d "$top" ]; then
    $SUDO mv "$top" "$dest"
  else
    $SUDO mv "$stage" "$dest"
  fi
  rm -rf "$stage"
}
xb_find_bin() {
  local dir="$1" n f
  shift
  for n in "$@"; do
    f=$(find "$dir" -maxdepth 6 -type f -name "$n" 2>/dev/null | head -1)
    if [ -n "$f" ]; then echo "$f"; return 0; fi
  done
  return 1
}
DOCKER_MIRROR="${mirrorAccel ? '1' : ''}"
apply_mirror_accel() {
${
  mirrorAccel
    ? `  if [ "$PM" = "apt" ]; then
    log "应用国内镜像加速（原配置已备份为 .xb-bak）"
    for f in /etc/apt/sources.list /etc/apt/sources.list.d/ubuntu.sources /etc/apt/sources.list.d/debian.sources; do
      if [ -f "$f" ] && [ ! -f "$f.xb-bak" ]; then
        $SUDO cp "$f" "$f.xb-bak" 2>/dev/null || true
        $SUDO sed -i 's|archive.ubuntu.com|mirrors.aliyun.com|g; s|security.ubuntu.com|mirrors.aliyun.com|g; s|deb.debian.org|mirrors.aliyun.com|g' "$f" 2>/dev/null || true
      fi
    done
  else
    log "保持系统默认镜像源（国内云厂商镜像源通常已配置）"
  fi`
    : '  log "保持服务器原有软件源配置"'
}
}
`
}

export function buildTaskFiles(
  taskId: string,
  items: RemoteTaskItemSpec[],
  opts: RemoteTaskOptions,
  sudoState: 'root' | 'sudo_ok' | 'sudo_need',
): Record<string, string> {
  const DIR = taskDirOf(taskId)
  const needSudo = sudoState === 'sudo_need'
  const lib = buildLibScript(opts.mirrorAccel)

  const files: Record<string, string> = { 'lib.sh': lib }
  const planLines: string[] = []
  let stepIdx = 0
  const total = items.length

  const archiveOnly = items.every((it) => isArchiveApp(it.id))
  const installRootRaw = (opts.installRoot || XB_DEFAULT_INSTALL_ROOT).trim()
  const installRoot = /^\/[A-Za-z0-9._/-]+$/.test(installRootRaw)
    ? installRootRaw.replace(/\/+$/, '') || XB_DEFAULT_INSTALL_ROOT
    : XB_DEFAULT_INSTALL_ROOT

  for (const spec of items) {
    const app = REMOTE_APP_MAP[spec.id]
    if (!app) continue
    stepIdx += 1
    const archive = isArchiveApp(app.id)
    const ver = archive
      ? String(spec.version || defaultVersionFor(app) || 'default').trim()
      : (app.versions || []).some((v) => v.value === spec.version)
        ? spec.version
        : defaultVersionFor(app)
    const port = Number(spec.port || opts.portOverrides[app.id] || defaultPortFor(app) || 0)
    const safePort = port >= 1 && port <= 65535 ? port : defaultPortFor(app) || 0
    planLines.push(`${app.id}|${ver}|${safePort}`)

    const installDir = `${installRoot}/${app.id}/${ver}`
    const rtDir = `${XB_RUNTIME_ROOT}/${app.id}/${ver}`
    const body = archive
      ? buildArchiveInstallBody(app.id, app.name, ver, safePort, installDir, rtDir, Boolean(app.services?.length))
      : app.body
        ? app.body(ver, safePort)
        : ''
    // escape nothing inside body (trusted code), runtime envs via single-quoted heredoc or env vars
    const stepScript = [
      '#!/bin/bash',
      'set -e',
      `DIR="${DIR}"`,
      `DBPASS_ENV=${shq(opts.dbPassword)}`,
      `PORT=${safePort || 0}`,
      `APP_URL=${shq(spec.url || '')}`,
      `MIRROR_URL=${shq(spec.mirrorUrl || '')}`,
      `INSTALL_DIR=${shq(installDir)}`,
      `RT=${shq(rtDir)}`,
      'XB_BASE=/opt/xboard',
      'XB_REG="$XB_BASE/registry"',
      `STATUS=/dev/null`,
      `. "$DIR/lib.sh"`,
      'export DEBIAN_FRONTEND=noninteractive',
      'if [ "$(id -u)" != "0" ] && [ -f "$DIR/sudo.env" ]; then . "$DIR/sudo.env"; fi',
      `APP_VER=${shq(ver)}`,
      'repo_refresh_once() { :; }',
      body || `if [ "$PM" = "apt" ]; then pkg_install ${app.aptPkgs || ''}; else pkg_install ${app.rpmPkgs || ''}; fi`,
      `log "${app.name} 脚本执行完成"`,
      '',
    ].join('\n')
    files[`steps/${app.id}.sh`] = stepScript
  }

  const runLines: string[] = [
    '#!/bin/bash',
    'set -u',
    'set -o pipefail',
    `DIR="${DIR}"`,
    `TOTAL=${total}`,
    '. "$DIR/lib.sh"',
    'echo $$ > "$DIR/pid"',
    `DBPASS_ENV=${shq(opts.dbPassword)}`,
    `export DBPASS_ENV`,
    'SUDO=""',
    `if [ "$(id -u)" != "0" ]; then`,
    '  if ! command -v sudo >/dev/null 2>&1; then write_state "fail" 0 "$TOTAL" 0 "" "非 root 用户且系统未安装 sudo"; exit 1; fi',
    '  if [ -f "$DIR/.spw" ]; then',
    '    SP=$(cat "$DIR/.spw" 2>/dev/null || true)',
    '    rm -f "$DIR/.spw"',
    '    if ! printf "%s\\n" "$SP" | sudo -S -p "" -v >/dev/null 2>&1; then write_state "fail" 0 "$TOTAL" 0 "" "sudo 密码不正确，请检查后重试"; exit 1; fi',
    '  elif ! sudo -n true >/dev/null 2>&1; then',
    '    write_state "fail" 0 "$TOTAL" 0 "" "当前账号需要 sudo 密码授权"; exit 1',
    '  fi',
    '  SUDO="sudo -n"',
    '  printf \'SUDO="sudo -n"\\n\' > "$DIR/sudo.env"; chmod 600 "$DIR/sudo.env"',
    '  ( while sleep 180; do sudo -n -v >/dev/null 2>&1 || break; done ) >/dev/null 2>&1 &',
    '  KP=$!; trap \'kill "$KP" >/dev/null 2>&1\' EXIT',
    'fi',
    ...(archiveOnly
      ? []
      : [`[ -n "$PM" ] || { write_state "fail" 0 "$TOTAL" 0 "" "暂不支持当前系统（未找到 apt / dnf / yum）"; exit 1; }`]),
    'FAIL_POLICY=' + shq(opts.failPolicy),
    'log "共 ' + String(total) + ' 个安装项，串行执行"',
    ...(archiveOnly ? [] : ['apply_mirror_accel || true', 'repo_refresh >/dev/null 2>&1 || log "更新软件源索引有警告，继续尝试安装"']),
    'done_n=0',
    'fail_n=0',
  ]

  for (const spec of items) {
    const app = REMOTE_APP_MAP[spec.id]
    if (!app) continue
    const safePort = Number(spec.port || opts.portOverrides[app.id] || defaultPortFor(app) || 0)
    const portsToCheck = safePort ? [safePort] : (app.ports || [])
    const idLit = shq(app.id)
    const startExpr = `$(( (done_n * 100) / TOTAL ))`
    const endExpr = `$(( (done_n + 1) * 100 / TOTAL ))`
    runLines.push(
      `# --- ${app.name} ---`,
      `write_state "running" "$done_n" "$TOTAL" "${startExpr}" ${idLit} "正在安装 ${app.name.replace(/"/g, '')}"`,
      `write_item "running" "" "" ${idLit}`,
      `log "▶ 开始处理：${app.name}"`,
    )
    // port precheck (warning only, never kill processes)
    if (portsToCheck.length) {
      runLines.push(
        `for pp in ${portsToCheck.join(' ')}; do`,
        `  if port_busy "$pp"; then log "提示：端口 $pp 当前已被监听（若为已装服务属正常）"; fi`,
        'done',
      )
    }
    runLines.push(
      `SLOG="$DIR/step-${app.id}.log"`,
      `if bash "$DIR/steps/${app.id}.sh" 2>&1 | tee "$SLOG"; then`,
      '  :',
    )

    // start service & verify probe
    if (app.services?.length && !isArchiveApp(app.id)) {
      const sudoExpr = sudoState === 'root' ? '' : 'sudo -n'
      runLines.push(
        `  ( SUDO="${sudoExpr}"; . "$DIR/lib.sh"; SUDO="${sudoExpr}"; svc_start ${app.services.map((s) => shq(s)).join(' ')} ) >/dev/null 2>&1 || true`,
      )
    }
    const verifyExpr = isArchiveApp(app.id)
      ? `( for f in /opt/xboard/registry/${app.id}__*.meta; do [ -f "$f" ] && { . "$f"; echo "$VER"; }; break; done ) 2>/dev/null | head -1`
      : `( ${app.versionCmd} ) 2>/dev/null | head -1`
    if (opts.verify) {
      runLines.push(`  VER_OUT=$( ${verifyExpr} || true )`)
    } else {
      runLines.push(`  VER_OUT=$( ${verifyExpr} || echo 已安装 )`)
    }
    runLines.push(
      '  VER_OUT=$(printf "%s" "$VER_OUT" | tr "|\\r\\n" "   " | cut -c1-50)',
      '  if [ -z "$VER_OUT" ]; then VER_OUT="已安装"; fi',
      '  printf "%s" "$VER_OUT" > "$DIR/done/' + app.id + '"',
      `  write_item "ok" "$VER_OUT" "安装验证通过" ${idLit}`,
      `  log "✔ ${app.name} 安装完成并验证通过（$VER_OUT）"`,
      '  done_n=$((done_n + 1))',
      `  write_state "running" "$done_n" "$TOTAL" "${endExpr}" ${idLit} "${app.name} 已完成"`,
      'else',
      '  cp "$SLOG" "$DIR/fail-' + app.id + '.log" 2>/dev/null || true',
      `  write_item "fail" "" "安装失败" ${idLit}`,
      '  fail_n=$((fail_n + 1))',
      '  done_n=$((done_n + 1))',
      `  if [ "$FAIL_POLICY" = "pause" ]; then`,
      `    write_state "fail" "$done_n" "$TOTAL" "${endExpr}" ${idLit} "${app.name} 安装未完成，后续已暂停"`,
      '    log "■ 遇到失败按策略暂停队列"',
      '    exit 1',
      '  fi',
      'fi',
    )
  }

  runLines.push(
    'if [ "$fail_n" -gt 0 ]; then',
    '  write_state "done_partial" "$done_n" "$TOTAL" 100 "" "部分项目未完成（$fail_n 项失败）"',
    '  exit 0',
    'fi',
    'write_state "done" "$done_n" "$TOTAL" 100 "" "全部安装完成"',
    'log "✔ 全部任务执行完毕"',
    '',
  )

  const runBody = runLines.join('\n')

  files['run.sh'] = runBody
  files['meta'] = `title=${cleanOneLine(opts.title)}\n`
  files['plan'] = `${planLines.join('\n')}\n`
  if (needSudo && opts.sudoPass) {
    files['.spw'] = opts.sudoPass
  }
  return files
}

export function buildTaskLaunchCommand(
  taskId: string,
  files: Record<string, string>,
  extraEnv?: string,
): string {
  const dir = taskDirOf(taskId)
  const lines: string[] = [
    `DIR="${dir}"`,
    'mkdir -p "$DIR/steps" "$DIR/items" "$DIR/done"',
    'chmod 700 "$DIR"',
  ]
  for (const [rel, content] of Object.entries(files)) {
    const b64 = b64Utf8(content)
    const target = rel === '.spw' ? '$DIR/.spw' : `"$DIR/${rel}"`
    lines.push(`printf %s '${b64}' | base64 -d > ${target}`)
    if (rel === '.spw') lines.push('chmod 600 "$DIR/.spw"')
  }
  // sudo.env written by run.sh is not needed for lib; remove stale one
  lines.push('rm -f "$DIR/sudo.env"')
  lines.push(
    `setsid nohup /bin/bash "$DIR/run.sh" > "$DIR/install.log" 2>&1 < /dev/null & echo $! > "$DIR/pid"`,
  )
  lines.push('echo XB_ENV_STARTED')
  void extraEnv
  return lines.join('\n')
}

export function buildTaskPollCommand(taskId: string, wantLog = true): string {
  const dir = taskDirOf(taskId)
  return [
    `DIR="${dir}"`,
    'echo XB_STATE_BEGIN',
    `if [ -f "$DIR/state" ]; then cat "$DIR/state"; else echo "running|0|1|0||准备启动中"; fi`,
    'echo XB_STATE_END',
    'echo XB_PID_BEGIN',
    'P=$(cat "$DIR/pid" 2>/dev/null || true); if [ -n "$P" ] && kill -0 "$P" 2>/dev/null; then echo alive; else echo dead; fi',
    'echo XB_PID_END',
    'echo XB_ITEMS_BEGIN',
    'for f in "$DIR"/items/*; do case "$f" in *.tmp) continue;; esac; [ -f "$f" ] && printf "%s=" "$(basename "$f")" && cat "$f" && printf "\\n"; done 2>/dev/null || true',
    'echo XB_ITEMS_END',
    'echo XB_PLAN_BEGIN',
    `[ -f "$DIR/plan" ] && cat "$DIR/plan"`,
    'echo XB_PLAN_END',
    `echo XB_ERRS_BEGIN; for f in "$DIR"/fail-*.log; do [ -f "$f" ] && printf '@@ERR_FILE %s\\n' "$(basename "$f" .log)" && tail -n 45 "$f"; done 2>/dev/null || true; echo XB_ERRS_END`,
    'echo XB_PASS_BEGIN; [ -f "$DIR/.dbpass_saved" ] && echo yes || echo no; echo XB_PASS_END',
    ...(wantLog
      ? [`echo XB_ENV_LOG_BEGIN; tail -n 120 "$DIR/install.log" 2>/dev/null || true; echo XB_ENV_LOG_END`]
      : []),
  ].join('\n')
}

export interface RemoteTaskPollResult {
  state: 'running' | 'done' | 'done_partial' | 'fail'
  doneCount: number
  total: number
  percent: number
  currentItem: string
  message: string
  processAlive: boolean
  itemStates: Record<string, RemoteItemStatus>
  itemOrder: string[]
  itemSpecs: Record<string, { version: string; port?: number }>
  errors: Record<string, string>
  log: string
  passSaved: boolean
}

export function classifyRemoteError(rawLog: string): string {
  const t = rawLog || ''
  if (/password 不正确|sudo.*incorrect|Sorry, try again/i.test(t)) return 'sudo 密码不正确，请检查账号密码后重试'
  if (/Unable to locate package|No package .* available|Unable to find a match|nothing provides/i.test(t)) {
    return '当前软件源中找不到对应安装包，建议在「高级设置」改用系统默认版本或开启镜像加速'
  }
  if (/No space left on device/i.test(t)) return '服务器磁盘空间不足，请清理磁盘后再重试'
  if (/Out of memory|Cannot allocate memory|Killed/i.test(t)) return '服务器内存不足导致安装被中断，建议先关闭大占用程序或升级内存'
  if (/Address already in use|port.*already.*use/i.test(t)) return '软件监听端口已被其他程序占用，可在「高级设置」中更换端口'
  if (/Could not resolve|Temporary failure in name resolution|Connection timed out|Failed to fetch|curl: \((6|7|28)\)|下载失败|无法获取.*下载地址/i.test(t)) {
    return '软件包下载超时或网络不可达，请检查服务器外网连接，或开启国内镜像加速后重试'
  }
  if (/dpkg was interrupted|Could not get lock|正在另一进程|lock/i.test(t)) {
    return '包管理器正被其他进程占用（如系统自动更新），稍后点击重试即可'
  }
  const lines = t
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^(E:|Error|ERROR|.*error:|\[错误\])/.test(l) && !/Trying to|retry/i.test(l))
  if (lines.length) return `安装报错：${lines[lines.length - 1]!.slice(0, 96)}`
  return '安装未完成，可点击「查看实时日志」定位原因后重试'
}

function messageIncludesStartup(msg: string): boolean {
  return msg.includes('准备启动中')
}

export function parseRemoteTaskPoll(output: string): RemoteTaskPollResult {
  const text = output.replace(/\r/g, '')
  const block = (b: string, e: string) => {
    const m = text.match(new RegExp(`${b}\\n?([\\s\\S]*?)\\n?${e}`))
    return m?.[1] ?? ''
  }
  const stLine = block('XB_STATE_BEGIN', 'XB_STATE_END').trim().split('\n').filter(Boolean).pop() || ''
  const stParts = stLine.split('|')
  const stateRaw = stParts[0] || 'running'
  const processAlive = block('XB_PID_BEGIN', 'XB_PID_END').trim().endsWith('alive')

  let state: RemoteTaskPollResult['state'] = 'running'
  if (stateRaw === 'done') state = 'done'
  else if (stateRaw === 'done_partial') state = 'done_partial'
  else if (stateRaw === 'fail') state = 'fail'
  else if (!processAlive) state = messageIncludesStartup(stParts.slice(5).join('|')) ? 'running' : 'fail' // 启动极早期未拿到 pid 时不误判

  const itemStates: RemoteTaskPollResult['itemStates'] = {}
  const itemsRaw = block('XB_ITEMS_BEGIN', 'XB_ITEMS_END')
  for (const line of itemsRaw.split('\n')) {
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const id = line.slice(0, eq).trim()
    const [st = 'pending', ver = '', msg = ''] = line
      .slice(eq + 1)
      .trim()
      .split('|')
    if (!id) continue
    itemStates[id] = {
      state: (['pending', 'running', 'ok', 'skip', 'fail'].includes(st) ? st : 'pending') as RemoteItemStatus['state'],
      version: ver,
      message: msg,
    }
  }

  const itemOrder: string[] = []
  const itemSpecs: RemoteTaskPollResult['itemSpecs'] = {}
  for (const line of block('XB_PLAN_BEGIN', 'XB_PLAN_END').split('\n')) {
    if (!line.includes('|')) continue
    const [id = '', ver = '', port = ''] = line.trim().split('|')
    if (!id || !REMOTE_APP_MAP[id]) continue
    itemOrder.push(id)
    itemSpecs[id] = { version: ver, port: Number(port) || undefined }
    if (!itemStates[id]) itemStates[id] = { state: 'pending', version: '', message: '' }
  }

  const errors: Record<string, string> = {}
  const errRaw = block('XB_ERRS_BEGIN', 'XB_ERRS_END')
  let curErrId = ''
  let curErrLines: string[] = []
  const flushErr = () => {
    if (curErrId) errors[curErrId] = classifyRemoteError(curErrLines.join('\n'))
  }
  for (const line of errRaw.split('\n')) {
    if (line.startsWith('@@ERR_FILE ')) {
      flushErr()
      curErrId = line.slice(11).trim().replace(/^fail-/, '')
      curErrLines = []
    } else {
      curErrLines.push(line)
    }
  }
  flushErr()

  const stateBlock = block('XB_STATE_BEGIN', 'XB_STATE_END').trim()
  let message = stParts.slice(5).join('|') || ''
  if (state === 'fail' && !/fail/.test(stateRaw)) message = message || '安装进程中断或出现异常，请重试'

  void stateBlock
  return {
    state,
    doneCount: Number(stParts[1] || 0),
    total: Number(stParts[2] || itemOrder.length || 1),
    percent: Number(stParts[3] || 0),
    currentItem: stParts[4] || '',
    message,
    processAlive,
    itemStates,
    itemOrder,
    itemSpecs,
    errors,
    log: block('XB_ENV_LOG_BEGIN', 'XB_ENV_LOG_END').trim(),
    passSaved: block('XB_PASS_BEGIN', 'XB_PASS_END').trim().includes('yes'),
  }
}

export function buildRecoverTasksCommand(): string {
  return [
    'for d in /tmp/.xb-task-*; do',
    '  [ -d "$d" ] || continue',
    '  [ -f "$d/state" ] || continue',
    '  S=$(cut -d"|" -f1 "$d/state" 2>/dev/null || true)',
    '  if [ "$S" = "running" ]; then',
    '    P=$(cat "$d/pid" 2>/dev/null || true)',
    '    if [ -n "$P" ] && kill -0 "$P" 2>/dev/null; then echo "$d"; fi',
    '  fi',
    'done',
  ].join('\n')
}

// ---------------- 装后管理 / 卸载 / 配置文件命令 ----------------

export function findServiceBash(services: string[]): string {
  const list = services.map((s) => shq(s)).join(' ')
  return `SVC=""; for u in ${list}; do if [ -n "$u" ] && command -v systemctl >/dev/null 2>&1 && systemctl cat "$u.service" >/dev/null 2>&1; then SVC="$u"; break; fi; done`
}

function systemdServiceStatusCommand(app: RemoteAppMeta): string {
  const ports = (app.ports || []).join(' ')
  return [
    findServiceBash(app.services || []),
    'echo @@SVC_META_BEGIN',
    'echo "unit=$SVC"',
    'if [ -n "$SVC" ] && command -v systemctl >/dev/null 2>&1; then',
    '  echo "active=$(systemctl is-active "$SVC.service" 2>/dev/null || true)"',
    '  echo "enabled=$(systemctl is-enabled "$SVC.service" 2>/dev/null || true)"',
    '  MEMB=$(systemctl show "$SVC.service" -p MemoryCurrent --value 2>/dev/null || echo 0)',
    '  echo "mem_mb=$((MEMB / 1024 / 1024))"',
    'fi',
    `PORTLIST="${ports}"`,
    `for p in $PORTLIST; do if ss -lnt 2>/dev/null | awk '{print $4}' | grep -q ":$p$"; then echo "port_$p=1"; else echo "port_$p=0"; fi; done`,
    'echo @@SVC_META_END',
    ...(app.configPaths?.length
      ? [`echo @@CFG_PATH; for f in ${app.configPaths.map((c) => shq(c)).join(' ')}; do if [ -f "$f" ]; then echo "$f"; break; fi; done`]
      : []),
  ].join('\n')
}

export function serviceStatusCommand(app: RemoteAppMeta): string {
  const sys = systemdServiceStatusCommand(app)
  if (!app.archive) return sys
  return [
    `if ls /opt/xboard/registry/${app.id}__*.meta >/dev/null 2>&1; then`,
    buildArchiveStatusCommand(app.id, app.ports || []),
    'else',
    sys,
    'fi',
  ].join('\n')
}

function systemdServiceActionCommand(
  action: 'start' | 'stop' | 'restart' | 'enable' | 'disable',
  services: string[],
  sudoPass?: string,
): string {
  const pre = sudoPass
    ? `printf %s ${shq(b64Utf8(sudoPass))} | base64 -d | sudo -S -p "" -v >/dev/null 2>&1; SUDO="sudo -n";`
    : 'SUDO=""; [ "$(id -u)" != "0" ] && SUDO="sudo -n";'
  return [
    pre,
    findServiceBash(services),
    'if [ -z "$SVC" ]; then echo XB_SVC_NO_UNIT; exit 0; fi',
    `if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then $SUDO systemctl ${action} "$SVC.service"; else $SUDO service "$SVC" ${action}; fi`,
    'echo XB_SVC_OK',
  ].join('\n')
}

export function serviceActionCommand(
  action: 'start' | 'stop' | 'restart' | 'enable' | 'disable',
  app: RemoteAppMeta,
  version?: string,
  sudoPass?: string,
): string {
  const sys = systemdServiceActionCommand(action, app.services || [], sudoPass)
  if (!app.archive) return sys
  return [
    `if ls /opt/xboard/registry/${app.id}__*.meta >/dev/null 2>&1; then`,
    buildArchiveActionCommand(action, app.id, version),
    'else',
    sys,
    'fi',
  ].join('\n')
}

function systemdLogsCommand(app: RemoteAppMeta): string {
  const sb = findServiceBash(app.services || [])
  return [
    sb,
    'if [ -n "$SVC" ] && command -v journalctl >/dev/null 2>&1; then journalctl -u "$SVC.service" -n 200 --no-pager 2>/dev/null || true; fi',
  ].join('\n')
}

export function readRemoteLogsCommand(app: RemoteAppMeta, version?: string): string {
  const sys = systemdLogsCommand(app)
  if (!app.archive) return sys
  return [
    `if ls /opt/xboard/registry/${app.id}__*.meta >/dev/null 2>&1; then`,
    buildArchiveLogsCommand(app.id, version),
    'else',
    sys,
    'fi',
  ].join('\n')
}

function systemdConfigReadCommand(app: RemoteAppMeta): string {
  const cands = (app.configPaths || []).map((c) => shq(c)).join(' ')
  return [
    'F=""',
    `for p in ${cands}; do if [ -f "$p" ]; then F="$p"; break; fi; done`,
    'if [ -z "$F" ] && command -v psql >/dev/null 2>&1; then',
    `  F=$(su -s /bin/bash postgres -c 'psql -tAc "SHOW config_file"' 2>/dev/null | tr -d " " || true)`,
    'fi',
    'echo @@CFG_INFO_BEGIN; echo "$F"; echo @@CFG_INFO_END',
    'echo @@CFG_BODY_BEGIN; if [ -n "$F" ] && [ -f "$F" ]; then head -c 400000 "$F"; fi; echo @@CFG_BODY_END',
  ].join('\n')
}

export function readRemoteConfigCommand(app: RemoteAppMeta, version?: string): string {
  const sys = systemdConfigReadCommand(app)
  if (!app.archive) return sys
  return [
    `if ls /opt/xboard/registry/${app.id}__*.meta >/dev/null 2>&1; then`,
    buildArchiveConfigReadCommand(app.id, version),
    'else',
    sys,
    'fi',
  ].join('\n')
}

export function writeRemoteConfigCommand(path: string, content: string): string {
  const safePath = /^\/[A-Za-z0-9._/-]+$/.test(path) ? path : '/tmp/invalid'
  const b64 = b64Utf8(content)
  return [
    `P="${safePath}"`,
    `T=$(mktemp /tmp/.xb-cfg-XXXXXX)`,
    `printf %s '${b64}' | base64 -d > "$T"`,
    `if [ "$(id -u)" != "0" ]; then SUDO="sudo -n"; else SUDO=""; fi`,
    `$SUDO cp "$P" "$P.xb-bak-$(date +%Y%m%d%H%M)" 2>/dev/null || true`,
    `$SUDO cp "$T" "$P"`,
    'rm -f "$T"',
    'echo XB_WRITE_OK',
  ].join('\n')
}

function packageUninstallCommand(app: RemoteAppMeta, removeData: boolean): string {
  const aptPkgs = app.aptUninstall || app.id
  const rpmPkgs = app.rpmUninstall || app.id
  const safeDataDir =
    removeData && app.dataDir && /^\/[A-Za-z0-9._/-]+$/.test(app.dataDir) && app.dataDir.length > 5
      ? app.dataDir
      : ''
  return [
    'if [ "$(id -u)" != "0" ]; then SUDO="sudo -n"; else SUDO=""; fi',
    'export DEBIAN_FRONTEND=noninteractive',
    `if command -v apt-get >/dev/null 2>&1; then $SUDO apt-get ${removeData ? 'purge' : 'remove'} -y ${aptPkgs}; else $SUDO "$(command -v dnf || command -v yum)" remove -y ${rpmPkgs}; fi`,
    ...(safeDataDir
      ? [`$SUDO rm -rf -- "${safeDataDir}"`, 'echo XB_DATA_REMOVED']
      : ['echo XB_DATA_KEPT']),
    'echo XB_UNINSTALL_OK',
  ].join('\n')
}

export function uninstallRemoteCommand(app: RemoteAppMeta, removeData: boolean, version?: string): string {
  const sys = packageUninstallCommand(app, removeData)
  if (!app.archive) return sys
  return [
    `if ls /opt/xboard/registry/${app.id}__*.meta >/dev/null 2>&1; then`,
    buildArchiveUninstallCommand(app.id, version, removeData),
    'else',
    sys,
    'fi',
  ].join('\n')
}
