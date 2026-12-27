import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import './styles.css'
import './styles/admin.css'

const app = createApp(App)
let antdPromise: Promise<void> | null = null

/** 首页（/）不使用 ant-design-vue 组件，跳过整套组件库加载；其它公开子页与后台按需加载一次 */
function ensureAntd(path: string) {
  if (path === '/') return Promise.resolve()
  if (!antdPromise) {
    antdPromise = import('ant-design-vue').then(({ default: Antd }) => {
      app.use(Antd)
    })
  }
  return antdPromise
}

router.beforeEach(async (to) => {
  await ensureAntd(to.path)
})

app.use(router)

void ensureAntd(router.currentRoute.value.path).then(async () => {
  await router.isReady()
  app.mount('#app')
})
