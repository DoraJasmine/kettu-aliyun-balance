// Built from src/ for Kettu plugin sandbox (unminified, readable).

"use strict";
var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/signer.ts
var EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
var ACS3_ALGORITHM = "ACS3-HMAC-SHA256";
var ACS3_SIGNED_HEADERS = "host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version";
function percentEncode(value) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}
__name(percentEncode, "percentEncode");
function formatUtcIsoDate(ms) {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}
__name(formatUtcIsoDate, "formatUtcIsoDate");
function buildCanonicalQuery(params) {
  if (!params) return "";
  const entries = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === void 0) continue;
    entries.push([percentEncode(k), percentEncode(String(v))]);
  }
  entries.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
  return entries.map(([k, v]) => `${k}=${v}`).join("&");
}
__name(buildCanonicalQuery, "buildCanonicalQuery");
function createKettuCrypto() {
  return {
    async sha256Hex(data) {
      const res = await kettu.call("crypto.sha256", { data });
      return res.hex;
    },
    async hmacSha256Hex(key, data) {
      const res = await kettu.call("crypto.hmacSha256", { key, data });
      return res.hex;
    },
    async randomNonceHex() {
      return kettu.call("random.bytes", 16);
    }
  };
}
__name(createKettuCrypto, "createKettuCrypto");
async function buildSignedRequest(input) {
  const crypto = input.crypto ?? createKettuCrypto();
  const method = input.method ?? "POST";
  const canonicalUri = input.canonicalUri ?? "/";
  const host = input.host.trim().toLowerCase();
  const body = input.body ?? "";
  const date = input.date ?? formatUtcIsoDate(Date.now());
  const nonce = input.nonce ?? await crypto.randomNonceHex();
  const payloadHash = body.length === 0 ? EMPTY_SHA256 : await crypto.sha256Hex(body);
  const canonicalQuery = buildCanonicalQuery(input.params);
  const signedHeadersMap = {
    host,
    "x-acs-action": input.action.trim(),
    "x-acs-content-sha256": payloadHash,
    "x-acs-date": date,
    "x-acs-signature-nonce": nonce,
    "x-acs-version": input.version.trim()
  };
  const canonicalHeaders = `host:${signedHeadersMap.host}
x-acs-action:${signedHeadersMap["x-acs-action"]}
x-acs-content-sha256:${signedHeadersMap["x-acs-content-sha256"]}
x-acs-date:${signedHeadersMap["x-acs-date"]}
x-acs-signature-nonce:${signedHeadersMap["x-acs-signature-nonce"]}
x-acs-version:${signedHeadersMap["x-acs-version"]}
`;
  const canonicalRequest = `${method}
${canonicalUri}
${canonicalQuery}
${canonicalHeaders}
${ACS3_SIGNED_HEADERS}
${payloadHash}`;
  const hashedCanonicalRequest = await crypto.sha256Hex(canonicalRequest);
  const stringToSign = `${ACS3_ALGORITHM}
${hashedCanonicalRequest}`;
  const signature = await crypto.hmacSha256Hex(input.accessKeySecret, stringToSign);
  const authorization = `${ACS3_ALGORITHM} Credential=${input.accessKeyId},SignedHeaders=${ACS3_SIGNED_HEADERS},Signature=${signature}`;
  const url = canonicalQuery ? `https://${host}${canonicalUri}?${canonicalQuery}` : `https://${host}${canonicalUri}`;
  const headers = {
    "x-acs-action": signedHeadersMap["x-acs-action"],
    "x-acs-version": signedHeadersMap["x-acs-version"],
    "x-acs-date": signedHeadersMap["x-acs-date"],
    "x-acs-signature-nonce": signedHeadersMap["x-acs-signature-nonce"],
    "x-acs-content-sha256": signedHeadersMap["x-acs-content-sha256"],
    authorization,
    accept: "application/json"
  };
  return {
    url,
    method,
    headers,
    signedHeadersMap,
    canonicalQuery,
    canonicalRequest,
    hashedCanonicalRequest,
    stringToSign,
    signature,
    authorization
  };
}
__name(buildSignedRequest, "buildSignedRequest");

