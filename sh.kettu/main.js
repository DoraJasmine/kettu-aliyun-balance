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
    return isZh2 ? `RAM 权限不足（${code}）：请确认子用户已授予 bss:DescribeAcccount 与 bss:DescribeCoupons 权限。` : `Insufficient RAM permissions (${code}): grant bss:DescribeAcccount and bss:DescribeCoupons.`;
  }
  if (code === "InvalidAccessKeyId.NotFound" || code === "InvalidAccessKeyId") {
    return isZh2 ? `AccessKey ID 无效或不存在（${code}），请检查插件设置。` : `AccessKey ID not found (${code}). Check plugin settings.`;
  }
  if (code === "SignatureDoesNotMatch" || code === "InvalidAccessKeySecret") {
    return isZh2 ? `签名校验失败（${code}），请检查 AccessKey Secret 是否填写正确。` : `Signature mismatch (${code}). Verify your AccessKey Secret.`;
  }
  if (code === "AuthSiteFail") {
    return isZh2 ? `账号站点不匹配（${code}）：当前仅支持中国站 business.aliyuncs.com。` : `Account site mismatch (${code}): endpoint is business.aliyuncs.com.`;
  }
  if (code === "Throttling" || code === "Throttling.User") {
    return isZh2 ? `请求过于频繁（${code}），请稍后再试。` : `Rate limited by Alibaba Cloud (${code}). Retry shortly.`;
  }
  if (code === "InvalidJson") {
    return isZh2 ? "阿里云接口返回了无法识别的非 JSON 响应，请稍后重试。" : "Alibaba Cloud returned an unrecognized non-JSON response.";
  }
  const msg = err.message ? `：${err.message}` : "";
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
  if (code === "CNY" || code === "RMB") return "¥";
  if (code === "USD") return "$";
  if (code === "JPY") return "¥";
  return `${code} `;
}
__name(currencySymbol, "currencySymbol");
function formatMoney(amount, currency) {
  const sym = currencySymbol(currency);
  return `${sym}${amount.toFixed(2)}`;
}
__name(formatMoney, "formatMoney");
function formatIsoDateShort(iso) {
  if (!iso) return "—";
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
  if (status === "Available") return { value: zh ? "有效" : "Available", tone: "success" };
  if (status === "Expired") return { value: zh ? "已过期" : "Expired", tone: "neutral" };
  if (status === "Cancelled") return { value: zh ? "已作废" : "Cancelled", tone: "danger" };
  return { value: status, tone: "warning" };
}
__name(voucherStatusCell, "voucherStatusCell");
function buildVoucherTable(id, title, items, currency, zh) {
  return {
    type: "table",
    id,
    title,
    columns: [
      { key: "coupon", label: zh ? "代金券" : "Voucher" },
      { key: "balance", label: zh ? "剩余 / 面额" : "Balance / Face", align: "end" },
      { key: "status", label: zh ? "状态" : "Status" },
      { key: "expiry", label: zh ? "到期时间" : "Expires", align: "end" },
      { key: "scope", label: zh ? "适用范围" : "Applicable to" }
    ],
    rows: items.slice(0, 100).map((v) => {
      const scope = v.applicableProducts || v.applicableScenarios || v.description || "—";
      return {
        id: v.id,
        cells: {
          coupon: {
            value: v.couponNo,
            note: v.description && v.description !== scope ? v.description.slice(0, 80) : void 0
          },
          balance: {
            value: formatMoney(v.balance, currency),
            note: `${zh ? "面额 " : "of "}${formatMoney(v.nominalValue, currency)}`
          },
          status: voucherStatusCell(v.status, zh),
          expiry: formatIsoDateShort(v.expiryTime),
          scope: scope.length > 60 ? `${scope.slice(0, 57)}…` : scope
        }
      };
    })
  };
}
__name(buildVoucherTable, "buildVoucherTable");
function buildSidebarPage(options) {
  const zh = isZh(options.locale);
  const title = options.config.accountLabel || (zh ? "阿里云百炼余额" : "Aliyun Bailian Balance");
  if (!options.configured) {
    return {
      blocks: [
        {
          type: "empty",
          icon: "lock",
          title: zh ? "尚未配置阿里云 AccessKey" : "Alibaba Cloud AccessKey not configured",
          description: zh ? "请在下方设置中填入只读 RAM 子用户的 AccessKey ID 与 Secret。保存后会自动刷新，并在「用量 → 套餐配额」展示余额与代金券进度条。" : "Enter a read-only RAM user AccessKey ID and Secret in the settings below. Balances and voucher progress bars will appear automatically in Usage → Plan quota."
        },
        {
          type: "disclosure",
          id: "ram-policy-guide",
          title: zh ? "快速配置指引（4 步完成，含最小只读策略）" : "Quick Setup Guide (4 steps + minimal read-only RAM policy)",
          open: true,
          blocks: [
            {
              type: "text",
              text: zh ? [
                "1. **创建最小策略**（或跳过此步，第 3 步直接选系统策略 `AliyunBSSReadOnlyAccess`）：前往 [RAM 权限策略](https://ram.console.aliyun.com/policies) → 创建权限策略 → 脚本编辑，粘贴下方 JSON（注意 `DescribeAcccount` 有三个 `c`）。",
                "2. **新建 RAM 子用户**：前往 [RAM 用户](https://ram.console.aliyun.com/users) → 创建用户 → **仅勾选「使用永久 AccessKey 访问」**，复制 `AccessKey ID` 与 `AccessKey Secret`。",
                "3. **绑定权限**：在用户列表点「添加权限」，授权刚建的只读策略或 `AliyunBSSReadOnlyAccess`。",
                "4. **填入本页设置**：在下方填入 AccessKey ID 与 Secret 保存即可，凭据仅存于本机 Kettu 钥匙串。"
              ].join("\n") : [
                "1. **Create a read-only policy** (or skip and attach `AliyunBSSReadOnlyAccess` in step 3): open [RAM Policies](https://ram.console.aliyun.com/policies) → Create Policy → JSON tab, and paste the snippet below (note `DescribeAcccount` has three `c`s).",
                "2. **Create a RAM user**: open [RAM Users](https://ram.console.aliyun.com/users) → Create User → check **only permanent AccessKey access**, then copy the AccessKey ID and Secret.",
                "3. **Attach policy**: click Add Permissions on the new user and assign your custom policy or `AliyunBSSReadOnlyAccess`.",
                "4. **Paste below**: enter your AccessKey ID and Secret in the settings below. Secrets stay in Kettu’s local keychain and only sign HTTPS calls to `business.aliyuncs.com`."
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
          description: zh ? "正在从阿里云费用中心读取余额与代金券…" : "Fetching account balance and vouchers from Alibaba Cloud…"
        }
      ],
      actions: [
        {
          id: "refresh",
          label: zh ? "立即刷新" : "Refresh now",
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
      description: zh ? `阿里云账号级余额（百炼与费用中心共享）· 更新于 ${formatLocalTime(snap.fetchedAt)}` : `Alibaba Cloud account-level balance (shared with Model Studio) · Updated ${formatLocalTime(snap.fetchedAt)}`
    }
  ];
  if (snap.balanceError) {
    blocks.push({
      type: "notice",
      tone: "danger",
      title: zh ? "账户余额查询失败" : "Failed to fetch account balance",
      text: translateAliyunError(snap.balanceError, zh),
      actions: [{ id: "refresh", label: zh ? "重试" : "Retry", icon: "reload" }]
    });
  }
  const statItems = [];
  if (snap.balance) {
    statItems.push({
      label: zh ? "可用额度" : "Available amount",
      value: formatMoney(snap.balance.availableAmount, currency),
      note: snap.balance.availableAmount < 0 ? zh ? "当前已欠费，百炼调用可能受限" : "Negative balance; Model Studio calls may be restricted" : zh ? "不含代金券余额" : "Excludes cash vouchers",
      change: snap.balance.availableAmount < 0 ? { text: zh ? "欠费" : "Overdue", tone: "danger" } : void 0
    });
  }
  if (!snap.voucherError) {
    statItems.push({
      label: zh ? "代金券余额" : "Voucher balance",
      value: formatMoney(snap.voucherTotal, currency),
      note: zh ? `${snap.availableVoucherCount} 张有效代金券` : `${snap.availableVoucherCount} active voucher${snap.availableVoucherCount === 1 ? "" : "s"}`
    });
  }
  if (snap.balance) {
    statItems.push(
      {
        label: zh ? "现金余额" : "Cash balance",
        value: formatMoney(snap.balance.availableCashAmount, currency)
      },
      {
        label: zh ? "信控额度" : "Credit amount",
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
        title: zh ? "代金券查询失败" : "Failed to fetch cash vouchers",
        text: translateAliyunError(snap.voucherError, zh)
      });
    } else {
      const available = snap.vouchers.filter((v) => v.status === "Available");
      const inactive = snap.vouchers.filter((v) => v.status !== "Available");
      if (available.length > 0) {
        blocks.push(
          buildVoucherTable(
            "vouchers-active",
            zh ? `有效代金券 (${available.length})` : `Active Vouchers (${available.length})`,
            available,
            currency,
            zh
          )
        );
      } else {
        blocks.push({
          type: "empty",
          icon: "tag",
          title: zh ? "暂无有效代金券" : "No active cash vouchers",
          description: zh ? "当前阿里云账号下没有可用代金券。注：百炼各模型的免费 Token 额度不在此接口范围内。" : "No available cash vouchers on this account. Note: Model Studio free token grants are not exposed via BssOpenApi."
        });
      }
      if (inactive.length > 0) {
        blocks.push({
          type: "disclosure",
          id: "vouchers-inactive",
          title: zh ? "已过期 / 已作废代金券" : "Expired / Cancelled Vouchers",
          note: String(inactive.length),
          open: false,
          blocks: [
            buildVoucherTable(
              "vouchers-inactive-table",
              zh ? "历史代金券" : "Historical Vouchers",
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
    title: zh ? "使用说明与权限提示" : "Tips & Permissions",
    open: false,
    blocks: [
      {
        type: "text",
        muted: true,
        text: zh ? [
          "- 余额与代金券卡片已自动挂载到 **用量 → 套餐配额**；悬停代金券进度条可查看精确 `已用 / 面额`。",
          "- 数据来自阿里云费用中心账号级接口（`QueryAccountBalance` / `QueryCashCoupons`），不含各模型免费 Token 赠送额度。",
          "- 仅向 `https://business.aliyuncs.com/` 发送只读签名请求，AccessKey Secret 仅保存在本机 Kettu 钥匙串。"
        ].join("\n") : [
          "- Balance and voucher progress bars appear automatically in **Usage → Plan quota**; hover a voucher bar to inspect exact `used / face value`.",
          "- Figures come from Alibaba Cloud account-level BssOpenApi (`QueryAccountBalance` / `QueryCashCoupons`) and exclude per-model free token grants.",
          "- Only signed read-only HTTPS requests are sent to `https://business.aliyuncs.com/`; your AccessKey Secret stays in Kettu’s local keychain."
        ].join("\n")
      }
    ]
  });
  return {
    blocks,
    actions: [
      {
        id: "refresh",
        label: zh ? "刷新余额" : "Refresh",
        icon: "reload",
        primary: true
      }
    ]
  };
}
__name(buildSidebarPage, "buildSidebarPage");
function buildExternalQuotaResponse(options) {
  const zh = isZh(options.locale);
  const title = options.config.accountLabel || (zh ? "阿里云百炼" : "Aliyun Bailian");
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
      label: zh ? "可用额度" : "Available",
      amount: snap.balance.availableAmount,
      currency
    });
  }
  if (!snap.voucherError) {
    balances.push({
      label: zh ? "代金券余额" : "Vouchers",
      amount: snap.voucherTotal,
      currency
    });
  }
  if (snap.balance) {
    balances.push(
      {
        label: zh ? "现金余额" : "Cash",
        amount: snap.balance.availableCashAmount,
        currency
      },
      {
        label: zh ? "信控额度" : "Credit",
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
      const label = activeVouchers.length === 1 ? zh ? "代金券" : "Voucher" : zh ? `代金券 #${idx + 1}` : `Voucher #${idx + 1}`;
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
  const tier = !snap.voucherError && snap.availableVoucherCount > 0 ? zh ? `${snap.availableVoucherCount} 张有效券` : `${snap.availableVoucherCount} active voucher${snap.availableVoucherCount === 1 ? "" : "s"}` : null;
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
  const accountLabel = typeof rawLabel === "string" && rawLabel.trim() ? rawLabel.trim().slice(0, 80) : "阿里云百炼";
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
        error: zh ? "请先在插件设置中填写 AccessKey。" : "Configure your AccessKey in plugin settings first."
      };
    }
    const snap = await refreshNow({ notifyQuota: true });
    if (snap && snap.balanceError && snap.voucherError) {
      return { error: snap.balanceError.code };
    }
    return { notice: zh ? "已刷新阿里云余额" : "Aliyun balance refreshed" };
  }
});
kettu.on("action.run", async ({ action, locale }) => {
  if (action !== "refresh-balance") return;
  const zh = typeof locale === "string" && locale.toLowerCase().startsWith("zh");
  const creds = await readCredentials();
  if (!creds) {
    return {
      error: zh ? "请先在插件设置中填写 AccessKey。" : "Configure your AccessKey in plugin settings first."
    };
  }
  await refreshNow({ notifyQuota: true });
  return { notice: zh ? "已刷新阿里云余额" : "Aliyun balance refreshed" };
});
