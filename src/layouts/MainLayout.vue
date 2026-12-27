<script setup lang="ts">
import { computed, defineAsyncComponent, h, nextTick, onMounted, onUnmounted, ref, watch, type Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  ConstructOutline,
  CubeOutline,
  DesktopOutline,
  FlashOutline,
  FlaskOutline,
  HomeOutline,
  PulseOutline,
  RadioOutline,
  ServerOutline,
  SettingsOutline,
  SwapHorizontalOutline,
} from '@vicons/ionicons5'
import {
  NIcon,
  NLayout,
  NLayoutSider,
  NMenu,
  NTooltip,
  useMessage,
  type MenuOption,
} from 'naive-ui'
import { useSettingsStore } from '@/stores/settings'
import { useAiDrawerStore } from '@/stores/aiDrawer'
import AccountDock from '@/components/AccountDock.vue'
import ConnQuickSwitch from '@/components/ConnQuickSwitch.vue'
import AiSparklesIcon from '@/components/icons/AiSparklesIcon.vue'
import { lucideIcon } from '@/components/icons/lucideIcons'
import { prefetchNav } from '@/router'
import {
  hasCompletedOnboarding,
  registerOnboardingHost,
  startOnboardingTour,
} from '@/utils/onboardingTour'

const SqlAiChat = defineAsyncComponent(() => import('@/components/SqlAiChat.vue'))

const router = useRouter()
const route = useRoute()
const message = useMessage()
const settingsStore = useSettingsStore()
const aiDrawer = useAiDrawerStore()

const collapsed = ref(localStorage.getItem('xb-sider-collapsed') !== '0')
const railTip = ref('')
const railTipStyle = ref({ top: '0px', left: '0px' })
const maximized = ref(false)
let unlistenResize: (() => void) | undefined
const isTopMenu = computed(() => settingsStore.settings.menu_layout === 'top')

const keepAliveViews = 'HomeView,DatabaseView,RedisView,FtpView,MqttView,CommView,ApiView,SoftwareView,TunnelView,NotesView,ToolboxView,SettingsView'

interface NavItemConfig {
  label: string
  key: string
  icon: Component
  children?: { label: string; key: string; icon: Component }[]
}

const navItems: NavItemConfig[] = [
  { label: '首页', key: 'home', icon: HomeOutline },
  { label: '运维', key: 'ftp', icon: DesktopOutline },
  { label: '开发', key: 'database', icon: ServerOutline },
  {
    label: '调试',
    key: 'debug-group',
    icon: PulseOutline,
    children: [
      { label: '接口测试', key: 'api', icon: FlaskOutline },
      { label: 'MQTT 调试', key: 'mqtt', icon: RadioOutline },
      { label: '通信调试', key: 'comm', icon: SwapHorizontalOutline },
    ],
  },
  { label: '软件服务', key: 'software', icon: CubeOutline },
  { label: '工具箱', key: 'tools', icon: ConstructOutline },
]

const settingsItem = { label: '设置', key: 'settings', icon: SettingsOutline }

function toMenuOption(item: NavItemConfig | typeof settingsItem): MenuOption {
  const option: MenuOption = {
    label: item.label,
    key: item.key,
    icon: () => h(NIcon, null, { default: () => h(item.icon) }),
  }
  if ('children' in item && item.children?.length) {
    option.children = item.children.map(toMenuOption)
  }
  return option
}

const menuOptions: MenuOption[] = [...navItems, settingsItem].map(toMenuOption)
const siderMenuOptions: MenuOption[] = navItems.map(toMenuOption)

const activeKey = computed(() => {
  const name = (route.name as string) || 'home'
  if (name === 'api-history') return 'api'
  return name
})

const pendingKey = ref<string | null>(null)
const highlightKey = computed(() => pendingKey.value || activeKey.value)

function navigate(key: string) {
  if (typeof key !== 'string' || !key) return
  const navGroup = navItems.find((n) => n.key === key && n.children?.length)
  if (navGroup?.children?.length) {
    const fallback = navGroup.children.find((c) => c.key === lastDebugChildKey.value)?.key || navGroup.children[0].key
    key = fallback
  }
  if (activeKey.value === key) {
    pendingKey.value = null
    return
  }
  pendingKey.value = key
  prefetchNav(key)
  void router.push({ name: key }).catch(() => {
    if (pendingKey.value === key) pendingKey.value = null
  })
}

watch(activeKey, (key) => {
  if (pendingKey.value === key) pendingKey.value = null
})

