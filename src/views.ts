import type {
  ExternalQuotaBalance,
  ExternalQuotaResponse,
  ExternalQuotaWindow,
  PageBlock,
  PageViewData,
  PluginLocale,
} from '@kettuai/plugin-api'
import {
  translateAliyunError,
  type BssSnapshot,
  type CashCouponItem,
} from './bss-client.ts'

export interface DisplayConfig {
  accountLabel: string
  refreshInterval: '5m' | '15m' | '60m'
  showVouchers: boolean
}

const RAM_POLICY_JSON = `{
  "Version": "1",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "bss:DescribeAcccount",
        "bss:DescribeCoupons"
      ],
      "Resource": "*"
    }
  ]
}`

function isZh(locale: PluginLocale | undefined): boolean {
  return typeof locale === 'string' && locale.toLowerCase().startsWith('zh')
}

export function currencySymbol(currency: string): string {
  const code = currency.toUpperCase()
  if (code === 'CNY' || code === 'RMB') return '¥'
  if (code === 'USD') return '$'
  if (code === 'JPY') return '¥'
  return `${code} `
}

export function formatMoney(amount: number, currency: string): string {
  const sym = currencySymbol(currency)
  return `${sym}${amount.toFixed(2)}`
}

function formatIsoDateShort(iso: string | null): string {
  if (!iso) return '—'
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return iso.slice(0, 10)
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatLocalTime(ms: number): string {
  const d = new Date(ms)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const h = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${m}-${day} ${h}:${min}`
}

function voucherStatusCell(
  status: string,
  zh: boolean,
): { value: string; tone: 'success' | 'neutral' | 'danger' | 'warning' } {
  if (status === 'Available') return { value: zh ? '有效' : 'Available', tone: 'success' }
  if (status === 'Expired') return { value: zh ? '已过期' : 'Expired', tone: 'neutral' }
  if (status === 'Cancelled') return { value: zh ? '已作废' : 'Cancelled', tone: 'danger' }
  return { value: status, tone: 'warning' }
}

function buildVoucherTable(
  id: string,
  title: string,
  items: readonly CashCouponItem[],
  currency: string,
  zh: boolean,
): PageBlock {
  return {
    type: 'table',
    id,
    title,
    columns: [
      { key: 'coupon', label: zh ? '代金券' : 'Voucher' },
      { key: 'balance', label: zh ? '剩余 / 面额' : 'Balance / Face', align: 'end' },
      { key: 'status', label: zh ? '状态' : 'Status' },
      { key: 'expiry', label: zh ? '到期时间' : 'Expires', align: 'end' },
      { key: 'scope', label: zh ? '适用范围' : 'Applicable to' },
    ],
    rows: items.slice(0, 100).map((v) => {
      const scope = v.applicableProducts || v.applicableScenarios || v.description || '—'
      return {
        id: v.id,
        cells: {
          coupon: {
            value: v.couponNo,
            note: v.description && v.description !== scope ? v.description.slice(0, 80) : undefined,
          },
          balance: {
            value: formatMoney(v.balance, currency),
            note: `${zh ? '面额 ' : 'of '}${formatMoney(v.nominalValue, currency)}`,
          },
          status: voucherStatusCell(v.status, zh),
          expiry: formatIsoDateShort(v.expiryTime),
          scope: scope.length > 60 ? `${scope.slice(0, 57)}…` : scope,
        },
      }
    }),
  }
}

export function buildSidebarPage(options: {
  locale: PluginLocale | undefined
  configured: boolean
  loading: boolean
  snapshot: BssSnapshot | null
  config: DisplayConfig
}): PageViewData {
  const zh = isZh(options.locale)
  const title = options.config.accountLabel || (zh ? '阿里云百炼余额' : 'Aliyun Bailian Balance')

  if (!options.configured) {
    return {
      blocks: [
        {
          type: 'empty',
          icon: 'lock',
          title: zh ? '尚未配置阿里云 AccessKey' : 'Alibaba Cloud AccessKey not configured',
          description: zh
            ? '请在下方设置中填入只读 RAM 子用户的 AccessKey ID 与 Secret。保存后会自动刷新，并在「用量 → 套餐配额」展示余额与代金券进度条。'
            : 'Enter a read-only RAM user AccessKey ID and Secret in the settings below. Balances and voucher progress bars will appear automatically in Usage → Plan quota.',
        },
        {
          type: 'disclosure',
          id: 'ram-policy-guide',
          title: zh ? '快速配置指引（4 步完成，含最小只读策略）' : 'Quick Setup Guide (4 steps + minimal read-only RAM policy)',
          open: true,
          blocks: [
            {
              type: 'text',
              text: zh
                ? [
                    '1. **创建最小策略**（或跳过此步，第 3 步直接选系统策略 `AliyunBSSReadOnlyAccess`）：前往 [RAM 权限策略](https://ram.console.aliyun.com/policies) → 创建权限策略 → 脚本编辑，粘贴下方 JSON（注意 `DescribeAcccount` 有三个 `c`）。',
                    '2. **新建 RAM 子用户**：前往 [RAM 用户](https://ram.console.aliyun.com/users) → 创建用户 → **仅勾选「使用永久 AccessKey 访问」**，复制 `AccessKey ID` 与 `AccessKey Secret`。',
                    '3. **绑定权限**：在用户列表点「添加权限」，授权刚建的只读策略或 `AliyunBSSReadOnlyAccess`。',
                    '4. **填入本页设置**：在下方填入 AccessKey ID 与 Secret 保存即可，凭据仅存于本机 Kettu 钥匙串。',
                  ].join('\n')
                : [
                    '1. **Create a read-only policy** (or skip and attach `AliyunBSSReadOnlyAccess` in step 3): open [RAM Policies](https://ram.console.aliyun.com/policies) → Create Policy → JSON tab, and paste the snippet below (note `DescribeAcccount` has three `c`s).',
                    '2. **Create a RAM user**: open [RAM Users](https://ram.console.aliyun.com/users) → Create User → check **only permanent AccessKey access**, then copy the AccessKey ID and Secret.',
                    '3. **Attach policy**: click Add Permissions on the new user and assign your custom policy or `AliyunBSSReadOnlyAccess`.',
                    '4. **Paste below**: enter your AccessKey ID and Secret in the settings below. Secrets stay in Kettu’s local keychain and only sign HTTPS calls to `business.aliyuncs.com`.',
                  ].join('\n'),
            },
            {
              type: 'code',
              language: 'json',
              title: 'ram-readonly-policy.json',
              code: RAM_POLICY_JSON,
            },
          ],
        },
      ],
    }
  }

  if (!options.snapshot) {
    return {
      blocks: [
        {
          type: 'heading',
          level: 1,
          text: title,
          icon: 'chart',
          description: zh ? '正在从阿里云费用中心读取余额与代金券…' : 'Fetching account balance and vouchers from Alibaba Cloud…',
        },
      ],
      actions: [
        {
          id: 'refresh',
          label: zh ? '立即刷新' : 'Refresh now',
          icon: 'reload',
          primary: true,
        },
      ],
    }
  }

  const snap = options.snapshot
  const currency = snap.balance?.currency ?? 'CNY'
  const blocks: PageBlock[] = [
    {
      type: 'heading',
      level: 1,
      text: title,
      icon: 'chart',
      description: zh
        ? `阿里云账号级余额（百炼与费用中心共享）· 更新于 ${formatLocalTime(snap.fetchedAt)}`
        : `Alibaba Cloud account-level balance (shared with Model Studio) · Updated ${formatLocalTime(snap.fetchedAt)}`,
    },
  ]

  if (snap.balanceError) {
    blocks.push({
      type: 'notice',
      tone: 'danger',
      title: zh ? '账户余额查询失败' : 'Failed to fetch account balance',
      text: translateAliyunError(snap.balanceError, zh),
      actions: [{ id: 'refresh', label: zh ? '重试' : 'Retry', icon: 'reload' }],
    })
  }

  const statItems: Extract<PageBlock, { type: 'stats' }>['items'] = []
  if (snap.balance) {
    statItems.push({
      label: zh ? '可用额度' : 'Available amount',
      value: formatMoney(snap.balance.availableAmount, currency),
      note:
        snap.balance.availableAmount < 0
          ? zh
            ? '当前已欠费，百炼调用可能受限'
            : 'Negative balance; Model Studio calls may be restricted'
          : zh
            ? '不含代金券余额'
            : 'Excludes cash vouchers',
      change:
        snap.balance.availableAmount < 0
          ? { text: zh ? '欠费' : 'Overdue', tone: 'danger' }
          : undefined,
    })
  }

  if (!snap.voucherError) {
    statItems.push({
      label: zh ? '代金券余额' : 'Voucher balance',
      value: formatMoney(snap.voucherTotal, currency),
      note: zh
        ? `${snap.availableVoucherCount} 张有效代金券`
        : `${snap.availableVoucherCount} active voucher${snap.availableVoucherCount === 1 ? '' : 's'}`,
    })
  }

  if (snap.balance) {
    statItems.push(
      {
        label: zh ? '现金余额' : 'Cash balance',
        value: formatMoney(snap.balance.availableCashAmount, currency),
      },
      {
        label: zh ? '信控额度' : 'Credit amount',
        value: formatMoney(snap.balance.creditAmount, currency),
      },
    )
  }

  if (statItems.length > 0) {
    blocks.push({ type: 'stats', id: 'balance-stats', items: statItems })
  }

  if (options.config.showVouchers) {
    if (snap.voucherError) {
      blocks.push({
        type: 'notice',
        tone: 'warning',
        title: zh ? '代金券查询失败' : 'Failed to fetch cash vouchers',
        text: translateAliyunError(snap.voucherError, zh),
      })
    } else {
      const available = snap.vouchers.filter((v) => v.status === 'Available')
      const inactive = snap.vouchers.filter((v) => v.status !== 'Available')

      if (available.length > 0) {
        blocks.push(
          buildVoucherTable(
            'vouchers-active',
            zh ? `有效代金券 (${available.length})` : `Active Vouchers (${available.length})`,
            available,
            currency,
            zh,
          ),
        )
      } else {
        blocks.push({
          type: 'empty',
          icon: 'tag',
          title: zh ? '暂无有效代金券' : 'No active cash vouchers',
          description: zh
            ? '当前阿里云账号下没有可用代金券。注：百炼各模型的免费 Token 额度不在此接口范围内。'
            : 'No available cash vouchers on this account. Note: Model Studio free token grants are not exposed via BssOpenApi.',
        })
      }

      if (inactive.length > 0) {
        blocks.push({
          type: 'disclosure',
          id: 'vouchers-inactive',
          title: zh ? '已过期 / 已作废代金券' : 'Expired / Cancelled Vouchers',
          note: String(inactive.length),
          open: false,
          blocks: [
            buildVoucherTable(
              'vouchers-inactive-table',
              zh ? '历史代金券' : 'Historical Vouchers',
              inactive,
              currency,
              zh,
            ),
          ],
        })
      }
    }
  }

  blocks.push({
    type: 'disclosure',
    id: 'usage-tips',
    title: zh ? '使用说明与权限提示' : 'Tips & Permissions',
    open: false,
    blocks: [
      {
        type: 'text',
        muted: true,
        text: zh
          ? [
              '- 余额与代金券卡片已自动挂载到 **用量 → 套餐配额**；悬停代金券进度条可查看精确 `已用 / 面额`。',
              '- 数据来自阿里云费用中心账号级接口（`QueryAccountBalance` / `QueryCashCoupons`），不含各模型免费 Token 赠送额度。',
              '- 仅向 `https://business.aliyuncs.com/` 发送只读签名请求，AccessKey Secret 仅保存在本机 Kettu 钥匙串。',
            ].join('\n')
          : [
              '- Balance and voucher progress bars appear automatically in **Usage → Plan quota**; hover a voucher bar to inspect exact `used / face value`.',
              '- Figures come from Alibaba Cloud account-level BssOpenApi (`QueryAccountBalance` / `QueryCashCoupons`) and exclude per-model free token grants.',
              '- Only signed read-only HTTPS requests are sent to `https://business.aliyuncs.com/`; your AccessKey Secret stays in Kettu’s local keychain.',
            ].join('\n'),
      },
    ],
  })

  return {
    blocks,
    actions: [
      {
        id: 'refresh',
        label: zh ? '刷新余额' : 'Refresh',
        icon: 'reload',
        primary: true,
      },
    ],
  }
}

