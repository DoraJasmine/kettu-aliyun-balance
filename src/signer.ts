export const EMPTY_SHA256 =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

export const ACS3_ALGORITHM = 'ACS3-HMAC-SHA256'

export const ACS3_SIGNED_HEADERS =
  'host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version'

export interface CryptoPrimitives {
  sha256Hex(data: string): Promise<string>
  hmacSha256Hex(key: string, data: string): Promise<string>
  randomNonceHex(): Promise<string>
}

export interface SignRequestInput {
  accessKeyId: string
  accessKeySecret: string
  action: string
  version: string
  host: string
  method?: 'POST' | 'GET'
  canonicalUri?: string
  params?: Record<string, string | number | boolean | undefined>
  body?: string
  date?: string
  nonce?: string
  crypto?: CryptoPrimitives
}

export interface SignedRequestResult {
  url: string
  method: 'POST' | 'GET'
  /** Headers to pass to network.fetch (excludes host because Kettu sets Host from the URL). */
  headers: Record<string, string>
  /** Full signed header map including host (useful for diagnostics and tests). */
  signedHeadersMap: Record<string, string>
  canonicalQuery: string
  canonicalRequest: string
  hashedCanonicalRequest: string
  stringToSign: string
  signature: string
  authorization: string
}

/** RFC3986 percent-encoding required by Alibaba Cloud V3 (ACS3) signature spec. */
export function percentEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  )
}

/** Formats epoch ms as UTC ISO8601 without milliseconds: YYYY-MM-DDTHH:mm:ssZ. */
export function formatUtcIsoDate(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/** Builds RFC3986-encoded canonical query string sorted by encoded parameter name ascending. */
export function buildCanonicalQuery(
  params?: Record<string, string | number | boolean | undefined>,
): string {
  if (!params) return ''
  const entries: Array<[string, string]> = []
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue
    entries.push([percentEncode(k), percentEncode(String(v))])
  }
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
  return entries.map(([k, v]) => `${k}=${v}`).join('&')
}

export function createKettuCrypto(): CryptoPrimitives {
  return {
    async sha256Hex(data: string): Promise<string> {
      const res = await kettu.call('crypto.sha256', { data })
      return res.hex
    },
    async hmacSha256Hex(key: string, data: string): Promise<string> {
      const res = await kettu.call('crypto.hmacSha256', { key, data })
      return res.hex
    },
    async randomNonceHex(): Promise<string> {
      return kettu.call('random.bytes', 16)
    },
  }
}

/**
 * Signs an Alibaba Cloud RPC API request using ACS3-HMAC-SHA256 (V3).
 * Pure and deterministic when `date`, `nonce`, and `crypto` are supplied.
 */
export async function buildSignedRequest(
  input: SignRequestInput,
): Promise<SignedRequestResult> {
  const crypto = input.crypto ?? createKettuCrypto()
  const method = input.method ?? 'POST'
  const canonicalUri = input.canonicalUri ?? '/'
  const host = input.host.trim().toLowerCase()
  const body = input.body ?? ''
  const date = input.date ?? formatUtcIsoDate(Date.now())
  const nonce = input.nonce ?? (await crypto.randomNonceHex())
  const payloadHash = body.length === 0 ? EMPTY_SHA256 : await crypto.sha256Hex(body)
  const canonicalQuery = buildCanonicalQuery(input.params)

  const signedHeadersMap: Record<string, string> = {
    host,
    'x-acs-action': input.action.trim(),
    'x-acs-content-sha256': payloadHash,
    'x-acs-date': date,
    'x-acs-signature-nonce': nonce,
    'x-acs-version': input.version.trim(),
  }

  const canonicalHeaders =
    `host:${signedHeadersMap.host}\n` +
    `x-acs-action:${signedHeadersMap['x-acs-action']}\n` +
    `x-acs-content-sha256:${signedHeadersMap['x-acs-content-sha256']}\n` +
    `x-acs-date:${signedHeadersMap['x-acs-date']}\n` +
    `x-acs-signature-nonce:${signedHeadersMap['x-acs-signature-nonce']}\n` +
    `x-acs-version:${signedHeadersMap['x-acs-version']}\n`

  const canonicalRequest =
    `${method}\n` +
    `${canonicalUri}\n` +
    `${canonicalQuery}\n` +
    `${canonicalHeaders}\n` +
    `${ACS3_SIGNED_HEADERS}\n` +
    `${payloadHash}`

  const hashedCanonicalRequest = await crypto.sha256Hex(canonicalRequest)
  const stringToSign = `${ACS3_ALGORITHM}\n${hashedCanonicalRequest}`
  const signature = await crypto.hmacSha256Hex(input.accessKeySecret, stringToSign)
  const authorization = `${ACS3_ALGORITHM} Credential=${input.accessKeyId},SignedHeaders=${ACS3_SIGNED_HEADERS},Signature=${signature}`

  const url = canonicalQuery
    ? `https://${host}${canonicalUri}?${canonicalQuery}`
    : `https://${host}${canonicalUri}`

  // Kettu automatically sets Host from the request URL; omit Host from FetchInit.headers.
  const headers: Record<string, string> = {
    'x-acs-action': signedHeadersMap['x-acs-action']!,
    'x-acs-version': signedHeadersMap['x-acs-version']!,
    'x-acs-date': signedHeadersMap['x-acs-date']!,
    'x-acs-signature-nonce': signedHeadersMap['x-acs-signature-nonce']!,
    'x-acs-content-sha256': signedHeadersMap['x-acs-content-sha256']!,
    authorization,
    accept: 'application/json',
  }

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
    authorization,
  }
}