watch(collapsed, (v) => {
  localStorage.setItem('xb-sider-collapsed', v ? '1' : '0')
})

const STATUS_HINTS: Record<string, string[]> = {
  home: [
    '从左侧进入开发、运维或测试工作区',
    '点一条连接，直接打开数据库或 SSH',
    '首页右侧可以用 AI 查库、写语句',
    '搜索框可按名称或地址过滤连接',
  ],
  database: [
    '支持 SQL 和自然语言查询',
    'F5 或 ⌘Enter 执行，选中一段只跑选中内容',
    'Ctrl+Shift+F 格式化，Ctrl+S 保存表数据或表结构',
    '右键表可设计结构、新建查询、导出数据',
    '结果可导出 JSON、Excel、CSV',
    '点击列表头，可批量修改当前页这一列',
  ],
  redis: [
    '可浏览多个库里的 Key，并按类型查看内容',
    '字符串、Hash、List、Set、ZSet 都可以直接改',
    '支持设置 TTL、重命名和删除 Key',
  ],
  ftp: [
    '连接服务器后可部署网站、管理 Docker、申请 SSL 证书',
    '环境安装里可一键装 Docker、Node.js、Python、Nginx 等',
    '网站部署里可以做本机构建，再上传到这台服务器',
    '网页监控从本机定时检查站点，异常时发飞书或 Webhook',
    '终端和文件可以并排使用，支持上传下载',
    '右侧可打开 AI，协助查看和操作这台服务器',
    '证书支持申请、续期，并部署到站点',
    '文件支持重命名、修改权限和整目录下载',
  ],
  tunnel: [
    '新建一条 SSH 隧道连接，把远端端口转到本机',
    '连接后可在本机通过转发端口访问内网服务',
    '同一条连接可以配置多条转发规则',
  ],
  notes: [
    '笔记会自动保存，登录后同步到云端',
    '可以新建文档、脑图、流程图、表格和白板',
    '左侧列表可以拖动调整宽度',
  ],
  tools: [
    '按版块使用 AI、图片、文件和爬虫工具',
    '图床支持拖拽、粘贴和选择图片，上传后可复制链接',
    'PDF 转 Word 会提取文字，扫描件需要先识别',
    '2FA 验证器在本机计算动态口令，并可用二维码出示',
    '二维码对接草料公开接口，支持文本、网址、文件、图片、音视频、表单与批量生码',
    '网盘资源可以解析夸克、UC、阿里云盘和迅雷分享，并下载到本机',
  ],
  api: [
    '点右上角「开始抓包」，搜索框可筛选请求',
    '支持导入 cURL、导出代码，并保存到集合',
    '当前请求可以加入压测，或生成测试用例',
    '环境变量和 Cookie 可以在多次请求里复用',
    '抓到的请求可以回放到编辑器里再发一次',
  ],
  software: [
    '一键下载并管理本地 Nginx、MySQL、Redis、Caddy、Node.js、Go、Python 等多版本环境',
    '左侧开关可直接启停本地服务，右侧可在线编辑配置文件与查看日志',
    '语言运行时支持多版本并存并一键写入用户 PATH',
  ],
  settings: [
    '可切换主题、强调色和菜单布局',
    '在这里配置 AI 模型和 API Key',
    '登录后可以把连接同步到云端',
    '关闭窗口时可以选择最小化到托盘',
  ],
  comm: [
    '支持串口、TCP 客户端、TCP 服务端与 UDP 四类通道',
    '双击连接进入工作台，桌面端使用真实串口与 Socket 收发',
    '内置 Modbus RTU / TCP 组帧解析与 CRC 校验工具',
    '右键连接可编辑、断开或删除',
  ],
  mqtt: [
    '连接 MQTT Broker 后可订阅主题、发布消息',
    '支持主题过滤、保留消息与 QoS 等级设置',
    '左侧连接列表与串网调试保持一致的交互方式',
  ],
}

const statusHints = computed(() => STATUS_HINTS[activeKey.value] || STATUS_HINTS.home)
const hintIndex = ref(0)
const hintPaused = ref(false)
let hintTimer: number | undefined

const statusHint = computed(() => statusHints.value[hintIndex.value] || statusHints.value[0] || '')

watch(activeKey, () => {
  hintIndex.value = 0
})


function advanceHint() {
  const total = statusHints.value.length
  if (hintPaused.value || total < 2) return
  hintIndex.value = (hintIndex.value + 1) % total
}

function currentWin() {
  try {
    return getCurrentWindow()
  } catch {
    return null
  }
}