/** Builds native Kettu Usage › Plan quota external card payload. */
export function buildExternalQuotaResponse(options: {
  locale: PluginLocale | undefined
  configured: boolean
  snapshot: BssSnapshot | null
  config: DisplayConfig
  now: number
}): ExternalQuotaResponse {
  const zh = isZh(options.locale)
  const title = options.config.accountLabel || (zh ? '阿里云百炼' : 'Aliyun Bailian')
  const intervalSec =
    options.config.refreshInterval === '5m'
      ? 300
      : options.config.refreshInterval === '60m'
        ? 3600
        : 900

  if (!options.configured) {
    return {
      version: 1,
      nextRefreshSeconds: intervalSec,
      cards: [],
    }
  }

  const snap = options.snapshot
  if (!snap) {
    return {
      version: 1,
      nextRefreshSeconds: 60,
      cards: [],
    }
  }

  const currency = snap.balance?.currency ?? 'CNY'
  const observedAt = snap.fetchedAt || options.now
  const balances: ExternalQuotaBalance[] = []
  const limits: ExternalQuotaWindow[] = []

  if (snap.balance) {
    balances.push({
      label: zh ? '可用额度' : 'Available',
      amount: snap.balance.availableAmount,
      currency,
    })
  }
  if (!snap.voucherError) {
    balances.push({
      label: zh ? '代金券余额' : 'Vouchers',
      amount: snap.voucherTotal,
      currency,
    })
  }
  if (snap.balance) {
    balances.push(
      {
        label: zh ? '现金余额' : 'Cash',
        amount: snap.balance.availableCashAmount,
        currency,
      },
      {
        label: zh ? '信控额度' : 'Credit',
        amount: snap.balance.creditAmount,
        currency,
      },
    )
  }

  if (options.config.showVouchers && !snap.voucherError) {
    const activeVouchers = snap.vouchers.filter(
      (v) => v.status === 'Available' && v.nominalValue > 0,
    )
    activeVouchers.slice(0, 16).forEach((v, idx) => {
      const usedCents = Math.max(
        0,
        Math.round(v.nominalValue * 100) - Math.round(v.balance * 100),
      )
      const used = usedCents / 100
      const usedPercent = Math.min(
        100,
        Math.max(0, Math.round((used / v.nominalValue) * 10_000) / 100),
      )
      const state: ExternalQuotaWindow['state'] =
        v.balance <= 0 || usedPercent >= 100
          ? 'reached'
          : usedPercent >= 85
            ? 'warning'
            : 'ok'
      const label =
        activeVouchers.length === 1
          ? zh
            ? '代金券'
            : 'Voucher'
          : zh
            ? `代金券 #${idx + 1}`
            : `Voucher #${idx + 1}`

      limits.push({
        window: `voucher_${v.id}`.slice(0, 80),
        label,
        usedPercent,
        resetsAt: null,
        state,
        observedAt,
        amount: {
          used,
          total: v.nominalValue,
          unit: currency,
        },
      })
    })
  }

  const hardError =
    snap.balanceError && snap.voucherError
      ? translateAliyunError(snap.balanceError, zh)
      : null

  const tier =
    !snap.voucherError && snap.availableVoucherCount > 0
      ? zh
        ? `${snap.availableVoucherCount} 张有效券`
        : `${snap.availableVoucherCount} active voucher${snap.availableVoucherCount === 1 ? '' : 's'}`
      : null

  return {
    version: 1,
    nextRefreshSeconds: intervalSec,
    cards: [
      {
        id: 'aliyun-bailian-account',
        title,
        brand: 'qwen',
        tier,
        limits,
        balances,
        state: hardError ? 'error' : 'ready',
        error: hardError,
        observedAt,
      },
    ],
  }
}