// src/bss-client.ts
var BSS_HOST = "business.aliyuncs.com";
var BSS_VERSION = "2017-12-14";
function redactSecret(text, secret) {
  if (!secret || secret.length < 4) return text;
  return text.split(secret).join("***");
}
__name(redactSecret, "redactSecret");
function parseAmount(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/,/g, "").trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}
__name(parseAmount, "parseAmount");
function sumAmountsCents(values) {
  let cents = 0;
  for (const v of values) {
    if (Number.isFinite(v)) cents += Math.round(v * 100);
  }
  return cents / 100;
}
__name(sumAmountsCents, "sumAmountsCents");
function translateAliyunError(err, isZh2) {
  const code = err.code.trim();
  if (code === "NotAuthorized" || code === "NoPermission" || code.includes("Forbidden")) {
    return isZh2 ? `RAM \u6743\u9650\u4E0D\u8DB3\uFF08${code}\uFF09\uFF1A\u8BF7\u786E\u8BA4\u5B50\u7528\u6237\u5DF2\u6388\u4E88 bss:DescribeAcccount \u4E0E bss:DescribeCoupons \u6743\u9650\u3002` : `Insufficient RAM permissions (${code}): grant bss:DescribeAcccount and bss:DescribeCoupons.`;
  }
  if (code === "InvalidAccessKeyId.NotFound" || code === "InvalidAccessKeyId") {
    return isZh2 ? `AccessKey ID \u65E0\u6548\u6216\u4E0D\u5B58\u5728\uFF08${code}\uFF09\uFF0C\u8BF7\u68C0\u67E5\u63D2\u4EF6\u8BBE\u7F6E\u3002` : `AccessKey ID not found (${code}). Check plugin settings.`;
  }
  if (code === "SignatureDoesNotMatch" || code === "InvalidAccessKeySecret") {
    return isZh2 ? `\u7B7E\u540D\u6821\u9A8C\u5931\u8D25\uFF08${code}\uFF09\uFF0C\u8BF7\u68C0\u67E5 AccessKey Secret \u662F\u5426\u586B\u5199\u6B63\u786E\u3002` : `Signature mismatch (${code}). Verify your AccessKey Secret.`;
  }
  if (code === "AuthSiteFail") {
    return isZh2 ? `\u8D26\u53F7\u7AD9\u70B9\u4E0D\u5339\u914D\uFF08${code}\uFF09\uFF1A\u5F53\u524D\u4EC5\u652F\u6301\u4E2D\u56FD\u7AD9 business.aliyuncs.com\u3002` : `Account site mismatch (${code}): endpoint is business.aliyuncs.com.`;
  }
  if (code === "Throttling" || code === "Throttling.User") {
    return isZh2 ? `\u8BF7\u6C42\u8FC7\u4E8E\u9891\u7E41\uFF08${code}\uFF09\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5\u3002` : `Rate limited by Alibaba Cloud (${code}). Retry shortly.`;
  }
  if (code === "InvalidJson") {
    return isZh2 ? "\u963F\u91CC\u4E91\u63A5\u53E3\u8FD4\u56DE\u4E86\u65E0\u6CD5\u8BC6\u522B\u7684\u975E JSON \u54CD\u5E94\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002" : "Alibaba Cloud returned an unrecognized non-JSON response.";
  }
  const msg = err.message ? `\uFF1A${err.message}` : "";
  return `${code}${msg}`;
}
__name(translateAliyunError, "translateAliyunError");
function parseBssEnvelope(body, httpStatus, secret) {
  let parsed;
  try {
    const raw = JSON.parse(body);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return {
        ok: false,
        error: {
          code: "InvalidJson",
          message: "Response root is not a JSON object",
          requestId: null,
          httpStatus
        }
      };
    }
    parsed = raw;
  } catch {
    return {
      ok: false,
      error: {
        code: "InvalidJson",
        message: redactSecret(body.slice(0, 160), secret),
        requestId: null,
        httpStatus
      }
    };
  }
  const requestId = typeof parsed.RequestId === "string" ? parsed.RequestId : null;
  const code = typeof parsed.Code === "string" ? parsed.Code : `HTTP_${httpStatus}`;
  const message = typeof parsed.Message === "string" ? redactSecret(parsed.Message, secret).slice(0, 240) : "";
  if (parsed.Success !== true) {
    return {
      ok: false,
      error: {
        code,
        message: message || `HTTP ${httpStatus}`,
        requestId,
        httpStatus
      }
    };
  }
  const data = parsed.Data && typeof parsed.Data === "object" && !Array.isArray(parsed.Data) ? parsed.Data : {};
  return { ok: true, data };
}
__name(parseBssEnvelope, "parseBssEnvelope");
function parseAccountBalanceData(data) {
  return {
    availableAmount: parseAmount(data.AvailableAmount) ?? 0,
    availableCashAmount: parseAmount(data.AvailableCashAmount) ?? 0,
    creditAmount: parseAmount(data.CreditAmount) ?? 0,
    mybankCreditAmount: parseAmount(data.MybankCreditAmount) ?? 0,
    quotaLimit: parseAmount(data.QuotaLimit),
    currency: typeof data.Currency === "string" && data.Currency.trim() ? data.Currency.trim() : "CNY"
  };
}
__name(parseAccountBalanceData, "parseAccountBalanceData");
function cleanOptionalText(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}
__name(cleanOptionalText, "cleanOptionalText");
function parseCashCouponsData(data) {
  const rawList = Array.isArray(data.CashCoupon) ? data.CashCoupon : [];
  const vouchers = [];
  const availableBalances = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const item = rawList[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item;
    const balance = parseAmount(obj.Balance) ?? 0;
    const nominalValue = parseAmount(obj.NominalValue) ?? balance;
    const status = cleanOptionalText(obj.Status) ?? "Unknown";
    const id = cleanOptionalText(obj.CashCouponId) ?? cleanOptionalText(obj.CashCouponNo) ?? `coupon_${i + 1}`;
    const couponNo = cleanOptionalText(obj.CashCouponNo) ?? id;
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
      description: cleanOptionalText(obj.Description)
    });
    if (status === "Available") {
      availableBalances.push(balance);
    }
  }
  vouchers.sort((a, b) => {
    const aAvail = a.status === "Available" ? 0 : 1;
    const bAvail = b.status === "Available" ? 0 : 1;
    if (aAvail !== bAvail) return aAvail - bAvail;
    const aExp = a.expiryTime ?? "9999-12-31T23:59:59Z";
    const bExp = b.expiryTime ?? "9999-12-31T23:59:59Z";
    return aExp.localeCompare(bExp);
  });
  return {
    vouchers,
    voucherTotal: sumAmountsCents(availableBalances),
    availableVoucherCount: availableBalances.length
  };
}
__name(parseCashCouponsData, "parseCashCouponsData");
async function callBssAction(options) {
  try {
    const signed = await buildSignedRequest({
      accessKeyId: options.accessKeyId,
      accessKeySecret: options.accessKeySecret,
      action: options.action,
      version: BSS_VERSION,
      host: BSS_HOST,
      method: "POST",
      params: options.params,
      crypto: options.crypto
    });
    const res = await kettu.call("network.fetch", signed.url, {
      method: signed.method,
      headers: signed.headers,
      timeoutMs: options.timeoutMs ?? 8e3
    });
    return parseBssEnvelope(res.body, res.status, options.accessKeySecret);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error: {
        code: "NetworkError",
        message: redactSecret(rawMsg, options.accessKeySecret).slice(0, 240),
        requestId: null,
        httpStatus: null
      }
    };
  }
}
__name(callBssAction, "callBssAction");
async function fetchBssSnapshot(options) {
  const fetchedAt = options.now ?? Date.now();
  const [balanceRes, voucherRes] = await Promise.all([
    callBssAction({
      accessKeyId: options.accessKeyId,
      accessKeySecret: options.accessKeySecret,
      action: "QueryAccountBalance",
      timeoutMs: options.timeoutMs
    }),
    callBssAction({
      accessKeyId: options.accessKeyId,
      accessKeySecret: options.accessKeySecret,
      action: "QueryCashCoupons",
      timeoutMs: options.timeoutMs
    })
  ]);
  const balance = balanceRes.ok ? parseAccountBalanceData(balanceRes.data) : null;
  const balanceError = balanceRes.ok ? null : balanceRes.error;
  const parsedVouchers = voucherRes.ok ? parseCashCouponsData(voucherRes.data) : { vouchers: [], voucherTotal: 0, availableVoucherCount: 0 };
  const voucherError = voucherRes.ok ? null : voucherRes.error;
  return {
    fetchedAt,
    balance,
    balanceError,
    vouchers: parsedVouchers.vouchers,
    voucherTotal: parsedVouchers.voucherTotal,
    availableVoucherCount: parsedVouchers.availableVoucherCount,
    voucherError
  };
}
__name(fetchBssSnapshot, "fetchBssSnapshot");