async function refreshMaximized() {
  const win = currentWin()
  if (!win) {
    maximized.value = Boolean(document.fullscreenElement)
    return
  }
  try {
    maximized.value = await win.isMaximized()
  } catch {
    maximized.value = false
  }
}

function toggleSider() {
  railTip.value = ''
  hideRailFlyout()
  collapsed.value = !collapsed.value
}

function showRailTip(event: MouseEvent, label: string) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  railTip.value = label
  railTipStyle.value = {
    top: `${Math.round(rect.top + rect.height / 2)}px`,
    left: `${Math.round(rect.right + 8)}px`,
  }
}

function hideRailTip() {
  railTip.value = ''
}

// 折叠图标栏：「调试」分组悬停浮出二级菜单（点击图标跳回该组上次使用的子页）
const lastDebugChildKey = ref<string>('api')
const railFlyoutItem = ref<NavItemConfig | null>(null)
const railFlyoutStyle = ref<Record<string, string>>({})
let railFlyoutTimer: number | undefined

watch(
  activeKey,
  (k) => {
    const grp = navItems.find((n) => n.children?.some((c) => c.key === k))
    if (grp?.children?.some((c) => c.key === k)) lastDebugChildKey.value = k
    hideRailFlyout()
  },
  { immediate: true },
)

function isNavItemActive(item: NavItemConfig): boolean {
  return item.key === highlightKey.value || Boolean(item.children?.some((c) => c.key === highlightKey.value))
}

function showRailFlyout(item: NavItemConfig, event: MouseEvent) {
  if (railFlyoutTimer != null) {
    window.clearTimeout(railFlyoutTimer)
    railFlyoutTimer = undefined
  }
  railTip.value = ''
  const wrap = (event.currentTarget as HTMLElement).getBoundingClientRect()
  railFlyoutItem.value = item
  railFlyoutStyle.value = {
    top: `${Math.max(8, Math.round(wrap.top - 5))}px`,
    left: `${Math.round(wrap.right + 6)}px`,
  }
}

function scheduleHideRailFlyout() {
  if (railFlyoutTimer != null) window.clearTimeout(railFlyoutTimer)
  railFlyoutTimer = window.setTimeout(() => {
    railFlyoutItem.value = null
    railFlyoutTimer = undefined
  }, 140)
}

function cancelHideRailFlyout() {
  if (railFlyoutTimer != null) {
    window.clearTimeout(railFlyoutTimer)
    railFlyoutTimer = undefined
  }
}

function hideRailFlyout() {
  cancelHideRailFlyout()
  railFlyoutItem.value = null
}

function onRailFlyoutPick(key: string) {
  hideRailFlyout()
  navigate(key)
}

async function toggleMaximize() {
  const win = currentWin()
  if (win) {
    try {
      await win.toggleMaximize()
      await refreshMaximized()
      return
    } catch {
      /* fall through */
    }
  }
  if (!document.fullscreenElement) await document.documentElement.requestFullscreen()
  else await document.exitFullscreen()
  maximized.value = Boolean(document.fullscreenElement)
}

let layoutDisposed = false
let unregisterOnboardingHost: (() => void) | undefined
let onboardingTimer: number | undefined

onMounted(() => {
  void refreshMaximized()
  const win = currentWin()
  if (win) {
    void win.onResized(() => {
      void refreshMaximized()
    }).then((off) => {
      if (layoutDisposed) {
        off()
        return
      }
      unlistenResize = off
    })
  }
  document.addEventListener('fullscreenchange', refreshMaximized)
  hintTimer = window.setInterval(advanceHint, 4200)

  unregisterOnboardingHost = registerOnboardingHost({
    ensureHome: async () => {
      if (route.name !== 'home') {
        await router.push({ name: 'home' })
      }
      await nextTick()
      await new Promise((r) => window.setTimeout(r, 120))
    },
    notifyInfo: (msg) => message.info(msg, { duration: 4800 }),
    notifySuccess: (msg) => message.success(msg, { duration: 3600 }),
  })

  if (!hasCompletedOnboarding()) {
    onboardingTimer = window.setTimeout(() => {
      if (layoutDisposed || route.name !== 'home') return
      void startOnboardingTour()
    }, 750)
  }
})

onUnmounted(() => {
  layoutDisposed = true
  unlistenResize?.()
  unlistenResize = undefined
  document.removeEventListener('fullscreenchange', refreshMaximized)
  hideRailFlyout()
  if (hintTimer != null) window.clearInterval(hintTimer)
  if (onboardingTimer != null) window.clearTimeout(onboardingTimer)
  unregisterOnboardingHost?.()
  unregisterOnboardingHost = undefined
})

