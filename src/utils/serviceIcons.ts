/** 防火墙保留的少量固定图标，文件位于 public/service-icons/<id>.svg */
const FIXED_ICON_BY_SERVICE: Record<string, string> = {
  ssh: 'terminal',
  sshd: 'terminal',
  caddy: 'caddy',
  nginx: 'nginx',
  apache: 'apache',
  httpd: 'apache',
  mysql: 'mysql',
  mysqld: 'mysql',
  mariadb: 'mariadb',
  redis: 'redis',
  'redis-server': 'redis',
  postgresql: 'postgresql',
  postgres: 'postgresql',
  mongodb: 'mongodb',
  mongod: 'mongodb',
  influxdb: 'influxdb',
  influxd: 'influxdb',
  emqx: 'emqx',
  mqtt: 'mqtt',
  mosquitto: 'mqtt',
  docker: 'docker',
  dockerd: 'docker',
  'docker-proxy': 'docker',
  java: 'java',
  nodejs: 'nodejs',
  node: 'nodejs',
}

const FALLBACK_ICON = 'linux'

/** 服务标识 / 常见进程名 → 固定默认图标；未识别的统一用通用 Linux 图标兜底 */
export function resolveDefaultServiceIcon(service: string, process: string): string {
  const s = (service || '').toLowerCase()
  if (s && FIXED_ICON_BY_SERVICE[s]) return FIXED_ICON_BY_SERVICE[s]
  if (s.startsWith('docker:')) return 'docker'
  const procKey = (process || '').toLowerCase().trim().split(/\s+/)[0] || ''
  if (procKey && FIXED_ICON_BY_SERVICE[procKey]) return FIXED_ICON_BY_SERVICE[procKey]
  return FALLBACK_ICON
}
