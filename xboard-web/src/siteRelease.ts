import { computed, ref } from 'vue'
import type { AdminRelease, PublicDownloads } from './admin/types'
import { BRAND } from './brand'

const catalog = ref<PublicDownloads | null>(null)
const loaded = ref(false)
let pending: Promise<void> | null = null

export function ensureSiteRelease() {
  if (pending) return pending
  pending = fetch('/api/releases')
    .then((res) => (res.ok ? res.json() : null))
    .then((data: PublicDownloads | null) => {
      if (data && data.downloads) catalog.value = data
      loaded.value = true
    })
    .catch(() => {
      loaded.value = true
    })
  return pending
}

export function useSiteRelease() {
  const winInstaller = computed<AdminRelease | null>(() => catalog.value?.downloads.windows?.installer || null)
  const winPortable = computed<AdminRelease | null>(() => {
    const p = catalog.value?.downloads.windows?.portable
    return p || null
  })
  const winMsi = computed<AdminRelease | null>(() => {
    const p = catalog.value?.downloads.windows?.portable
    return p && /\.msi$/i.test(p.filename) ? p : null
  })
  const version = computed(() => {
    const raw = winInstaller.value?.version || catalog.value?.latestVersion || BRAND.fallbackVersion
    return raw.replace(/^v/i, '')
  })
  return { catalog, loaded, winInstaller, winPortable, winMsi, version }
}
