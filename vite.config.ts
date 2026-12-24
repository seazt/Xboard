import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'
import { loadProjectEnv } from './scripts/load-env.mjs'

// 与 Tauri 脚本共用同一份 .env（XB_API_BASE）；未配置时回退本地 xboard-web
const API_TARGET = (loadProjectEnv().XB_API_BASE || 'http://127.0.0.1:5174').replace(/\/$/, '')

export default defineConfig({
  plugins: [vue()],
  // Tauri 生产包用自定义协议加载，必须用相对路径，否则 CSS/分包会丢
  base: './',
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
    dedupe: [
      'react',
      'react-dom',
      '@codemirror/state',
      '@codemirror/view',
      '@codemirror/language',
      '@codemirror/commands',
      '@codemirror/autocomplete',
    ],
  },
  server: {
    port: 1420,
    strictPort: true,
    proxy: {
      '/api/ads': {
        target: API_TARGET,
        changeOrigin: true,
        secure: true,
      },
      '/api/visits': {
        target: API_TARGET,
        changeOrigin: true,
        secure: true,
      },
    },
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  clearScreen: false,
  // 只向前端提供公开配置，避免包含 Tauri 签名环境变量。
  envPrefix: ['VITE_', 'TAURI_ENV_'],
})