// src/views.ts
var RAM_POLICY_JSON = `{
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
}`;
function isZh(locale) {
  return typeof locale === "string" && locale.toLowerCase().startsWith("zh");
}
__name(isZh, "isZh");
function currencySymbol(currency) {
  const code = currency.toUpperCase();
  if (code === "CNY" || code === "RMB") return "\xA5";
  if (code === "USD") return "$";
  if (code === "JPY") return "\xA5";
  return `${code} `;
}
__name(currencySymbol, "currencySymbol");
function formatMoney(amount, currency) {
  const sym = currencySymbol(currency);
  return `${sym}${amount.toFixed(2)}`;
}
__name(formatMoney, "formatMoney");
function formatIsoDateShort(iso) {
  if (!iso) return "\u2014";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 10);
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
__name(formatIsoDateShort, "formatIsoDateShort");
function formatLocalTime(ms) {
  const d = new Date(ms);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const h = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${m}-${day} ${h}:${min}`;
}
__name(formatLocalTime, "formatLocalTime");
function voucherStatusCell(status, zh) {
  if (status === "Available") return { value: zh ? "\u6709\u6548" : "Available", tone: "success" };
  if (status === "Expired") return { value: zh ? "\u5DF2\u8FC7\u671F" : "Expired", tone: "neutral" };
  if (status === "Cancelled") return { value: zh ? "\u5DF2\u4F5C\u5E9F" : "Cancelled", tone: "danger" };
  return { value: status, tone: "warning" };
}
__name(voucherStatusCell, "voucherStatusCell");
function buildVoucherTable(id, title, items, currency, zh) {
  return {
    type: "table",
    id,
    title,
    columns: [
      { key: "coupon", label: zh ? "\u4EE3\u91D1\u5238" : "Voucher" },
      { key: "balance", label: zh ? "\u5269\u4F59 / \u9762\u989D" : "Balance / Face", align: "end" },
      { key: "status", label: zh ? "\u72B6\u6001" : "Status" },
      { key: "expiry", label: zh ? "\u5230\u671F\u65F6\u95F4" : "Expires", align: "end" },
      { key: "scope", label: zh ? "\u9002\u7528\u8303\u56F4" : "Applicable to" }
    ],
    rows: items.slice(0, 100).map((v) => {
      const scope = v.applicableProducts || v.applicableScenarios || v.description || "\u2014";
      return {
        id: v.id,
        cells: {
          coupon: {
            value: v.couponNo,
            note: v.description && v.description !== scope ? v.description.slice(0, 80) : void 0
          },
          balance: {
            value: formatMoney(v.balance, currency),
            note: `${zh ? "\u9762\u989D " : "of "}${formatMoney(v.nominalValue, currency)}`
          },
          status: voucherStatusCell(v.status, zh),
          expiry: formatIsoDateShort(v.expiryTime),
          scope: scope.length > 60 ? `${scope.slice(0, 57)}\u2026` : scope
        }
      };
    })
  };
}
__name(buildVoucherTable, "buildVoucherTable");
function buildSidebarPage(options) {
  const zh = isZh(options.locale);
  const title = options.config.accountLabel || (zh ? "\u963F\u91CC\u4E91\u767E\u70BC\u4F59\u989D" : "Aliyun Bailian Balance");
  if (!options.configured) {
    return {
      blocks: [
        {
          type: "empty",
          icon: "lock",
          title: zh ? "\u5C1A\u672A\u914D\u7F6E\u963F\u91CC\u4E91 AccessKey" : "Alibaba Cloud AccessKey not configured",
          description: zh ? "\u8BF7\u5728\u4E0B\u65B9\u8BBE\u7F6E\u4E2D\u586B\u5165\u53EA\u8BFB RAM \u5B50\u7528\u6237\u7684 AccessKey ID \u4E0E Secret\u3002\u4FDD\u5B58\u540E\u4F1A\u81EA\u52A8\u5237\u65B0\uFF0C\u5E76\u5728\u300C\u7528\u91CF \u2192 \u5957\u9910\u914D\u989D\u300D\u5C55\u793A\u4F59\u989D\u4E0E\u4EE3\u91D1\u5238\u8FDB\u5EA6\u6761\u3002" : "Enter a read-only RAM user AccessKey ID and Secret in the settings below. Balances and voucher progress bars will appear automatically in Usage \u2192 Plan quota."
        },
        {
          type: "disclosure",
          id: "ram-policy-guide",
          title: zh ? "\u5FEB\u901F\u914D\u7F6E\u6307\u5F15\uFF084 \u6B65\u5B8C\u6210\uFF0C\u542B\u6700\u5C0F\u53EA\u8BFB\u7B56\u7565\uFF09" : "Quick Setup Guide (4 steps + minimal read-only RAM policy)",
          open: true,
          blocks: [
            {
              type: "text",
              text: zh ? [
                "1. **\u521B\u5EFA\u6700\u5C0F\u7B56\u7565**\uFF08\u6216\u8DF3\u8FC7\u6B64\u6B65\uFF0C\u7B2C 3 \u6B65\u76F4\u63A5\u9009\u7CFB\u7EDF\u7B56\u7565 `AliyunBSSReadOnlyAccess`\uFF09\uFF1A\u524D\u5F80 [RAM \u6743\u9650\u7B56\u7565](https://ram.console.aliyun.com/policies) \u2192 \u521B\u5EFA\u6743\u9650\u7B56\u7565 \u2192 \u811A\u672C\u7F16\u8F91\uFF0C\u7C98\u8D34\u4E0B\u65B9 JSON\uFF08\u6CE8\u610F `DescribeAcccount` \u6709\u4E09\u4E2A `c`\uFF09\u3002",
                "2. **\u65B0\u5EFA RAM \u5B50\u7528\u6237**\uFF1A\u524D\u5F80 [RAM \u7528\u6237](https://ram.console.aliyun.com/users) \u2192 \u521B\u5EFA\u7528\u6237 \u2192 **\u4EC5\u52FE\u9009\u300C\u4F7F\u7528\u6C38\u4E45 AccessKey \u8BBF\u95EE\u300D**\uFF0C\u590D\u5236 `AccessKey ID` \u4E0E `AccessKey Secret`\u3002",
                "3. **\u7ED1\u5B9A\u6743\u9650**\uFF1A\u5728\u7528\u6237\u5217\u8868\u70B9\u300C\u6DFB\u52A0\u6743\u9650\u300D\uFF0C\u6388\u6743\u521A\u5EFA\u7684\u53EA\u8BFB\u7B56\u7565\u6216 `AliyunBSSReadOnlyAccess`\u3002",
                "4. **\u586B\u5165\u672C\u9875\u8BBE\u7F6E**\uFF1A\u5728\u4E0B\u65B9\u586B\u5165 AccessKey ID \u4E0E Secret \u4FDD\u5B58\u5373\u53EF\uFF0C\u51ED\u636E\u4EC5\u5B58\u4E8E\u672C\u673A Kettu \u94A5\u5319\u4E32\u3002"
              ].join("\n") : [
                "1. **Create a read-only policy** (or skip and attach `AliyunBSSReadOnlyAccess` in step 3): open [RAM Policies](https://ram.console.aliyun.com/policies) \u2192 Create Policy \u2192 JSON tab, and paste the snippet below (note `DescribeAcccount` has three `c`s).",
                "2. **Create a RAM user**: open [RAM Users](https://ram.console.aliyun.com/users) \u2192 Create User \u2192 check **only permanent AccessKey access**, then copy the AccessKey ID and Secret.",
                "3. **Attach policy**: click Add Permissions on the new user and assign your custom policy or `AliyunBSSReadOnlyAccess`.",
                "4. **Paste below**: enter your AccessKey ID and Secret in the settings below. Secrets stay in Kettu\u2019s local keychain and only sign HTTPS calls to `business.aliyuncs.com`."
              ].join("\n")
            },
            {
              type: "code",
              language: "json",
              title: "ram-readonly-policy.json",
              code: RAM_POLICY_JSON
            }
          ]
        }
      ]
    };
  }
  if (!options.snapshot) {
    return {
      blocks: [
        {
          type: "heading",
          level: 1,
          text: title,
          icon: "chart",
          description: zh ? "\u6B63\u5728\u4ECE\u963F\u91CC\u4E91\u8D39\u7528\u4E2D\u5FC3\u8BFB\u53D6\u4F59\u989D\u4E0E\u4EE3\u91D1\u5238\u2026" : "Fetching account balance and vouchers from Alibaba Cloud\u2026"
        }
      ],
      actions: [
        {
          id: "refresh",
          label: zh ? "\u7ACB\u5373\u5237\u65B0" : "Refresh now",
          icon: "reload",
          primary: true
        }
      ]
    };
  }
  const snap = options.snapshot;
  const currency = snap.balance?.currency ?? "CNY";
  const blocks = [
    {
      type: "heading",
      level: 1,
      text: title,
      icon: "chart",
      description: zh ? `\u963F\u91CC\u4E91\u8D26\u53F7\u7EA7\u4F59\u989D\uFF08\u767E\u70BC\u4E0E\u8D39\u7528\u4E2D\u5FC3\u5171\u4EAB\uFF09\xB7 \u66F4\u65B0\u4E8E ${formatLocalTime(snap.fetchedAt)}` : `Alibaba Cloud account-level balance (shared with Model Studio) \xB7 Updated ${formatLocalTime(snap.fetchedAt)}`
    }
  ];
  if (snap.balanceError) {
    blocks.push({
      type: "notice",
      tone: "danger",
      title: zh ? "\u8D26\u6237\u4F59\u989D\u67E5\u8BE2\u5931\u8D25" : "Failed to fetch account balance",
      text: translateAliyunError(snap.balanceError, zh),
      actions: [{ id: "refresh", label: zh ? "\u91CD\u8BD5" : "Retry", icon: "reload" }]
    });
  }
  const statItems = [];
  if (snap.balance) {
    statItems.push({
      label: zh ? "\u53EF\u7528\u989D\u5EA6" : "Available amount",
      value: formatMoney(snap.balance.availableAmount, currency),
      note: snap.balance.availableAmount < 0 ? zh ? "\u5F53\u524D\u5DF2\u6B20\u8D39\uFF0C\u767E\u70BC\u8C03\u7528\u53EF\u80FD\u53D7\u9650" : "Negative balance; Model Studio calls may be restricted" : zh ? "\u4E0D\u542B\u4EE3\u91D1\u5238\u4F59\u989D" : "Excludes cash vouchers",
      change: snap.balance.availableAmount < 0 ? { text: zh ? "\u6B20\u8D39" : "Overdue", tone: "danger" } : void 0
    });
  }
  if (!snap.voucherError) {
    statItems.push({
      label: zh ? "\u4EE3\u91D1\u5238\u4F59\u989D" : "Voucher balance",
      value: formatMoney(snap.voucherTotal, currency),
      note: zh ? `${snap.availableVoucherCount} \u5F20\u6709\u6548\u4EE3\u91D1\u5238` : `${snap.availableVoucherCount} active voucher${snap.availableVoucherCount === 1 ? "" : "s"}`
    });
  }
  if (snap.balance) {
    statItems.push(
      {
        label: zh ? "\u73B0\u91D1\u4F59\u989D" : "Cash balance",
        value: formatMoney(snap.balance.availableCashAmount, currency)
      },
      {
        label: zh ? "\u4FE1\u63A7\u989D\u5EA6" : "Credit amount",
        value: formatMoney(snap.balance.creditAmount, currency)
      }
    );
  }
  if (statItems.length > 0) {
    blocks.push({ type: "stats", id: "balance-stats", items: statItems });
  }
  if (options.config.showVouchers) {
    if (snap.voucherError) {
      blocks.push({
        type: "notice",
        tone: "warning",
        title: zh ? "\u4EE3\u91D1\u5238\u67E5\u8BE2\u5931\u8D25" : "Failed to fetch cash vouchers",
        text: translateAliyunError(snap.voucherError, zh)
      });
    } else {
      const available = snap.vouchers.filter((v) => v.status === "Available");
      const inactive = snap.vouchers.filter((v) => v.status !== "Available");
      if (available.length > 0) {
        blocks.push(
          buildVoucherTable(
            "vouchers-active",
            zh ? `\u6709\u6548\u4EE3\u91D1\u5238 (${available.length})` : `Active Vouchers (${available.length})`,
            available,
            currency,
            zh
          )
        );
      } else {
        blocks.push({
          type: "empty",
          icon: "tag",
          title: zh ? "\u6682\u65E0\u6709\u6548\u4EE3\u91D1\u5238" : "No active cash vouchers",
          description: zh ? "\u5F53\u524D\u963F\u91CC\u4E91\u8D26\u53F7\u4E0B\u6CA1\u6709\u53EF\u7528\u4EE3\u91D1\u5238\u3002\u6CE8\uFF1A\u767E\u70BC\u5404\u6A21\u578B\u7684\u514D\u8D39 Token \u989D\u5EA6\u4E0D\u5728\u6B64\u63A5\u53E3\u8303\u56F4\u5185\u3002" : "No available cash vouchers on this account. Note: Model Studio free token grants are not exposed via BssOpenApi."
        });
      }
      if (inactive.length > 0) {
        blocks.push({
          type: "disclosure",
          id: "vouchers-inactive",
          title: zh ? "\u5DF2\u8FC7\u671F / \u5DF2\u4F5C\u5E9F\u4EE3\u91D1\u5238" : "Expired / Cancelled Vouchers",
          note: String(inactive.length),
          open: false,
          blocks: [
            buildVoucherTable(
              "vouchers-inactive-table",
              zh ? "\u5386\u53F2\u4EE3\u91D1\u5238" : "Historical Vouchers",
              inactive,
              currency,
              zh
            )
          ]
        });
      }
    }
  }
  blocks.push({
    type: "disclosure",
    id: "usage-tips",
    title: zh ? "\u4F7F\u7528\u8BF4\u660E\u4E0E\u6743\u9650\u63D0\u793A" : "Tips & Permissions",
    open: false,
    blocks: [
      {
        type: "text",
        muted: true,
        text: zh ? [
          "- \u4F59\u989D\u4E0E\u4EE3\u91D1\u5238\u5361\u7247\u5DF2\u81EA\u52A8\u6302\u8F7D\u5230 **\u7528\u91CF \u2192 \u5957\u9910\u914D\u989D**\uFF1B\u60AC\u505C\u4EE3\u91D1\u5238\u8FDB\u5EA6\u6761\u53EF\u67E5\u770B\u7CBE\u786E `\u5DF2\u7528 / \u9762\u989D`\u3002",
          "- \u6570\u636E\u6765\u81EA\u963F\u91CC\u4E91\u8D39\u7528\u4E2D\u5FC3\u8D26\u53F7\u7EA7\u63A5\u53E3\uFF08`QueryAccountBalance` / `QueryCashCoupons`\uFF09\uFF0C\u4E0D\u542B\u5404\u6A21\u578B\u514D\u8D39 Token \u8D60\u9001\u989D\u5EA6\u3002",
          "- \u4EC5\u5411 `https://business.aliyuncs.com/` \u53D1\u9001\u53EA\u8BFB\u7B7E\u540D\u8BF7\u6C42\uFF0CAccessKey Secret \u4EC5\u4FDD\u5B58\u5728\u672C\u673A Kettu \u94A5\u5319\u4E32\u3002"
        ].join("\n") : [
          "- Balance and voucher progress bars appear automatically in **Usage \u2192 Plan quota**; hover a voucher bar to inspect exact `used / face value`.",
          "- Figures come from Alibaba Cloud account-level BssOpenApi (`QueryAccountBalance` / `QueryCashCoupons`) and exclude per-model free token grants.",
          "- Only signed read-only HTTPS requests are sent to `https://business.aliyuncs.com/`; your AccessKey Secret stays in Kettu\u2019s local keychain."
        ].join("\n")
      }
    ]
  });
  return {
    blocks,
    actions: [
      {
        id: "refresh",
        label: zh ? "\u5237\u65B0\u4F59\u989D" : "Refresh",
        icon: "reload",
        primary: true
      }
    ]
  };
}
__name(buildSidebarPage, "buildSidebarPage");
function buildExternalQuotaResponse(options) {
  const zh = isZh(options.locale);
  const title = options.config.accountLabel || (zh ? "\u963F\u91CC\u4E91\u767E\u70BC" : "Aliyun Bailian");
  const intervalSec = options.config.refreshInterval === "5m" ? 300 : options.config.refreshInterval === "60m" ? 3600 : 900;
  if (!options.configured) {
    return {
      version: 1,
      nextRefreshSeconds: intervalSec,
      cards: []
    };
  }
  const snap = options.snapshot;
  if (!snap) {
    return {
      version: 1,
      nextRefreshSeconds: 60,
      cards: []
    };
  }
  const currency = snap.balance?.currency ?? "CNY";
  const observedAt = snap.fetchedAt || options.now;
  const balances = [];
  const limits = [];
  if (snap.balance) {
    balances.push({
      label: zh ? "\u53EF\u7528\u989D\u5EA6" : "Available",
      amount: snap.balance.availableAmount,
      currency
    });
  }
  if (!snap.voucherError) {
    balances.push({
      label: zh ? "\u4EE3\u91D1\u5238\u4F59\u989D" : "Vouchers",
      amount: snap.voucherTotal,
      currency
    });
  }
  if (snap.balance) {
    balances.push(
      {
        label: zh ? "\u73B0\u91D1\u4F59\u989D" : "Cash",
        amount: snap.balance.availableCashAmount,
        currency
      },
      {
        label: zh ? "\u4FE1\u63A7\u989D\u5EA6" : "Credit",
        amount: snap.balance.creditAmount,
        currency
      }
    );
  }
  if (options.config.showVouchers && !snap.voucherError) {
    const activeVouchers = snap.vouchers.filter(
      (v) => v.status === "Available" && v.nominalValue > 0
    );
    activeVouchers.slice(0, 16).forEach((v, idx) => {
      const usedCents = Math.max(
        0,
        Math.round(v.nominalValue * 100) - Math.round(v.balance * 100)
      );
      const used = usedCents / 100;
      const usedPercent = Math.min(
        100,
        Math.max(0, Math.round(used / v.nominalValue * 1e4) / 100)
      );
      const state = v.balance <= 0 || usedPercent >= 100 ? "reached" : usedPercent >= 85 ? "warning" : "ok";
      const label = activeVouchers.length === 1 ? zh ? "\u4EE3\u91D1\u5238" : "Voucher" : zh ? `\u4EE3\u91D1\u5238 #${idx + 1}` : `Voucher #${idx + 1}`;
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
          unit: currency
        }
      });
    });
  }
  const hardError = snap.balanceError && snap.voucherError ? translateAliyunError(snap.balanceError, zh) : null;
  const tier = !snap.voucherError && snap.availableVoucherCount > 0 ? zh ? `${snap.availableVoucherCount} \u5F20\u6709\u6548\u5238` : `${snap.availableVoucherCount} active voucher${snap.availableVoucherCount === 1 ? "" : "s"}` : null;
  return {
    version: 1,
    nextRefreshSeconds: intervalSec,
    cards: [
      {
        id: "aliyun-bailian-account",
        title,
        brand: "qwen",
        tier,
        limits,
        balances,
        state: hardError ? "error" : "ready",
        error: hardError,
        observedAt
      }
    ]
  };
}
__name(buildExternalQuotaResponse, "buildExternalQuotaResponse");

