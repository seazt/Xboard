<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { GithubOutlined, MenuOutlined, CloseOutlined, DownloadOutlined } from '@ant-design/icons-vue'
import LogoMark from './LogoMark.vue'
import { english, t } from '../locale'
import { BRAND } from '../brand'
import { ensureSiteRelease, useSiteRelease } from '../siteRelease'

interface NavItem {
  key: string
  label: string
  to: string
  hash?: string
}

const open = ref(false)
const route = useRoute()
const { version } = useSiteRelease()
const activeHash = ref('')

watch(() => route.fullPath, () => {
  open.value = false
  updateActiveHash()
})

const links = computed<NavItem[]>(() => [
  { key: 'features', label: t('产品功能', 'Features'), to: '/#features', hash: '#features' },
  { key: 'iot', label: t('通信与 MQTT', 'Comm & MQTT'), to: '/#iot', hash: '#iot' },
  { key: 'ops', label: t('远程运维', 'Remote Ops'), to: '/#ops', hash: '#ops' },
  { key: 'docs', label: t('使用文档', 'Docs'), to: '/docs' },
  { key: 'opensource', label: t('开源说明', 'Open Source'), to: '/#opensource', hash: '#opensource' },
])

function scrollToHash(hash: string) {
  document.querySelector(hash)?.scrollIntoView({ behavior: 'smooth' })
  window.history.replaceState(window.history.state, '', hash)
  activeHash.value = hash
}

function onLinkClick(item: NavItem, e: MouseEvent) {
  open.value = false
  if (item.hash && route.path === '/') {
    e.preventDefault()
    scrollToHash(item.hash)
  }
}

function onDownloadClick(e: MouseEvent) {
  open.value = false
  if (route.path === '/') {
    e.preventDefault()
    scrollToHash('#download')
  }
}

function updateActiveHash() {
  if (route.path !== '/') { activeHash.value = ''; return }
  for (const id of ['opensource', 'ops', 'iot', 'features']) {
    const el = document.getElementById(id)
    if (el && el.getBoundingClientRect().top <= 140) {
      activeHash.value = '#' + id
      return
    }
  }
  activeHash.value = ''
}

function isActive(item: NavItem) {
  if (item.hash) return activeHash.value === item.hash
  return route.path === item.to
}

onMounted(() => {
  void ensureSiteRelease()
  window.addEventListener('scroll', updateActiveHash, { passive: true })
  updateActiveHash()
})
onUnmounted(() => window.removeEventListener('scroll', updateActiveHash))
</script>

<template>
  <header class="site-header" @keydown.esc="open = false">
    <div class="header-inner">
      <router-link class="brand" to="/" @click="open = false">
        <span class="brand-mark"><LogoMark /></span>
        <span class="brand-name">Xboard</span>
        <span class="brand-badge">{{ t(BRAND.badge, BRAND.badgeEn) }}</span>
      </router-link>

      <nav class="links" :class="{ open }" :aria-label="t('主导航', 'Main navigation')" id="site-links">
        <router-link v-for="item in links" :key="item.key" :to="item.to"
          :class="{ active: isActive(item) }" @click="onLinkClick(item, $event)">
          {{ item.label }}
        </router-link>
        <a class="mobile-github" :href="BRAND.github" target="_blank" rel="noopener noreferrer" @click="open = false">
          <GithubOutlined /> GitHub
        </a>
      </nav>

      <div class="actions">
        <button class="language" type="button" :aria-label="t('Switch to English', '切换为中文')" @click="english = !english">
          {{ t('EN', '中') }}
        </button>
        <a class="github-btn" :href="BRAND.github" target="_blank" rel="noopener noreferrer" title="GitHub">
          <GithubOutlined /> <span>GitHub</span>
        </a>
        <router-link class="download-btn" to="/#download" @click="onDownloadClick">
          <DownloadOutlined /> <span>{{ t('下载', 'Download') }} v{{ version }}</span>
        </router-link>
        <button class="hamburger" type="button" :aria-expanded="open" aria-controls="site-links"
          :aria-label="t('切换菜单', 'Toggle menu')" @click="open = !open">
          <CloseOutlined v-if="open" /><MenuOutlined v-else />
        </button>
      </div>
    </div>
  </header>
