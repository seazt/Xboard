// 读取项目根目录的 .env / .env.local，供 Tauri 构建与开发脚本使用。
// Cargo 的 option_env!("XB_API_BASE") 只在编译期读取进程环境变量，
// 所以必须由脚本把 .env 里的值注入 process.env（已存在的系统环境变量优先）。
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export function loadProjectEnv(env = process.env) {
  for (const name of ['.env.local', '.env']) {
    const file = resolve(ROOT, name)
    if (!existsSync(file)) continue
    let text = ''
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      const eq = line.indexOf('=')
      if (eq <= 0) continue
      const key = line.slice(0, eq).trim()
      if (!key || env[key] !== undefined) continue
      let value = line.slice(eq + 1).trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }
      env[key] = value
    }
  }
  return env
}