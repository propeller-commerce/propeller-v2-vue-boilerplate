import { idOf, isOwnOrder } from './orderEditorRouting.js'

// Order attachment downloads: the order's verified owner only, files from the attachment hosts only.

export const ORDER_ATTACHMENTS_QUERY =
  'query orderAttachments($orderId: Int) { order(orderId: $orderId) { id userId status media { attachments(input: { page: 1, offset: 100 }) { items { id attachments { language originalUrl mimeType } } } } } }'

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
const MAX_REDIRECTS = 3
// Until the file host answers; the body then streams as long as it takes.
const FETCH_TIMEOUT_MS = 60_000
// $orderId is a GraphQL Int: a larger id fails the query instead of finding no order.
const MAX_ORDER_ID = 2_147_483_647

/** Downloads per client IP: each one costs a viewer lookup, an order query and up to 25 MB. */
export const DOWNLOAD_RATE_LIMIT = { limit: 30, windowMs: 60_000 }

// Propeller's attachment buckets; ORDER_ATTACHMENT_HOSTS (comma-separated `host[/path-prefix]`) replaces them.
export const DEFAULT_ATTACHMENT_HOSTS = [
  'firebasestorage.googleapis.com/v0/b/attachments.helice.cloud/',
  'firebasestorage.googleapis.com/v0/b/staging.attachments.helice.cloud/',
]

