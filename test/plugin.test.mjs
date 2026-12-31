import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import path from 'node:path'
import test from 'node:test'
import { loadPlugin } from '@kettuai/plugin-api/testing'
import {
  ACS3_SIGNED_HEADERS,
  EMPTY_SHA256,
  buildCanonicalQuery,
  buildSignedRequest,
} from '../src/signer.ts'
import {
  parseBssEnvelope,
  parseCashCouponsData,
  redactSecret,
  sumAmountsCents,
} from '../src/bss-client.ts'

const PLUGIN_DIR = path.resolve(import.meta.dirname, '..')
const NOW = new Date('2026-12-31T03:00:00Z').getTime()

const nodeCrypto = {
  async sha256Hex(data) {
    return createHash('sha256').update(data, 'utf8').digest('hex')
  },
  async hmacSha256Hex(key, data) {
    return createHmac('sha256', key).update(data, 'utf8').digest('hex')
  },
  async randomNonceHex() {
    return '0123456789abcdef0123456789abcdef'
  },
}

test('matches official Alibaba Cloud ACS3-HMAC-SHA256 V3 test vector exactly', async () => {
  const signed = await buildSignedRequest({
    accessKeyId: 'YourAccessKeyId',
    accessKeySecret: 'YourAccessKeySecret',
    action: 'RunInstances',
    version: '2014-05-26',
    host: 'ecs.cn-shanghai.aliyuncs.com',
    method: 'POST',
    params: {
      RegionId: 'cn-shanghai',
      ImageId: 'win2019_1809_x64_dtc_zh-cn_40G_alibase_20230811.vhd',
    },
    date: '2023-10-26T10:22:32Z',
    nonce: '3156853299f313e23d1673dc12e1703d',
    crypto: nodeCrypto,
  })

  assert.equal(
    signed.hashedCanonicalRequest,
    '7ea06492da5221eba5297e897ce16e55f964061054b7695beedaac1145b1e259',
  )
  assert.equal(
    signed.signature,
    '06563a9e1b43f5dfe96b81484da74bceab24a1d853912eee15083a6f0f3283c0',
  )
  assert.equal(
    signed.authorization,
    `ACS3-HMAC-SHA256 Credential=YourAccessKeyId,SignedHeaders=${ACS3_SIGNED_HEADERS},Signature=06563a9e1b43f5dfe96b81484da74bceab24a1d853912eee15083a6f0f3283c0`,
  )
  assert.equal(signed.headers['x-acs-content-sha256'], EMPTY_SHA256)
  assert.equal('host' in signed.headers, false, 'Host header should be omitted so Kettu sets it')
})

test('sorts query params ascending and applies strict RFC3986 encoding', () => {
  const query = buildCanonicalQuery({
    ExpiryTimeStart: '2026-12-31T00:00:00Z',
    EffectiveOrNot: true,
    Filter: "a b*c'd",
    Ignored: undefined,
  })
  assert.equal(
    query,
    'EffectiveOrNot=true&ExpiryTimeStart=2026-12-31T00%3A00%3A00Z&Filter=a%20b%2Ac%27d',
  )
})

test('sums available vouchers in integer cents and ignores Expired/Cancelled', () => {
  assert.equal(sumAmountsCents([0.1, 0.2, 100.05]), 100.35)

  const parsed = parseCashCouponsData({
    CashCoupon: [
      {
        CashCouponId: 'c1',
        CashCouponNo: 'NO-1',
        Balance: '100.10',
        NominalValue: '200.00',
        Status: 'Available',
        ExpiryTime: '2027-02-01T00:00:00Z',
      },
      {
        CashCouponId: 'c2',
        CashCouponNo: 'NO-2',
        Balance: '49.95',
        NominalValue: '50.00',
        Status: 'Available',
        ExpiryTime: '2027-01-15T00:00:00Z',
      },
      {
        CashCouponId: 'c3',
        CashCouponNo: 'NO-3',
        Balance: '88.00',
        NominalValue: '100.00',
        Status: 'Expired',
        ExpiryTime: '2026-01-01T00:00:00Z',
      },
      {
        CashCouponId: 'c4',
        CashCouponNo: 'NO-4',
        Balance: '20.00',
        NominalValue: '20.00',
        Status: 'Cancelled',
      },
    ],
  })

  assert.equal(parsed.availableVoucherCount, 2)
  assert.equal(parsed.voucherTotal, 150.05)
  assert.equal(parsed.vouchers[0].couponNo, 'NO-2', 'soonest expiring available voucher comes first')

  const empty = parseCashCouponsData({ CashCoupon: [] })
  assert.equal(empty.voucherTotal, 0)
  assert.equal(empty.availableVoucherCount, 0)
})