</template>

<style scoped>
.site-header {
  position: sticky; top: 0; z-index: 50;
  background: rgba(11, 22, 17, 0.94);
  backdrop-filter: blur(14px);
  border-bottom: 1px solid rgba(52, 211, 153, 0.13);
  color: #e6f5ed;
}
.header-inner {
  width: min(1260px, calc(100% - 40px));
  margin: 0 auto; height: 68px;
  display: flex; align-items: center; gap: 20px;
}
.brand { display: flex; align-items: center; gap: 10px; margin-right: auto; white-space: nowrap; color: #f3fbf6; }
.brand-mark { width: 32px; height: 32px; border-radius: 9px; background: #10b981; color: #052015; display: grid; place-items: center; font-weight: 900; }
.brand-name { font-weight: 800; font-size: 21px; letter-spacing: -0.03em; }
.brand-badge { font-size: 11px; font-weight: 700; color: #6ee7b7; background: rgba(16, 185, 129, 0.13); border: 1px solid rgba(16, 185, 129, 0.28); padding: 2px 7px; border-radius: 999px; letter-spacing: 0; }

.links { display: flex; align-items: center; gap: clamp(14px, 1.8vw, 28px); font-size: 14px; font-weight: 600; color: #b3cabb; }
.links a { white-space: nowrap; transition: color .15s; }
.links a:hover, .links a.active { color: #6ee7b7; }
.mobile-github { display: none; }

.actions { display: flex; align-items: center; gap: 9px; }
.actions a, .actions button {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 36px; padding: 0 12px; border-radius: 9px; font-size: 13.5px; font-weight: 600; cursor: pointer; white-space: nowrap;
}
.language { border: 1px solid rgba(255, 255, 255, 0.14); background: transparent; color: #b3cabb; }
.language:hover { background: rgba(255, 255, 255, 0.06); }
.github-btn { border: 1px solid rgba(255, 255, 255, 0.16); background: rgba(255, 255, 255, 0.04); color: #e6f5ed; }
.github-btn:hover { background: rgba(255, 255, 255, 0.1); }
.download-btn { background: #10b981; color: #042015 !important; border: 0; padding: 0 15px !important; font-weight: 700 !important; }
.download-btn:hover { background: #34d399; }
.hamburger { display: none !important; background: transparent; border: 1px solid rgba(255, 255, 255, 0.16) !important; color: #e6f5ed; font-size: 17px !important; }

@media (max-width: 1140px) {
  .links {
    display: none;
  }
  .links.open {
    display: flex; flex-direction: column; align-items: stretch; gap: 4px;
    position: absolute; top: 100%; left: 0; right: 0;
    background: #0e1d15; border-bottom: 1px solid rgba(52, 211, 153, 0.2);
    padding: 14px 20px 18px; box-shadow: 0 24px 40px rgba(0, 0, 0, 0.35);
  }
  .links.open a { padding: 11px 12px; border-radius: 8px; font-size: 14.5px; color: #d6ebe0; }
  .links.open a:hover, .links.open a.active { background: rgba(16, 185, 129, 0.12); color: #6ee7b7; }
  .mobile-github { display: inline-flex !important; align-items: center; gap: 8px; border-top: 1px solid rgba(255,255,255,.08); margin-top: 4px; }
  .hamburger { display: inline-flex !important; }
  .github-btn { display: none !important; }
}
@media (max-width: 560px) {
  .header-inner { width: calc(100% - 24px); gap: 8px; }
  .brand { gap: 8px; }
  .brand-name { font-size: 19px; }
  .brand-badge { font-size: 10px; padding: 1px 6px; }
  .language { display: none !important; }
  .download-btn { padding: 0 10px !important; font-size: 12.5px !important; }
}
</style>