// src/index.ts
var LAST_RESULT_KEY = "lastResult";
var STALE_AFTER_MS = 6e4;
var inFlightRefresh = null;
async function readCredentials() {
  const [rawId, rawSecret] = await Promise.all([
    kettu.call("settings.get", "accessKeyId"),
    kettu.call("settings.secret", "accessKeySecret")
  ]);
  const accessKeyId = typeof rawId === "string" ? rawId.trim() : "";
  const accessKeySecret = typeof rawSecret === "string" ? rawSecret.trim() : "";
  if (!accessKeyId || !accessKeySecret) return null;
  return { accessKeyId, accessKeySecret };
}
__name(readCredentials, "readCredentials");
async function readDisplayConfig() {
  const [rawLabel, rawInterval, rawShow] = await Promise.all([
    kettu.call("settings.get", "accountLabel"),
    kettu.call("settings.get", "refreshInterval"),
    kettu.call("settings.get", "showVouchers")
  ]);
  const accountLabel = typeof rawLabel === "string" && rawLabel.trim() ? rawLabel.trim().slice(0, 80) : "\u963F\u91CC\u4E91\u767E\u70BC";
  const refreshInterval = rawInterval === "5m" || rawInterval === "60m" ? rawInterval : "15m";
  const showVouchers = typeof rawShow === "boolean" ? rawShow : true;
  return { accountLabel, refreshInterval, showVouchers };
}
__name(readDisplayConfig, "readDisplayConfig");
async function readCachedSnapshot() {
  const raw = await kettu.call("storage.get", LAST_RESULT_KEY);
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw;
    if (typeof obj.fetchedAt === "number") {
      return obj;
    }
  }
  return null;
}
__name(readCachedSnapshot, "readCachedSnapshot");
async function refreshNow(options) {
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = (async () => {
    const creds = await readCredentials();
    if (!creds) {
      await kettu.call("storage.delete", LAST_RESULT_KEY);
      await kettu.call("views.refresh");
      if (options?.notifyQuota !== false) {
        await kettu.call("quota.invalidate");
      }
      return null;
    }
    const snap = await fetchBssSnapshot({
      accessKeyId: creds.accessKeyId,
      accessKeySecret: creds.accessKeySecret,
      timeoutMs: options?.timeoutMs ?? 8e3
    });
    await kettu.call("storage.set", LAST_RESULT_KEY, snap);
    await kettu.call("views.refresh");
    if (options?.notifyQuota !== false) {
      await kettu.call("quota.invalidate");
    }
    return snap;
  })();
  try {
    return await inFlightRefresh;
  } finally {
    inFlightRefresh = null;
  }
}
__name(refreshNow, "refreshNow");
kettu.on("background.wake", async () => {
  await refreshNow({ notifyQuota: true });
});
kettu.on("settings.changed", async ({ key }) => {
  if (key === "refreshInterval") {
    const cfg = await readDisplayConfig();
    await kettu.call("background.schedule", "refresh", { every: cfg.refreshInterval });
  }
  if (key === "accessKeyId" || key === "accessKeySecret") {
    await refreshNow({ notifyQuota: true });
    return;
  }
  await kettu.call("views.refresh");
  await kettu.call("quota.invalidate");
});
kettu.on("quota.read", async ({ force, now }) => {
  const [creds, config, cached, locale] = await Promise.all([
    readCredentials(),
    readDisplayConfig(),
    readCachedSnapshot(),
    kettu.call("app.locale")
  ]);
  if (!creds) {
    return buildExternalQuotaResponse({
      locale,
      configured: false,
      snapshot: null,
      config,
      now
    });
  }
  let snap = cached;
  const stale = !snap || now - snap.fetchedAt >= STALE_AFTER_MS;
  if (force || stale) {
    snap = await refreshNow({ notifyQuota: false, timeoutMs: 7500 });
  }
  return buildExternalQuotaResponse({
    locale,
    configured: true,
    snapshot: snap,
    config,
    now
  });
});
kettu.on("view.data", async ({ view, locale }) => {
  if (view !== "balance-page") return;
  const [creds, config, cached] = await Promise.all([
    readCredentials(),
    readDisplayConfig(),
    readCachedSnapshot()
  ]);
  const configured = creds !== null;
  let snapshot = cached;
  if (configured && !snapshot) {
    snapshot = await refreshNow({ notifyQuota: true });
  } else if (configured && snapshot && Date.now() - snapshot.fetchedAt >= STALE_AFTER_MS) {
    void refreshNow({ notifyQuota: true });
  }
  return buildSidebarPage({
    locale,
    configured,
    loading: false,
    snapshot,
    config
  });
});
kettu.on("view.action", async ({ action, locale }) => {
  const zh = typeof locale === "string" && locale.toLowerCase().startsWith("zh");
  if (action === "refresh") {
    const creds = await readCredentials();
    if (!creds) {
      return {
        error: zh ? "\u8BF7\u5148\u5728\u63D2\u4EF6\u8BBE\u7F6E\u4E2D\u586B\u5199 AccessKey\u3002" : "Configure your AccessKey in plugin settings first."
      };
    }
    const snap = await refreshNow({ notifyQuota: true });
    if (snap && snap.balanceError && snap.voucherError) {
      return { error: snap.balanceError.code };
    }
    return { notice: zh ? "\u5DF2\u5237\u65B0\u963F\u91CC\u4E91\u4F59\u989D" : "Aliyun balance refreshed" };
  }
});
kettu.on("action.run", async ({ action, locale }) => {
  if (action !== "refresh-balance") return;
  const zh = typeof locale === "string" && locale.toLowerCase().startsWith("zh");
  const creds = await readCredentials();
  if (!creds) {
    return {
      error: zh ? "\u8BF7\u5148\u5728\u63D2\u4EF6\u8BBE\u7F6E\u4E2D\u586B\u5199 AccessKey\u3002" : "Configure your AccessKey in plugin settings first."
    };
  }
  await refreshNow({ notifyQuota: true });
  return { notice: zh ? "\u5DF2\u5237\u65B0\u963F\u91CC\u4E91\u4F59\u989D" : "Aliyun balance refreshed" };
});