test('parses BSS envelope errors on HTTP 200/400, non-JSON, and redacts secret', () => {
  const secret = 'SuperSecretAccessKeyValue123'
  const ok = parseBssEnvelope(
    JSON.stringify({ Success: true, Code: '200', Data: { AvailableAmount: '238.90' } }),
    200,
    secret,
  )
  assert.equal(ok.ok, true)

  const denied = parseBssEnvelope(
    JSON.stringify({
      Success: false,
      Code: 'NotAuthorized',
      Message: `Denied with ${secret}`,
      RequestId: 'req-1',
    }),
    403,
    secret,
  )
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'NotAuthorized')
  assert.equal(denied.error.message.includes(secret), false)

  const badJson = parseBssEnvelope(`<html>Error ${secret}</html>`, 502, secret)
  assert.equal(badJson.ok, false)
  assert.equal(badJson.error.code, 'InvalidJson')
  assert.equal(badJson.error.message.includes(secret), false)
  assert.equal(redactSecret(`boom ${secret}`, secret), 'boom ***')
})

test('unconfigured plugin makes zero network calls and shows RAM setup guide', async () => {
  const plugin = loadPlugin(PLUGIN_DIR, {
    now: NOW,
    locale: 'zh-CN',
    fetch: () => {
      throw new Error('Should not call network when unconfigured')
    },
  })

  const page = await plugin.hook('view.data', { view: 'balance-page', params: {}, locale: 'zh-CN' })
  assert.equal(plugin.requests.length, 0)
  assert.equal(page.blocks[0].type, 'empty')
  assert.equal(page.blocks[1].type, 'disclosure')

  const quota = await plugin.hook('quota.read', { reason: 'open', force: true, now: NOW })
  assert.equal(quota.version, 1)
  assert.deepEqual(quota.cards, [])
  assert.equal(plugin.requests.length, 0)
})

