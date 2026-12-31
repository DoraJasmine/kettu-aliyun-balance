import { buildSignedRequest, type CryptoPrimitives } from './signer.ts'

export const BSS_HOST = 'business.aliyuncs.com'
export const BSS_VERSION = '2017-12-14'

export interface AccountBalanceData {
  availableAmount: number
  availableCashAmount: number
  creditAmount: number
  mybankCreditAmount: number
  quotaLimit: number | null
  currency: string
}

export interface CashCouponItem {
  id: string
  couponNo: string
  balance: number
  nominalValue: number
  status: string
  effectiveTime: string | null
  expiryTime: string | null
  grantedTime: string | null
  applicableProducts: string | null
  applicableScenarios: string | null
  description: string | null
}

export interface ApiErrorInfo {
  code: string
  message: string
  requestId: string | null
  httpStatus: number | null
}

export interface BssSnapshot {
  fetchedAt: number
  balance: AccountBalanceData | null
  balanceError: ApiErrorInfo | null
  vouchers: CashCouponItem[]
  voucherTotal: number
  availableVoucherCount: number
  voucherError: ApiErrorInfo | null
}

/** Strips any occurrence of the secret from error text before logging or displaying. */
export function redactSecret(text: string, secret: string): string {
  if (!secret || secret.length < 4) return text
  return text.split(secret).join('***')
}

/** Parses numeric strings such as "1,234.56" safely into a finite number (or null). */
export function parseAmount(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (typeof raw !== 'string') return null
  const cleaned = raw.replace(/,/g, '').trim()
  if (!cleaned) return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

/** Sums decimal amounts in integer cents to avoid IEEE-754 floating-point drift. */
export function sumAmountsCents(values: readonly number[]): number {
  let cents = 0
  for (const v of values) {
    if (Number.isFinite(v)) cents += Math.round(v * 100)
  }
  return cents / 100
}

export function translateAliyunError(
  err: ApiErrorInfo,
  isZh: boolean,
): string {
  const code = err.code.trim()
  if (code === 'NotAuthorized' || code === 'NoPermission' || code.includes('Forbidden')) {
    return isZh
      ? `RAM 权限不足（${code}）：请确认子用户已授予 bss:DescribeAcccount 与 bss:DescribeCoupons 权限。`
      : `Insufficient RAM permissions (${code}): grant bss:DescribeAcccount and bss:DescribeCoupons.`
  }
  if (code === 'InvalidAccessKeyId.NotFound' || code === 'InvalidAccessKeyId') {
    return isZh
      ? `AccessKey ID 无效或不存在（${code}），请检查插件设置。`
      : `AccessKey ID not found (${code}). Check plugin settings.`
  }
  if (code === 'SignatureDoesNotMatch' || code === 'InvalidAccessKeySecret') {
    return isZh
      ? `签名校验失败（${code}），请检查 AccessKey Secret 是否填写正确。`
      : `Signature mismatch (${code}). Verify your AccessKey Secret.`
  }
  if (code === 'AuthSiteFail') {
    return isZh
      ? `账号站点不匹配（${code}）：当前仅支持中国站 business.aliyuncs.com。`
      : `Account site mismatch (${code}): endpoint is business.aliyuncs.com.`
  }
  if (code === 'Throttling' || code === 'Throttling.User') {
    return isZh
      ? `请求过于频繁（${code}），请稍后再试。`
      : `Rate limited by Alibaba Cloud (${code}). Retry shortly.`
  }
  if (code === 'InvalidJson') {
    return isZh
      ? '阿里云接口返回了无法识别的非 JSON 响应，请稍后重试。'
      : 'Alibaba Cloud returned an unrecognized non-JSON response.'
  }
  const msg = err.message ? `：${err.message}` : ''
  return `${code}${msg}`
}

interface RawBssResponse {
  Code?: unknown
  Message?: unknown
  RequestId?: unknown
  Success?: unknown
  Data?: unknown
}

export function parseBssEnvelope(
  body: string,
  httpStatus: number,
  secret: string,
): { ok: true; data: Record<string, unknown> } | { ok: false; error: ApiErrorInfo } {
  let parsed: RawBssResponse
  try {
    const raw: unknown = JSON.parse(body)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return {
        ok: false,
        error: {
          code: 'InvalidJson',
          message: 'Response root is not a JSON object',
          requestId: null,
          httpStatus,
        },
      }
    }
    parsed = raw as RawBssResponse
  } catch {
    return {
      ok: false,
      error: {
        code: 'InvalidJson',
        message: redactSecret(body.slice(0, 160), secret),
        requestId: null,
        httpStatus,
      },
    }
  }

  const requestId = typeof parsed.RequestId === 'string' ? parsed.RequestId : null
  const code = typeof parsed.Code === 'string' ? parsed.Code : `HTTP_${httpStatus}`
  const message =
    typeof parsed.Message === 'string' ? redactSecret(parsed.Message, secret).slice(0, 240) : ''

  // Alibaba Cloud BssOpenApi signals logical success via Success === true (even when HTTP is 200 or 400).
  if (parsed.Success !== true) {
    return {
      ok: false,
      error: {
        code,
        message: message || `HTTP ${httpStatus}`,
        requestId,
        httpStatus,
      },
    }
  }

  const data =
    parsed.Data && typeof parsed.Data === 'object' && !Array.isArray(parsed.Data)
      ? (parsed.Data as Record<string, unknown>)
      : {}
  return { ok: true, data }
}