/** The allowed sources `{ host, path }`: `raw` when set, else DEFAULT_ATTACHMENT_HOSTS. */
export function attachmentHosts(raw) {
  const list = String(raw || '')
    .split(',')
    .map((h) => h.trim().replace(/^https:\/\//i, ''))
    .filter(Boolean)
  return (list.length ? list : DEFAULT_ATTACHMENT_HOSTS).map((entry) => {
    const slash = entry.indexOf('/')
    const host = (slash < 0 ? entry : entry.slice(0, slash)).toLowerCase()
    const path = slash < 0 ? '/' : entry.slice(slash).replace(/\/?$/, '/')
    return { host, path }
  })
}

/** Only https on the default port, no credentials, under an allowed host and path prefix. */
export function isAllowedAttachmentUrl(raw, sources) {
  let url
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port !== '') return false
  const host = url.hostname.toLowerCase()
  return sources.some((s) => s.host === host && url.pathname.startsWith(s.path))
}

/** Host and bucket path of a URL for the server log; never the query (it can carry a token). */
export function sourceOf(raw) {
  try {
    const url = new URL(raw)
    return `${url.host}${url.pathname.split('/').slice(0, 4).join('/')}`
  } catch {
    return 'unparseable URL'
  }
}

/** The first GraphQL error of a response, else null. */
export function graphqlError(response) {
  const errors = response?.errors
  if (!Array.isArray(errors) || !errors.length) return null
  const message = errors[0]?.message
  return typeof message === 'string' ? message.slice(0, 200) : 'unknown error'
}

/** A clicked link (not fetch/XHR): it gets a readable error page instead of JSON. */
export function isBrowserNavigation(accept, fetchDest) {
  return fetchDest === 'document' || /\btext\/html\b/i.test(accept || '')
}

// English wording when no locale has OrderAttachments.downloadFailed.
export const DOWNLOAD_FAILED = 'The attachment could not be downloaded: {error} ({status}).'

/**
 * The refusal as one plain-text line in `language`, else `defaultLanguage`, else English, from the
 * OrderAttachments messages `messagesFor(locale)`: `downloadFailed` with the refusal's `label` (a locale
 * key, for a 502 retrying won't fix), else `error<status>`, as the reason.
 */
export function refusalText(refusal, language, defaultLanguage, messagesFor) {
  const lookup = (lang) => {
    if (typeof lang !== 'string' || !/^[a-z]{2}$/i.test(lang)) return undefined
    const messages = messagesFor(lang.toLowerCase())
    return typeof messages?.downloadFailed === 'string' && messages.downloadFailed ? messages : undefined
  }
  const messages = lookup(language) || lookup(defaultLanguage) || lookup('en')
  const template = messages?.downloadFailed || DOWNLOAD_FAILED
  const label = messages?.[refusal.label ?? `error${refusal.status}`]
  const error = typeof label === 'string' && label ? label : refusal.error
  return `${template.replace(/\{(error|status)\}/g, (_, key) => (key === 'error' ? error : String(refusal.status)))}\n`
}

/** The server-log line for a refusal, the same in all three apps. */
export function refusalLogLine(where, refusal) {
  return `[api/orders/attachments] ${where}: ${refusal.error}${refusal.reason ? ` (${refusal.reason})` : ''}`
}

// Last path segment, decoded; Firebase encodes the object path (`o/orders%2F73%2Ffile.pdf`).
function fileNameFromUrl(raw) {
  try {
    const name = decodeURIComponent(new URL(raw).pathname)
    return name.substring(name.lastIndexOf('/') + 1)
  } catch {
    return ''
  }
}

/** The order's attachment file in `language` (else its first file); null when the order has no such attachment. */
export function findAttachmentFile(order, attachmentId, language) {
  const items = order?.media?.attachments?.items
  if (!Array.isArray(items)) return null
  const item = items.find((i) => i && String(i.id) === attachmentId)
  const files = (item?.attachments || []).filter((f) => f && typeof f.originalUrl === 'string' && f.originalUrl)
  if (!files.length) return null
  const lang = String(language || '').toUpperCase()
  const file = files.find((f) => String(f.language || '').toUpperCase() === lang) ?? files[0]
  return {
    url: file.originalUrl,
    mimeType: typeof file.mimeType === 'string' ? file.mimeType : '',
    fileName: fileNameFromUrl(file.originalUrl),
  }
}

const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i

/** A plain `type/subtype` from the API, else the upstream one, else application/octet-stream. */
export function safeMimeType(...candidates) {
  for (const c of candidates) {
    const base = String(c || '').split(';')[0].trim()
    if (MIME.test(base)) return base.toLowerCase()
  }
  return 'application/octet-stream'
}

/** `attachment` with a quoted ASCII filename and an RFC 5987 UTF-8 one; no path, quotes or controls. */
export function contentDisposition(name, fallback) {
  let safe = String(name || '').replace(/[\u0000-\u001f\u007f"\\/:*?<>|]+/g, '_').replace(/^[\s.]+|[\s.]+$/g, '')
  if (!safe) safe = fallback
  safe = safe.slice(0, 150)
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_')
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

/**
 * The file to stream, or `{ status, error, reason? }`. `verifiedViewer` answers null for a token that is no
 * signed-in user and throws when the lookup failed; `fetchOrder` answers ORDER_ATTACHMENTS_QUERY's response,
 * read with the order-editor key, and may throw.
 */
export async function authorizeDownload({ orderId, attachmentId, language, bearer }, { verifiedViewer, fetchOrder, hosts }) {
  if (!bearer?.trim()) return { status: 401, error: 'login required' }
  const id = idOf(orderId)
  if (!id || id > MAX_ORDER_ID || typeof attachmentId !== 'string' || !/^[\w-]{1,64}$/.test(attachmentId)) {
    return { status: 404, error: 'not found' }
  }
  let viewer
  try {
    viewer = await verifiedViewer(bearer)
  } catch (e) {
    return { status: 502, error: 'login check unavailable', reason: `viewer lookup failed: ${e?.message || 'unknown'}` }
  }
  if (!viewer) return { status: 401, error: 'login required' }
  let response
  try {
    response = await fetchOrder(id)
  } catch (e) {
    return { status: 502, error: 'order unavailable', reason: `order query failed: ${e?.message || 'unknown'}` }
  }
  const order = response?.data?.order ?? null
  // With errors, what the refusals below read (the order, its owner and status, the attachment) may
  // have been nulled by them: that is an upstream failure, not a foreign order or a missing file.
  const error = graphqlError(response)
  const failed = { status: 502, error: 'order unavailable', reason: `order query error: ${error}` }
  // A draft (DRAFT_ORDER, DRAFT_QUOTATION, ...) is hidden from its owner too.
  const shown = typeof order?.status === 'string' && !order.status.startsWith('DRAFT')
  if (!isOwnOrder(order, viewer) || !shown) return error ? failed : { status: 403, error: 'this order is not available to you' }
  const lang = typeof language === 'string' && /^[a-z]{2}$/i.test(language) ? language : ''
  const file = findAttachmentFile(order, attachmentId, lang)
  if (!file) return error ? failed : { status: 404, error: 'not found' }
  if (!isAllowedAttachmentUrl(file.url, hosts)) return notServed(`not an allowed source: ${sourceOf(file.url)}`)
  return file
}

/**
 * A stream that errors once more than `max` bytes have passed, or after `idleMs` without a chunk (a
 * host that stops sending, or a client that stops reading).
 */
export function limitStream(body, max, idleMs = FETCH_TIMEOUT_MS) {
  let seen = 0
  let timer
  const idle = (controller) => {
    clearTimeout(timer)
    timer = setTimeout(() => controller.error(new Error(`attachment stalled for ${idleMs} ms`)), idleMs)
    // A watchdog, never what keeps the process up. Left armed by a body nobody reads to the end (a
    // cancelled download), it fires into the closed stream: a no-op.
    timer.unref?.()
  }
  return body.pipeThrough(
    new TransformStream({
      start: idle,
      transform(chunk, controller) {
        seen += chunk.byteLength
        if (seen > max) {
          clearTimeout(timer)
          controller.error(new Error('attachment too large'))
        } else {
          idle(controller)
          controller.enqueue(chunk)
        }
      },
      flush: () => clearTimeout(timer),
    }),
  )
}

/** A file the host won't serve as asked: a 502 that retrying won't fix. */
const notServed = (reason) => ({ status: 502, error: 'attachment unavailable', reason, label: 'errorSource' })

/**
 * A stream error from the client leaving (tab closed, download cancelled): not worth a log line. The
 * response is destroyed whatever failed, so only the error says which side it was.
 */
export function isClientAbort(e) {
  return e?.code === 'ERR_STREAM_PREMATURE_CLOSE' || e?.code === 'ABORT_ERR'
}

// The only host the caller's ID token goes to: the attachment bucket is private (unsigned URLs answer 403).
export const FIREBASE_STORAGE_HOST = 'firebasestorage.googleapis.com'

/** The caller's Propeller (GCIP) ID token as a Bearer token for Firebase Storage, for its host only. */
export function attachmentAuthHeaders(url, idToken) {
  if (!idToken) return {}
  try {
    return new URL(url).hostname.toLowerCase() === FIREBASE_STORAGE_HOST ? { Authorization: `Bearer ${idToken}` } : {}
  } catch {
    return {}
  }
}

/** GETs an allowed URL; redirects followed by hand, each target re-checked against `hosts`. */
export async function fetchAttachment(url, hosts, { fetchImpl = fetch, maxBytes = MAX_ATTACHMENT_BYTES, idToken, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  let current = url
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isAllowedAttachmentUrl(current, hosts)) return notServed(`not an allowed source: ${sourceOf(current)}`)
    // Not AbortSignal.timeout: the signal stays on the body, and would cut off a download still streaming at the deadline.
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error(`no response within ${timeoutMs} ms`)), timeoutMs)
    let res
    try {
      res = await fetchImpl(current, {
        redirect: 'manual',
        headers: attachmentAuthHeaders(current, idToken),
        signal: controller.signal,
      })
    } catch (e) {
      return { status: 502, error: 'attachment unavailable', reason: `fetch failed: ${e?.message || 'unknown'}` }
    } finally {
      clearTimeout(timer)
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      await res.body?.cancel()
      if (!location) return notServed(`redirect ${res.status} without location`)
      try {
        current = new URL(location, current).toString()
      } catch {
        return notServed(`redirect ${res.status} to an unparseable location`)
      }
      continue
    }
    if (!res.ok || !res.body) {
      await res.body?.cancel()
      const reason = `upstream ${res.status} from ${sourceOf(current)}`
      // A 4xx (gone, refused) stays that way; a 5xx, 408 or 429 may pass.
      const lasting = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429
      return lasting ? notServed(reason) : { status: 502, error: 'attachment unavailable', reason }
    }
    const declared = Number(res.headers.get('content-length') ?? '')
    const known = res.headers.has('content-length') && Number.isFinite(declared) ? declared : null
    if (known !== null && known > maxBytes) {
      await res.body.cancel()
      return { status: 502, error: 'attachment too large', reason: `declared ${known} bytes`, label: 'errorTooLarge' }
    }
    // fetch decodes gzip/br but keeps the encoded length
    const encoding = (res.headers.get('content-encoding') || '').trim().toLowerCase()
    const contentLength = encoding && encoding !== 'identity' ? null : known
    return { body: limitStream(res.body, maxBytes, timeoutMs), contentType: res.headers.get('content-type'), contentLength }
  }
  return notServed('too many redirects')
}

/** Response headers for a streamed attachment. */
export function downloadHeaders(file, fetched, attachmentId) {
  const headers = {
    'Content-Type': safeMimeType(file.mimeType, fetched.contentType),
    'Content-Disposition': contentDisposition(file.fileName, `attachment-${attachmentId}`),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  }
  if (fetched.contentLength !== null) headers['Content-Length'] = String(fetched.contentLength)
  return headers
}