test('fetches balance and vouchers, renders views and native quotaSource card, and handles partial failure', async () => {
  const secret = 'MyVerySecretAliyunKey999'
  const plugin = loadPlugin(PLUGIN_DIR, {
    now: NOW,
    locale: 'zh-CN',
    settings: {
      accessKeyId: 'LTAI5tTestKeyId',
      accountLabel: '阿里云百炼',
      refreshInterval: '15m',
      showVouchers: true,
    },
    secrets: {
      accessKeySecret: secret,
    },
    fetch: (req) => {
      assert.equal(req.url, 'https://business.aliyuncs.com/')
      assert.equal(req.method, 'POST')
      assert.equal(req.headers['x-acs-version'], '2017-12-14')
      assert.equal(req.headers['x-acs-content-sha256'], EMPTY_SHA256)
      assert.ok(req.headers.authorization.startsWith('ACS3-HMAC-SHA256 Credential=LTAI5tTestKeyId,'))
      assert.equal(req.headers.authorization.includes(secret), false)

      if (req.headers['x-acs-action'] === 'QueryAccountBalance') {
        return {
          status: 200,
          body: JSON.stringify({
            Success: true,
            Code: '200',
            Data: {
              AvailableAmount: '238.90',
              AvailableCashAmount: '200.00',
              CreditAmount: '38.90',
              Currency: 'CNY',
            },
          }),
        }
      }
      if (req.headers['x-acs-action'] === 'QueryCashCoupons') {
        return {
          status: 200,
          body: JSON.stringify({
            Success: true,
            Code: '200',
            Data: {
              CashCoupon: [
                {
                  CashCouponId: 'cp-1',
                  CashCouponNo: 'VOUCHER-001',
                  Balance: '150.00',
                  NominalValue: '200.00',
                  Status: 'Available',
                  ExpiryTime: '2027-06-30T15:59:59Z',
                  ApplicableProducts: '大模型服务平台百炼',
                },
                {
                  CashCouponId: 'cp-2',
                  CashCouponNo: 'VOUCHER-OLD',
                  Balance: '0.00',
                  NominalValue: '50.00',
                  Status: 'Expired',
                  ExpiryTime: '2026-01-01T00:00:00Z',
                },
              ],
            },
          }),
        }
      }
      return { status: 400, body: '{}' }
    },
  })

  // 1. Native Plan quota source hook
  const quota = await plugin.hook('quota.read', { reason: 'open', force: true, now: NOW })
  assert.equal(quota.version, 1)
  assert.equal(quota.cards.length, 1)
  assert.equal(quota.cards[0].brand, 'qwen')
  assert.equal(quota.cards[0].limits.length, 1)
  assert.equal(quota.cards[0].limits[0].label, '代金券')
  assert.equal(quota.cards[0].limits[0].usedPercent, 25)
  assert.deepEqual(quota.cards[0].limits[0].amount, { used: 50, total: 200, unit: 'CNY' })
  assert.equal(quota.cards[0].balances.length, 4)
  assert.equal(quota.cards[0].balances[0].amount, 238.9)
  assert.equal(quota.cards[0].balances[1].amount, 150)
  assert.equal(quota.cards[0].balances[2].amount, 200)
  assert.equal(quota.cards[0].balances[3].amount, 38.9)

  // 2. Sidebar page uses cached result immediately without extra fetch
  const reqsBefore = plugin.requests.length
  const pageZh = await plugin.hook('view.data', { view: 'balance-page', params: {}, locale: 'zh-CN' })
  assert.equal(plugin.requests.length, reqsBefore, 'should serve fresh cache immediately')
  const statsBlock = pageZh.blocks.find((b) => b.type === 'stats')
  assert.equal(statsBlock.items[0].value, '¥238.90')
  assert.equal(statsBlock.items[1].value, '¥150.00')
  assert.ok(pageZh.blocks.some((b) => b.type === 'table' && b.id === 'vouchers-active'))
  assert.ok(pageZh.blocks.some((b) => b.type === 'disclosure' && b.id === 'vouchers-inactive'))

  // 3. English locale renders cleanly
  const pageEn = await plugin.hook('view.data', { view: 'balance-page', params: {}, locale: 'en' })
  const statsEn = pageEn.blocks.find((b) => b.type === 'stats')
  assert.equal(statsEn.items[0].label, 'Available amount')
  assert.equal(statsEn.items[1].label, 'Voucher balance')

  // 4. Search action refreshes quota without opening a sidebar view
  const actionRes = await plugin.hook('action.run', { action: 'refresh-balance', locale: 'zh-CN' })
  assert.equal(actionRes.notice, '已刷新阿里云余额')
  assert.equal(quota.cards[0].tier, '1 张有效券')

  // 5. Never leaks secret anywhere in storage or logs
  assert.equal(JSON.stringify([...plugin.storage.entries()]).includes(secret), false)
  assert.equal(JSON.stringify(plugin.logs).includes(secret), false)
})

test('isolates partial failure when QueryCashCoupons lacks RAM permission', async () => {
  const secret = 'SecretNeverLeaked888'
  const plugin = loadPlugin(PLUGIN_DIR, {
    now: NOW,
    locale: 'zh-CN',
    settings: { accessKeyId: 'LTAI5tPartialKey' },
    secrets: { accessKeySecret: secret },
    fetch: (req) => {
      if (req.headers['x-acs-action'] === 'QueryAccountBalance') {
        return {
          status: 200,
          body: JSON.stringify({
            Success: true,
            Code: '200',
            Data: { AvailableAmount: '99.50', AvailableCashAmount: '99.50', CreditAmount: '0', Currency: 'CNY' },
          }),
        }
      }
      return {
        status: 403,
        body: JSON.stringify({
          Success: false,
          Code: 'NotAuthorized',
          Message: `Missing bss:DescribeCoupons (${secret})`,
        }),
      }
    },
  })

  const page = await plugin.hook('view.data', { view: 'balance-page', params: {}, locale: 'zh-CN' })
  const stats = page.blocks.find((b) => b.type === 'stats')
  const warning = page.blocks.find((b) => b.type === 'notice' && b.tone === 'warning')
  assert.equal(stats.items[0].value, '¥99.50')
  assert.ok(warning && warning.text.includes('NotAuthorized'))
  assert.equal(JSON.stringify(page).includes(secret), false)
})
