// 软件安装模块共享的品牌图标元数据（本机软件与远程软件货架共用同一套配色与 SVG）
import apacheSvg from '@/assets/soft-icons/apache.svg?raw'
import nginxSvg from '@/assets/soft-icons/nginx.svg?raw'
import caddySvg from '@/assets/soft-icons/caddy.svg?raw'
import frankenphpSvg from '@/assets/soft-icons/frankenphp.svg?raw'
import httpSvg from '@/assets/soft-icons/http.svg?raw'
import tomcatSvg from '@/assets/soft-icons/tomcat.svg?raw'
import mysqlSvg from '@/assets/soft-icons/mysql.svg?raw'
import mariadbSvg from '@/assets/soft-icons/mariadb.svg?raw'
import redisSvg from '@/assets/soft-icons/redis.svg?raw'
import postgresqlSvg from '@/assets/soft-icons/postgresql.svg?raw'
import mongodbSvg from '@/assets/soft-icons/mongodb.svg?raw'
import neo4jSvg from '@/assets/soft-icons/neo4j.svg?raw'
import qdrantSvg from '@/assets/soft-icons/qdrant.svg?raw'
import memcachedSvg from '@/assets/soft-icons/memcached.svg?raw'
import rabbitmqSvg from '@/assets/soft-icons/rabbitmq.svg?raw'
import nodeSvg from '@/assets/soft-icons/node.svg?raw'
import javaSvg from '@/assets/soft-icons/java.svg?raw'
import golangSvg from '@/assets/soft-icons/golang.svg?raw'
import pythonSvg from '@/assets/soft-icons/python.svg?raw'
import phpSvg from '@/assets/soft-icons/php.svg?raw'
import bunSvg from '@/assets/soft-icons/bun.svg?raw'
import denoSvg from '@/assets/soft-icons/deno.svg?raw'
import dotnetSvg from '@/assets/soft-icons/dotnet.svg?raw'
import gradleSvg from '@/assets/soft-icons/gradle.svg?raw'
import erlangSvg from '@/assets/soft-icons/erlang.svg?raw'
import flutterSvg from '@/assets/soft-icons/flutter.svg?raw'
import perlSvg from '@/assets/soft-icons/perl.svg?raw'
import rubySvg from '@/assets/soft-icons/ruby.svg?raw'
import rustSvg from '@/assets/soft-icons/rust.svg?raw'
import gitSvg from '@/assets/soft-icons/git.svg?raw'
import zigSvg from '@/assets/soft-icons/zig.svg?raw'
import minioSvg from '@/assets/soft-icons/minio.svg?raw'
import rustfsSvg from '@/assets/soft-icons/rustfs.svg?raw'
import antigravitySvg from '@/assets/soft-icons/antigravity.svg?raw'
import claudeCodeSvg from '@/assets/soft-icons/claude-code.svg?raw'
import codexSvg from '@/assets/soft-icons/codex.svg?raw'
import copilotSvg from '@/assets/soft-icons/copilot.svg?raw'
import kimiSvg from '@/assets/soft-icons/kimi.svg?raw'
import opencodeSvg from '@/assets/soft-icons/opencode.svg?raw'