export function parseAccountBalanceData(data: Record<string, unknown>): AccountBalanceData {
  return {
    availableAmount: parseAmount(data.AvailableAmount) ?? 0,
    availableCashAmount: parseAmount(data.AvailableCashAmount) ?? 0,
    creditAmount: parseAmount(data.CreditAmount) ?? 0,
    mybankCreditAmount: parseAmount(data.MybankCreditAmount) ?? 0,
    quotaLimit: parseAmount(data.QuotaLimit),
    currency: typeof data.Currency === 'string' && data.Currency.trim() ? data.Currency.trim() : 'CNY',
  }
}

function cleanOptionalText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function parseCashCouponsData(data: Record<string, unknown>): {
  vouchers: CashCouponItem[]
  voucherTotal: number
  availableVoucherCount: number
} {
  const rawList = Array.isArray(data.CashCoupon) ? data.CashCoupon : []
  const vouchers: CashCouponItem[] = []
  const availableBalances: number[] = []

  for (let i = 0; i < rawList.length; i += 1) {
    const item = rawList[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const obj = item as Record<string, unknown>
    const balance = parseAmount(obj.Balance) ?? 0
    const nominalValue = parseAmount(obj.NominalValue) ?? balance
    const status = cleanOptionalText(obj.Status) ?? 'Unknown'
    const id =
      cleanOptionalText(obj.CashCouponId) ??
      cleanOptionalText(obj.CashCouponNo) ??
      `coupon_${i + 1}`
    const couponNo = cleanOptionalText(obj.CashCouponNo) ?? id

    vouchers.push({
      id,
      couponNo,
      balance,
      nominalValue,
      status,
      effectiveTime: cleanOptionalText(obj.EffectiveTime),
      expiryTime: cleanOptionalText(obj.ExpiryTime),
      grantedTime: cleanOptionalText(obj.GrantedTime),
      applicableProducts: cleanOptionalText(obj.ApplicableProducts),
      applicableScenarios: cleanOptionalText(obj.ApplicableScenarios),
      description: cleanOptionalText(obj.Description),
    })

    if (status === 'Available') {
      availableBalances.push(balance)
    }
  }

  // Sort Available coupons first, then by soonest expiry time.
  vouchers.sort((a, b) => {
    const aAvail = a.status === 'Available' ? 0 : 1
    const bAvail = b.status === 'Available' ? 0 : 1
    if (aAvail !== bAvail) return aAvail - bAvail
    const aExp = a.expiryTime ?? '9999-12-31T23:59:59Z'
    const bExp = b.expiryTime ?? '9999-12-31T23:59:59Z'
    return aExp.localeCompare(bExp)
  })

  return {
    vouchers,
    voucherTotal: sumAmountsCents(availableBalances),
    availableVoucherCount: availableBalances.length,
  }
}

async function callBssAction(options: {
  accessKeyId: string
  accessKeySecret: string
  action: 'QueryAccountBalance' | 'QueryCashCoupons'
  params?: Record<string, string | number | boolean | undefined>
  timeoutMs?: number
  crypto?: CryptoPrimitives
}): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: ApiErrorInfo }> {
  try {
    const signed = await buildSignedRequest({
      accessKeyId: options.accessKeyId,
      accessKeySecret: options.accessKeySecret,
      action: options.action,
      version: BSS_VERSION,
      host: BSS_HOST,
      method: 'POST',
      params: options.params,
      crypto: options.crypto,
    })

    const res = await kettu.call('network.fetch', signed.url, {
      method: signed.method,
      headers: signed.headers,
      timeoutMs: options.timeoutMs ?? 8_000,
    })

    return parseBssEnvelope(res.body, res.status, options.accessKeySecret)
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      error: {
        code: 'NetworkError',
        message: redactSecret(rawMsg, options.accessKeySecret).slice(0, 240),
        requestId: null,
        httpStatus: null,
      },
    }
  }
}

/** Fetches account balance and cash coupons in parallel with partial-failure isolation. */
export async function fetchBssSnapshot(options: {
  accessKeyId: string
  accessKeySecret: string
  now?: number
  timeoutMs?: number
}): Promise<BssSnapshot> {
  const fetchedAt = options.now ?? Date.now()
  const [balanceRes, voucherRes] = await Promise.all([
    callBssAction({
      accessKeyId: options.accessKeyId,
      accessKeySecret: options.accessKeySecret,
      action: 'QueryAccountBalance',
      timeoutMs: options.timeoutMs,
    }),
    callBssAction({
      accessKeyId: options.accessKeyId,
      accessKeySecret: options.accessKeySecret,
      action: 'QueryCashCoupons',
      timeoutMs: options.timeoutMs,
    }),
  ])

  const balance = balanceRes.ok ? parseAccountBalanceData(balanceRes.data) : null
  const balanceError = balanceRes.ok ? null : balanceRes.error

  const parsedVouchers = voucherRes.ok
    ? parseCashCouponsData(voucherRes.data)
    : { vouchers: [], voucherTotal: 0, availableVoucherCount: 0 }
  const voucherError = voucherRes.ok ? null : voucherRes.error

  return {
    fetchedAt,
    balance,
    balanceError,
    vouchers: parsedVouchers.vouchers,
    voucherTotal: parsedVouchers.voucherTotal,
    availableVoucherCount: parsedVouchers.availableVoucherCount,
    voucherError,
  }
}
