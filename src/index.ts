import { fetchBssSnapshot, type BssSnapshot } from './bss-client.ts'
import {
  buildExternalQuotaResponse,
  buildSidebarPage,
  buildUsageCard,
  type DisplayConfig,
} from './views.ts'

const LAST_RESULT_KEY = 'lastResult'
const STALE_AFTER_MS = 60_000

let inFlightRefresh: Promise<BssSnapshot | null> | null = null

interface Credentials {
  accessKeyId: string
  accessKeySecret: string
}

async function readCredentials(): Promise<Credentials | null> {
  const [rawId, rawSecret] = await Promise.all([
    kettu.call('settings.get', 'accessKeyId'),
    kettu.call('settings.secret', 'accessKeySecret'),
  ])
  const accessKeyId = typeof rawId === 'string' ? rawId.trim() : ''
  const accessKeySecret = typeof rawSecret === 'string' ? rawSecret.trim() : ''
  if (!accessKeyId || !accessKeySecret) return null
  return { accessKeyId, accessKeySecret }
}

async function readDisplayConfig(): Promise<DisplayConfig> {
  const [rawLabel, rawInterval, rawShow] = await Promise.all([
    kettu.call('settings.get', 'accountLabel'),
    kettu.call('settings.get', 'refreshInterval'),
    kettu.call('settings.get', 'showVouchers'),
  ])
  const accountLabel =
    typeof rawLabel === 'string' && rawLabel.trim() ? rawLabel.trim().slice(0, 80) : '阿里云百炼'
  const refreshInterval =
    rawInterval === '5m' || rawInterval === '60m' ? rawInterval : '15m'
  const showVouchers = typeof rawShow === 'boolean' ? rawShow : true
  return { accountLabel, refreshInterval, showVouchers }
}

async function readCachedSnapshot(): Promise<BssSnapshot | null> {
  const raw = await kettu.call('storage.get', LAST_RESULT_KEY)
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Partial<BssSnapshot>
    if (typeof obj.fetchedAt === 'number') {
      return obj as BssSnapshot
    }
  }
  return null
}

async function refreshNow(options?: { notifyQuota?: boolean; timeoutMs?: number }): Promise<BssSnapshot | null> {
  if (inFlightRefresh) return inFlightRefresh

  inFlightRefresh = (async () => {
    const creds = await readCredentials()
    if (!creds) {
      await kettu.call('storage.delete', LAST_RESULT_KEY)
      await kettu.call('views.refresh')
      if (options?.notifyQuota !== false) {
        await kettu.call('quota.invalidate')
      }
      return null
    }

    const snap = await fetchBssSnapshot({
      accessKeyId: creds.accessKeyId,
      accessKeySecret: creds.accessKeySecret,
      timeoutMs: options?.timeoutMs ?? 8_000,
    })

    await kettu.call('storage.set', LAST_RESULT_KEY, snap)
    await kettu.call('views.refresh')
    if (options?.notifyQuota !== false) {
      await kettu.call('quota.invalidate')
    }
    return snap
  })()

  try {
    return await inFlightRefresh
  } finally {
    inFlightRefresh = null
  }
}

// 1. Scheduled background refresh
kettu.on('background.wake', async () => {
  await refreshNow({ notifyQuota: true })
})

// 2. React to settings updates
kettu.on('settings.changed', async ({ key }) => {
  if (key === 'refreshInterval') {
    const cfg = await readDisplayConfig()
    await kettu.call('background.schedule', 'refresh', { every: cfg.refreshInterval })
  }
  if (key === 'accessKeyId' || key === 'accessKeySecret') {
    await refreshNow({ notifyQuota: true })
    return
  }
  await kettu.call('views.refresh')
  await kettu.call('quota.invalidate')
})

// 3. Native Kettu Usage › Plan quota source hook (10s hard deadline)
kettu.on('quota.read', async ({ force, now }) => {
  const [creds, config, cached, locale] = await Promise.all([
    readCredentials(),
    readDisplayConfig(),
    readCachedSnapshot(),
    kettu.call('app.locale'),
  ])

  if (!creds) {
    return buildExternalQuotaResponse({
      locale,
      configured: false,
      snapshot: null,
      config,
      now,
    })
  }

  let snap = cached
  const stale = !snap || now - snap.fetchedAt >= STALE_AFTER_MS
  if (force || stale) {
    snap = await refreshNow({ notifyQuota: false, timeoutMs: 7_500 })
  }

  return buildExternalQuotaResponse({
    locale,
    configured: true,
    snapshot: snap,
    config,
    now,
  })
})

// 4. Declarative views: sidebar.page + usage.card
kettu.on('view.data', async ({ view, locale }) => {
  if (view !== 'balance-page' && view !== 'balance-card') return

  const [creds, config, cached] = await Promise.all([
    readCredentials(),
    readDisplayConfig(),
    readCachedSnapshot(),
  ])

  const configured = creds !== null
  let snapshot = cached

  if (configured && !snapshot) {
    // First-time load with no cache yet: fetch inline so the user sees data immediately.
    snapshot = await refreshNow({ notifyQuota: true })
  } else if (configured && snapshot && Date.now() - snapshot.fetchedAt >= STALE_AFTER_MS) {
    // Return cached data immediately while refreshing in the background.
    void refreshNow({ notifyQuota: true })
  }

  if (view === 'balance-page') {
    return buildSidebarPage({
      locale,
      configured,
      loading: false,
      snapshot,
      config,
    })
  }
  return buildUsageCard({
    locale,
    configured,
    snapshot,
    config,
  })
})

// 5. Manual refresh button in views
kettu.on('view.action', async ({ action, locale }) => {
  const zh = typeof locale === 'string' && locale.toLowerCase().startsWith('zh')
  if (action === 'refresh') {
    const creds = await readCredentials()
    if (!creds) {
      return {
        error: zh ? '请先在插件设置中填写 AccessKey。' : 'Configure your AccessKey in plugin settings first.',
      }
    }
    const snap = await refreshNow({ notifyQuota: true })
    if (snap && snap.balanceError && snap.voucherError) {
      return { error: snap.balanceError.code }
    }
    return { notice: zh ? '已刷新阿里云余额' : 'Aliyun balance refreshed' }
  }
})

// 6. Search action
kettu.on('action.run', async ({ action, locale }) => {
  if (action !== 'refresh-balance') return
  const zh = typeof locale === 'string' && locale.toLowerCase().startsWith('zh')
  const creds = await readCredentials()
  if (creds) {
    await refreshNow({ notifyQuota: true })
  }
  await kettu.call('ui.openView', 'balance-page')
  return { notice: zh ? '已刷新阿里云余额' : 'Aliyun balance refreshed' }
})