export const SOFT_ICON_META: Record<string, { svg: string; bg: string; fg: string }> = {
  apache: { svg: apacheSvg, bg: 'rgba(210, 33, 40, 0.12)', fg: '#d22128' },
  nginx: { svg: nginxSvg, bg: 'rgba(0, 150, 57, 0.12)', fg: '#009639' },
  caddy: { svg: caddySvg, bg: 'rgba(34, 158, 217, 0.12)', fg: '#1f88c9' },
  frankenphp: { svg: frankenphpSvg, bg: 'rgba(79, 70, 229, 0.12)', fg: '#4f46e5' },
  'http-serve': { svg: httpSvg, bg: 'rgba(14, 165, 233, 0.12)', fg: '#0284c7' },
  tomcat: { svg: tomcatSvg, bg: 'rgba(217, 119, 6, 0.12)', fg: '#d97706' },
  mysql: { svg: mysqlSvg, bg: 'rgba(0, 117, 143, 0.12)', fg: '#00758f' },
  mariadb: { svg: mariadbSvg, bg: 'rgba(79, 70, 229, 0.12)', fg: '#4f46e5' },
  postgresql: { svg: postgresqlSvg, bg: 'rgba(51, 103, 145, 0.14)', fg: '#336791' },
  mongodb: { svg: mongodbSvg, bg: 'rgba(16, 170, 80, 0.12)', fg: '#10aa50' },
  neo4j: { svg: neo4jSvg, bg: 'rgba(1, 139, 255, 0.12)', fg: '#018bff' },
  qdrant: { svg: qdrantSvg, bg: 'rgba(220, 36, 76, 0.12)', fg: '#dc244c' },
  redis: { svg: redisSvg, bg: 'rgba(220, 56, 45, 0.12)', fg: '#dc382d' },
  memcached: { svg: memcachedSvg, bg: 'rgba(14, 116, 144, 0.13)', fg: '#0e7490' },
  rabbitmq: { svg: rabbitmqSvg, bg: 'rgba(255, 102, 0, 0.12)', fg: '#ff6600' },
  node: { svg: nodeSvg, bg: 'rgba(51, 153, 51, 0.12)', fg: '#339933' },
  java: { svg: javaSvg, bg: 'rgba(234, 88, 12, 0.12)', fg: '#ea580c' },
  golang: { svg: golangSvg, bg: 'rgba(0, 173, 216, 0.12)', fg: '#00add8' },
  python: { svg: pythonSvg, bg: 'rgba(55, 118, 171, 0.13)', fg: '#3776ab' },
  php: { svg: phpSvg, bg: 'rgba(119, 123, 180, 0.14)', fg: '#777bb4' },
  bun: { svg: bunSvg, bg: 'rgba(236, 72, 153, 0.12)', fg: '#ec4899' },
  deno: { svg: denoSvg, bg: 'rgba(100, 116, 139, 0.14)', fg: '#64748b' },
  dotnet: { svg: dotnetSvg, bg: 'rgba(81, 43, 212, 0.13)', fg: '#512bd4' },
  gradle: { svg: gradleSvg, bg: 'rgba(2, 48, 58, 0.12)', fg: '#0284c7' },
  erlang: { svg: erlangSvg, bg: 'rgba(169, 5, 51, 0.12)', fg: '#a90533' },
  flutter: { svg: flutterSvg, bg: 'rgba(2, 125, 253, 0.12)', fg: '#027dfd' },
  perl: { svg: perlSvg, bg: 'rgba(57, 69, 126, 0.13)', fg: '#39457e' },
  ruby: { svg: rubySvg, bg: 'rgba(204, 52, 45, 0.12)', fg: '#cc342d' },
  rust: { svg: rustSvg, bg: 'rgba(222, 165, 132, 0.18)', fg: '#c2410c' },
  git: { svg: gitSvg, bg: 'rgba(240, 80, 50, 0.12)', fg: '#f05032' },
  zig: { svg: zigSvg, bg: 'rgba(247, 164, 29, 0.14)', fg: '#d97706' },
  minio: { svg: minioSvg, bg: 'rgba(199, 44, 72, 0.12)', fg: '#c72c48' },
  rustfs: { svg: rustfsSvg, bg: 'rgba(234, 88, 12, 0.12)', fg: '#ea580c' },
  antigravity: { svg: antigravitySvg, bg: 'rgba(37, 99, 235, 0.12)', fg: '#2563eb' },
  'claude-code': { svg: claudeCodeSvg, bg: 'rgba(217, 119, 6, 0.13)', fg: '#d97706' },
  codex: { svg: codexSvg, bg: 'rgba(16, 163, 127, 0.13)', fg: '#10a37f' },
  'copilot-cli': { svg: copilotSvg, bg: 'rgba(99, 102, 241, 0.13)', fg: '#6366f1' },
  kimi: { svg: kimiSvg, bg: 'rgba(14, 165, 233, 0.13)', fg: '#0284c7' },
  opencode: { svg: opencodeSvg, bg: 'rgba(100, 116, 139, 0.14)', fg: '#475569' },
  docker: { svg: '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M21.5 11.4c-.7-.4-2-.5-3.1-.3-.1-1.2-.8-2.3-1.8-3l-.5-.3-.3.5c-.7 1.3-.8 2.8-.3 4.2-.6.2-1.4.2-1.4.2H3.2c-.4 2.2.4 4.6 2.1 6 1.4 1.2 3.4 1.8 5.7 1.8 5 0 8.6-2.4 9.9-6.5.9 0 2.2-.2 2.7-1.5.1-.2.1-.7.2-1.1zM6.5 13h1.6v1.6H6.5V13zm2.8 0h1.6v1.6H9.3V13zm2.8 0h1.6v1.6h-1.6V13zm2.8 0h1.6v1.6h-1.6V13zm-5.6-2.8h1.6v1.6H9.3v-1.6zm2.8 0h1.6v1.6h-1.6v-1.6zm2.8 0h1.6v1.6h-1.6v-1.6zm-2.8-2.8h1.6v1.6h-1.6V7.4z"/></svg>', bg: 'rgba(29, 99, 237, 0.12)', fg: '#1d63ed' },
}