const PanelLeftIcon = { render: () => lucideIcon('panel-left', undefined, 15) }
const MaximizeIcon = { render: () => lucideIcon('maximize', undefined, 15) }
const MinimizeIcon = { render: () => lucideIcon('minimize', undefined, 15) }

const aiBinding = computed(() => aiDrawer.resolveBinding(activeKey.value))
const aiResizing = ref(false)

function startAiResize(e: MouseEvent) {
  e.preventDefault()
  aiResizing.value = true
  const startX = e.clientX
  const startW = aiDrawer.width
  const onMove = (ev: MouseEvent) => {
    aiDrawer.setWidth(startW + (startX - ev.clientX))
  }
  const onUp = () => {
    aiResizing.value = false
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}
</script>

<template>
  <div class="app-frame">
  <!-- 顶部导航 -->
  <div v-if="isTopMenu" class="app-shell">
    <header class="top-header">
      <div class="top-brand">
        <div class="logo-icon">
          <NIcon size="20"><FlashOutline /></NIcon>
        </div>
        <span class="logo-text">Xboard</span>
      </div>

      <div class="top-menu-wrap" data-tour="main-nav">
        <NMenu
          class="top-menu"
          mode="horizontal"
          trigger="hover"
          :value="highlightKey"
          :options="menuOptions"
          @update:value="navigate"
        />
      </div>
      <div class="top-account">
        <button
          type="button"
          class="top-ai-btn"
          data-tour="ai-toggle"
          :aria-expanded="aiDrawer.open"
          aria-label="AI 助手"
          :class="{ active: aiDrawer.open }"
          title="AI 助手（根据当前页面自动切换上下文）"
          @click="aiDrawer.toggle()"
        >
          <NIcon :size="16"><AiSparklesIcon /></NIcon>
          <span>AI 助手</span>
        </button>
        <div data-tour="account-dock">
          <AccountDock />
        </div>
      </div>
    </header>

    <main class="app-main">
      <div class="workspace-row">
        <div class="workspace-page">
          <RouterView v-slot="{ Component }">
            <div class="page-root">
              <KeepAlive :include="keepAliveViews" :max="12">
                <component :is="Component" :key="String(route.name || 'home')" class="page-view" />
              </KeepAlive>
            </div>
          </RouterView>
        </div>
        <aside
          v-if="aiDrawer.open"
          class="global-ai-drawer"
          :style="{ width: `${aiDrawer.width}px`, flexBasis: `${aiDrawer.width}px` }"
        >
          <div
            class="global-ai-resizer"
            :class="{ active: aiResizing }"
            title="拖动调整宽度"
            @mousedown="startAiResize"
          />
          <SqlAiChat
            :key="activeKey"
            :drawer-page="activeKey"
            :expanded="aiDrawer.expanded"
            :context="aiBinding.context"
            :prepare-context="aiBinding.prepareContext"
            :connected="aiBinding.connected"
            :require-session="aiBinding.requireSession"
            :connection-name="aiBinding.connectionName"
            :connection-id="aiBinding.connectionId"
            :database="aiBinding.database"
            :tables="aiBinding.tables"
            :selected-table="aiBinding.selectedTable"
            :current-sql="aiBinding.currentSql"
            :last-error="aiBinding.lastError"
            :domain="aiBinding.domain"
            :host-address="aiBinding.hostAddress"
            :default-mode="aiBinding.defaultMode"
            :chips="aiBinding.chips"
            :connection-options="aiBinding.connectionOptions"
            :database-options="aiBinding.databaseOptions"
            :placeholder="aiBinding.placeholder"
            :quick-prompts="aiBinding.quickPrompts"
            :execute-readonly="aiBinding.executeReadonly"
            :export-markdown="aiBinding.exportMarkdown"
            :can-apply-publish="aiBinding.canApplyPublish"
            :can-apply-subscribe="aiBinding.canApplySubscribe"
            @apply-sql="(sql) => aiBinding.onApplySql?.(sql)"
            @run-sql="(sql) => aiBinding.onRunSql?.(sql)"
            @apply-publish="(payload) => aiBinding.onApplyPublish?.(payload.text, payload.format)"
            @apply-subscribe="(topics) => aiBinding.onApplySubscribe?.(topics)"
            @pick-connection="(k) => aiBinding.onPickConnection?.(k)"
            @pick-database="(k) => aiBinding.onPickDatabase?.(k)"
            @close="aiDrawer.close()"
            @toggle-expand="aiDrawer.toggleExpand()"
          />
        </aside>
      </div>
    </main>
  </div>

  <!-- 侧边导航 -->
  <NLayout v-else has-sider class="main-layout">
    <NLayoutSider
      collapse-mode="width"
      :collapsed-width="64"
      :width="220"
      :collapsed="collapsed"
      :show-trigger="false"
      class="sider"
    >
      <div class="sider-inner">
        <div class="logo" :class="{ collapsed }">
          <div class="logo-icon">
            <NIcon size="22"><FlashOutline /></NIcon>
          </div>
          <span v-if="!collapsed" class="logo-text">Xboard</span>
        </div>

        <nav v-if="collapsed" class="icon-rail" data-tour="main-nav">
          <template v-for="item in navItems" :key="item.key">
            <button
              v-if="!item.children"
              type="button"
              class="icon-rail-btn"
              :class="{ active: highlightKey === item.key }"
              @mouseenter="showRailTip($event, item.label); prefetchNav(item.key)"
              @pointerdown="prefetchNav(item.key)"
              @mouseleave="hideRailTip"
              @click="navigate(item.key)"
            >
              <NIcon :size="20" :component="item.icon" />
            </button>
            <div
              v-else
              class="icon-rail-group"
              @mouseenter="showRailFlyout(item, $event)"
              @mouseleave="scheduleHideRailFlyout"
            >
              <button
                type="button"
                class="icon-rail-btn"
                :class="{ active: isNavItemActive(item) }"
                :aria-label="item.label"
                :title="item.label"
                @pointerdown="prefetchNav(lastDebugChildKey)"
                @click="navigate(lastDebugChildKey)"
              >
                <NIcon :size="20" :component="item.icon" />
              </button>
            </div>
          </template>
          <button
            type="button"
            class="icon-rail-btn"
            data-tour="ai-toggle"
            :class="{ active: aiDrawer.open }"
            @mouseenter="showRailTip($event, 'AI 助手')"
            @mouseleave="hideRailTip"
            @click="aiDrawer.toggle()"
          >
            <NIcon :size="20"><AiSparklesIcon /></NIcon>
          </button>
        </nav>

        <div v-else class="sider-nav-wrap" data-tour="main-nav">
          <NMenu
            class="sider-menu"
            :value="highlightKey"
            :options="siderMenuOptions"
            @update:value="navigate"
          />
          <button
            type="button"
            class="sider-ai-row"
            data-tour="ai-toggle"
            :class="{ active: aiDrawer.open }"
            @click="aiDrawer.toggle()"
          >
            <NIcon :size="18"><AiSparklesIcon /></NIcon>
            <span>AI</span>
          </button>
        </div>

        <div class="sider-account" :class="{ collapsed }">
          <div data-tour="account-dock">
            <AccountDock :compact="collapsed" />
          </div>
          <button
            v-if="collapsed"
            type="button"
            class="icon-rail-btn settings-btn"
            data-tour="settings-nav"
            :class="{ active: highlightKey === 'settings' }"
            @mouseenter="showRailTip($event, '设置'); prefetchNav('settings')"
            @mouseleave="hideRailTip"
            @click="navigate('settings')"
          >
            <NIcon :size="20" :component="settingsItem.icon" />
          </button>
          <button
            v-else
            type="button"
            class="settings-row"
            data-tour="settings-nav"
            :class="{ active: highlightKey === 'settings' }"
            @mouseenter="prefetchNav('settings')"
            @click="navigate('settings')"
          >
            <NIcon :size="18" :component="settingsItem.icon" />
            <span>设置</span>
          </button>
        </div>
      </div>
    </NLayoutSider>

    <div class="content">
      <div class="workspace-row">
        <div class="workspace-page">
          <RouterView v-slot="{ Component }">
            <div class="page-root">
              <KeepAlive :include="keepAliveViews" :max="12">
                <component :is="Component" :key="String(route.name || 'home')" class="page-view" />
              </KeepAlive>
            </div>
          </RouterView>
        </div>
        <aside
          v-if="aiDrawer.open"
          class="global-ai-drawer"
          :style="{ width: `${aiDrawer.width}px`, flexBasis: `${aiDrawer.width}px` }"
        >
          <div
            class="global-ai-resizer"
            :class="{ active: aiResizing }"
            title="拖动调整宽度"
            @mousedown="startAiResize"
          />
          <SqlAiChat
            :key="activeKey"
            :drawer-page="activeKey"
            :expanded="aiDrawer.expanded"
            :context="aiBinding.context"
            :prepare-context="aiBinding.prepareContext"
            :connected="aiBinding.connected"
            :require-session="aiBinding.requireSession"
            :connection-name="aiBinding.connectionName"
            :connection-id="aiBinding.connectionId"
            :database="aiBinding.database"
            :tables="aiBinding.tables"
            :selected-table="aiBinding.selectedTable"
            :current-sql="aiBinding.currentSql"
            :last-error="aiBinding.lastError"
            :domain="aiBinding.domain"
            :host-address="aiBinding.hostAddress"
            :default-mode="aiBinding.defaultMode"
            :chips="aiBinding.chips"
            :connection-options="aiBinding.connectionOptions"
            :database-options="aiBinding.databaseOptions"
            :placeholder="aiBinding.placeholder"
            :quick-prompts="aiBinding.quickPrompts"
            :execute-readonly="aiBinding.executeReadonly"
            :export-markdown="aiBinding.exportMarkdown"
            :can-apply-publish="aiBinding.canApplyPublish"
            :can-apply-subscribe="aiBinding.canApplySubscribe"
            @apply-sql="(sql) => aiBinding.onApplySql?.(sql)"
            @run-sql="(sql) => aiBinding.onRunSql?.(sql)"
            @apply-publish="(payload) => aiBinding.onApplyPublish?.(payload.text, payload.format)"
            @apply-subscribe="(topics) => aiBinding.onApplySubscribe?.(topics)"
            @pick-connection="(k) => aiBinding.onPickConnection?.(k)"
            @pick-database="(k) => aiBinding.onPickDatabase?.(k)"
            @close="aiDrawer.close()"
            @toggle-expand="aiDrawer.toggleExpand()"
          />
        </aside>
      </div>
    </div>
  </NLayout>

  <footer class="status-bar">
    <NTooltip v-if="!isTopMenu" placement="top">
      <template #trigger>
        <button
          type="button"
          class="status-btn"
          :class="{ on: !collapsed }"
          @click="toggleSider"
        >
          <PanelLeftIcon />
        </button>
      </template>
      {{ collapsed ? '展开侧边栏' : '折叠侧边栏' }}
    </NTooltip>
    <NTooltip placement="top">
      <template #trigger>
        <button type="button" class="status-btn" :class="{ on: maximized }" @click="toggleMaximize">
          <MinimizeIcon v-if="maximized" />
          <MaximizeIcon v-else />
        </button>
      </template>
      {{ maximized ? '还原窗口' : '最大化窗口' }}
    </NTooltip>
    <div
      class="status-hint"
      @mouseenter="hintPaused = true"
      @mouseleave="hintPaused = false"
    >
      <Transition name="hint-slide" mode="out-in">
        <span :key="`${activeKey}-${hintIndex}`" class="status-hint-line">{{ statusHint }}</span>
      </Transition>
    </div>
  </footer>
  <div v-if="railTip" class="rail-tip" :style="railTipStyle">{{ railTip }}</div>
  <Teleport to="body">
    <div
      v-if="railFlyoutItem"
      class="rail-flyout"
      :style="railFlyoutStyle"
      @mouseenter="cancelHideRailFlyout"
      @mouseleave="scheduleHideRailFlyout"
    >
      <div class="rail-flyout-title">{{ railFlyoutItem.label }}</div>
      <button
        v-for="child in railFlyoutItem.children"
        :key="child.key"
        type="button"
        class="rail-flyout-item"
        :class="{ active: activeKey === child.key }"
        @click="onRailFlyoutPick(child.key)"
      >
        <NIcon :size="16" :component="child.icon" />
        <span>{{ child.label }}</span>
      </button>
    </div>
  </Teleport>
  <ConnQuickSwitch />
  </div>
</template>

<style scoped>
.main-layout {
  flex: 1 1 0;
  min-height: 0;
}

.main-layout :deep(.n-layout),
.main-layout :deep(.n-layout-scroll-container) {
  height: 100%;
}

.main-layout :deep(.n-layout-content) {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.content {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  contain: layout style;
}

.content :deep(.n-layout-scroll-container) {
  flex: 1 1 0;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* ── 顶部导航 ── */
.top-header {
  flex-shrink: 0;
  height: var(--xb-topbar-height);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 16px 0 20px;
  background: var(--xb-surface);
  border-bottom: 1px solid var(--xb-border-soft);
  z-index: 10;
}

.top-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
  margin-right: 12px;
}

.top-menu-wrap {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 2px;
  overflow-x: auto;
  scrollbar-width: none;
}
.top-menu-wrap::-webkit-scrollbar { display: none; }

.top-menu {
  flex-shrink: 0;
  width: fit-content !important;
}

.top-menu :deep(.n-menu-item) {
  margin: 0 2px;
  flex-shrink: 0;
}

.top-menu :deep(.n-menu-item-content) {
  padding: 0 11px !important;
  border-radius: var(--xb-radius-sm);
  flex-shrink: 0;
  white-space: nowrap;
}

.top-menu :deep(.n-menu-item-content-header) {
  white-space: nowrap;
  overflow: visible;
}

.top-menu :deep(.n-menu-item-content:not(.n-menu-item-content--selected):not(.n-menu-item-content--child-active) .n-menu-item-content__icon) {
  color: var(--xb-text) !important;
}

.top-menu :deep(.n-menu-item-content::before) {
  border-radius: var(--xb-radius-sm) !important;
}

.top-ai-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  margin-left: 0;
  border: 1px solid var(--xb-border);
  border-radius: var(--xb-radius-sm);
  background: transparent;
  color: var(--xb-text);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s, color 0.15s;
}

.sider-nav-wrap {
  flex: 1 1 0;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.sider-ai-row {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 40px;
  margin: 2px 12px 0;
  padding: 0 14px;
  border: none;
  background: transparent;
  border-radius: var(--xb-radius-sm);
  color: var(--xb-text-muted);
  cursor: pointer;
  font-size: 14px;
  transition: background 0.15s, color 0.15s;
}

.sider-ai-row:hover {
  background: var(--xb-surface-hover, rgba(0, 0, 0, 0.04));
  color: var(--xb-text);
}

.sider-ai-row.active {
  background: var(--xb-primary-soft);
  color: var(--xb-primary);
  font-weight: 600;
}

.top-ai-btn:hover {
  background: var(--xb-surface-hover, rgba(0, 0, 0, 0.04));
  color: var(--xb-text);
}

@media (max-width: 1080px) {
  .top-ai-btn span { display: none; }
  .top-ai-btn { padding: 0 8px; }
}

.top-ai-btn:focus-visible {
  outline: 2px solid var(--xb-primary);
  outline-offset: 2px;
}

.top-ai-btn.active {
  border-color: var(--xb-primary-border);
  background: var(--xb-primary-soft);
  color: var(--xb-primary);
  font-weight: 600;
}

.workspace-row {
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: row;
  overflow: hidden;
}

.workspace-page {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.global-ai-drawer {
  max-width: 100%;
  min-width: 0;
  position: relative;
  flex-shrink: 0;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--xb-border);
  background: var(--xb-surface);
  overflow: hidden;
  z-index: 5;
}

.global-ai-resizer {
  position: absolute;
  left: -3px;
  top: 0;
  bottom: 0;
  width: 6px;
  cursor: col-resize;
  z-index: 10;
}

.global-ai-resizer:hover,
.global-ai-resizer.active {
  background: var(--xb-primary-soft);
}

/* ── 侧边导航 ── */
.sider {
  background: var(--xb-surface);
  box-shadow: 1px 0 0 var(--xb-border-soft);
}

.sider :deep(.n-layout-toggle-bar),
.sider :deep(.n-layout-sider-toggle-bar),
.sider :deep(.n-layout-toggle-button) {
  display: none !important;
}

.sider :deep(.n-layout-sider-border) {
  display: none;
}

.sider :deep(.n-layout-sider-scroll-container) {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.sider-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.icon-rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 2px 0 12px;
  flex: 1 1 0;
}

.icon-rail-group {
  display: flex;
  align-items: center;
  justify-content: center;
}

.icon-rail-btn {
  width: 40px;
  height: 40px;
  border: none;
  padding: 0;
  margin: 0;
  background: transparent;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--xb-text-muted);
  cursor: pointer;
}

.icon-rail-btn:hover {
  background: var(--xb-primary-soft);
  color: var(--xb-text);
}

.icon-rail-btn.active {
  background: var(--xb-primary-soft);
  color: var(--xb-text);
}

.rail-flyout {
  position: fixed;
  z-index: 3000;
  min-width: 160px;
  padding: 5px 6px 6px;
  border-radius: var(--xb-radius-sm);
  border: 1px solid var(--xb-border);
  background: var(--xb-surface);
  box-shadow: var(--xb-shadow-lg);
  display: flex;
  flex-direction: column;
  gap: 2px;
  animation: railFlyoutIn 0.14s ease-out;
}

@keyframes railFlyoutIn {
  from {
    opacity: 0;
    transform: translateX(-3px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}

.rail-flyout-title {
  font-size: 11px;
  line-height: 16px;
  color: var(--xb-text-muted);
  padding: 3px 8px 6px;
  margin-bottom: 3px;
  border-bottom: 1px solid var(--xb-border-soft);
}

.rail-flyout-item {
  display: flex;
  align-items: center;
  gap: 9px;
  height: 34px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--xb-text-secondary);
  font-size: 13px;
  font-family: inherit;
  cursor: pointer;
  text-align: left;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.rail-flyout-item :deep(.n-icon) {
  color: var(--xb-text-muted);
}

.rail-flyout-item:hover {
  background: var(--xb-primary-soft);
  color: var(--xb-text);
}

.rail-flyout-item:hover :deep(.n-icon) {
  color: var(--xb-text);
}

.rail-flyout-item.active {
  background: var(--xb-primary-soft);
  color: var(--xb-primary);
  font-weight: 600;
}

.rail-flyout-item.active :deep(.n-icon) {
  color: var(--xb-primary);
}

.rail-tip {
  position: fixed;
  z-index: 80;
  transform: translateY(-50%);
  padding: 3px 8px;
  border-radius: 6px;
  background: var(--xb-text);
  color: var(--xb-bg);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  letter-spacing: 0.01em;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12);
}

.sider-menu {
  flex: 1 1 0;
  min-height: 0;
  padding: 4px 10px;
}

.sider-menu :deep(.n-menu-item) {
  margin-top: 2px;
  border-radius: var(--xb-radius-sm);
}

.sider-menu :deep(.n-menu-item-content) {
  padding-left: 14px !important;
}

.sider-menu :deep(.n-menu-item-content::before) {
  border-radius: var(--xb-radius-sm) !important;
}

.logo {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 22px 18px 18px;
  flex-shrink: 0;
}

.logo.collapsed {
  justify-content: center;
  padding: 18px 0 14px;
}

.logo-icon {
  width: 38px;
  height: 38px;
  background: var(--xb-primary);
  color: var(--xb-on-primary);
  border-radius: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.logo-icon :deep(.n-icon) {
  color: var(--xb-on-primary) !important;
}

.top-brand .logo-icon {
  width: 34px;
  height: 34px;
  border-radius: 10px;
}

.logo-text {
  font-size: 17px;
  font-weight: 700;
  color: var(--xb-text);
  letter-spacing: -0.4px;
}

.content {
  flex: 1 1 0;
  min-height: 0;
  background: var(--xb-bg);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.sider-account {
  flex-shrink: 0;
  margin-top: auto;
  padding: 8px 12px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sider-account.collapsed {
  padding: 8px 0 10px;
  align-items: center;
}

.sider-account.collapsed :deep(.n-tooltip) {
  display: flex;
  justify-content: center;
}

.settings-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 36px;
  padding: 0 14px;
  border: none;
  background: transparent;
  border-radius: var(--xb-radius-sm);
  color: var(--xb-text-muted);
  cursor: pointer;
  font-size: 14px;
}

.settings-row:hover,
.settings-row.active {
  background: var(--xb-primary-soft);
  color: var(--xb-text);
}

.top-account {
  margin-left: auto;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.status-bar {
  flex-shrink: 0;
  height: 28px;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 0 12px 0 14px;
  background: var(--xb-surface);
  border-top: 1px solid var(--xb-border);
  color: var(--xb-text-muted);
}

.status-bar :deep(.n-tooltip) {
  display: inline-flex;
}

.status-btn {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  padding: 0;
  background: transparent;
  color: var(--xb-text-muted);
  border-radius: 4px;
  cursor: pointer;
}

.status-btn:hover,
.status-btn.on {
  color: var(--xb-text);
  background: var(--xb-primary-soft);
}

.status-hint {
  position: relative;
  flex: 1 1 auto;
  height: 18px;
  min-width: 0;
  margin-left: 8px;
  overflow: hidden;
  font-size: 12px;
  color: var(--xb-text-muted);
}

.status-hint-line {
  position: absolute;
  inset: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: right;
  line-height: 18px;
}

.hint-slide-enter-active,
.hint-slide-leave-active {
  transition: transform 0.38s ease, opacity 0.38s ease;
}

.hint-slide-enter-from {
  transform: translateY(100%);
  opacity: 0;
}

.hint-slide-leave-to {
  transform: translateY(-100%);
  opacity: 0;
}
</style>
