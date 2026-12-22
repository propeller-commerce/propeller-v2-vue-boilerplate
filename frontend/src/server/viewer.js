import { createHash } from 'node:crypto'

/**
 * Verified viewer behind a Bearer token, for privilege decisions in server.js
 * (price gate, contactRegister, quote acceptance, payment routes).
 *
 * Upstream accepting the token IS the signature check: a structurally valid or
 * unexpired JWT proves nothing, and Propeller answers an invalid token with 401
 * and an expired one as the anonymous `User`. So the token is looked up once,
 * the answer cached per sha256(token), bounded, shared by concurrent requests,
 * and every failure counts as anonymous (fail closed, not cached).
 */

export const VIEWER_QUERY = `query proxyViewer($pac: ContactPurchaseAuthorizationConfigSearchInput, $companies: ContactCompaniesSearchInput) {
  viewer {
    __typename
    ... on Contact {
      contactId
      company { companyId }
      companies(input: $companies) { items { companyId } }
      purchaseAuthorizationConfigs(input: $pac) { items { purchaseRole authorizationLimit company { companyId } } }
    }
    ... on Customer { customerId }
  }
}`

const VIEWER_VARIABLES = {
  pac: { page: 1, offset: 100, purchaseRoles: ['AUTHORIZATION_MANAGER', 'PURCHASER'] },
  companies: { page: 1, offset: 100 },
}

const isId = (v) => Number.isSafeInteger(v) && v > 0

/**
 * The upstream `viewer` reduced to what the gates need, or null when it is not
 * a signed-in Contact or Customer:
 *   { type: 'Contact', userId, contactId, companyId, companyIds, managerOf, purchaserLimits? }
 *   { type: 'Customer', userId, customerId }
 * `userId`: the contact or customer id, as `Order.userId` of the orders it placed.
 * `companyIds`: every company the contact belongs to; `managerOf`: the
 * companies it is an AUTHORIZATION_MANAGER of; `purchaserLimits`: `{ companyId, limit }`
 * per company it is a PURCHASER of (0 when unset), absent when none.
 */
export function toViewer(raw) {
  if (raw?.__typename === 'Contact' && isId(raw.contactId)) {
    const companyId = isId(raw.company?.companyId) ? raw.company.companyId : null
    const others = (raw.companies?.items ?? []).map((c) => c?.companyId)
    const managerOf = (raw.purchaseAuthorizationConfigs?.items ?? [])
      .filter((p) => p?.purchaseRole === 'AUTHORIZATION_MANAGER')
      .map((p) => p.company?.companyId)
      .filter(isId)
    const purchaserLimits = (raw.purchaseAuthorizationConfigs?.items ?? [])
      .filter((p) => p?.purchaseRole === 'PURCHASER' && isId(p.company?.companyId))
      .map((p) => {
        const limit = Number(p.authorizationLimit)
        return { companyId: p.company.companyId, limit: Number.isFinite(limit) ? limit : 0 }
      })
    const viewer = {
      type: 'Contact',
      userId: raw.contactId,
      contactId: raw.contactId,
      companyId,
      companyIds: [...new Set([companyId, ...others].filter(isId))],
      managerOf: [...new Set(managerOf)],
    }
    return purchaserLimits.length ? { ...viewer, purchaserLimits } : viewer
  }
  if (raw?.__typename === 'Customer' && isId(raw.customerId)) {
    return { type: 'Customer', userId: raw.customerId, customerId: raw.customerId }
  }
  return null
}

/**
 * Whether VIEWER_QUERY errors may hide the viewer's purchase limits: any error but one under its
 * `companies` list. The limit check needs the viewer, its default company and its
 * purchaseAuthorizationConfigs complete; only a `strict` fetcher (the limit check's) applies it.
 */
export function viewerErrorsHideLimits(errors) {
  return errors.some((e) => !(Array.isArray(e?.path) && e.path[0] === 'viewer' && e.path[1] === 'companies'))
}

/**
 * A fetcher for createViewerLookup: runs VIEWER_QUERY upstream with the token. A token upstream
 * doesn't accept (401, or UNAUTHENTICATED errors only and no viewer) is no viewer (null). A viewer that
 * came back stands despite errors on its sub-fields (who it is is known; a list just comes back
 * short), so a hiccup on one field doesn't make a signed-in user anonymous; `strict` (the purchase-limit
 * check only) throws on an error that may hide the limits (viewerErrorsHideLimits). Throws on any
 * other failure: the 401 for the API key, another non-2xx, an unreadable answer, errors and no viewer.
 */
export function fetchViewerFrom(endpoint, apiKey, { strict = false } = {}) {
  return async (token) => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: apiKey, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ query: VIEWER_QUERY, variables: VIEWER_VARIABLES }),
      signal: AbortSignal.timeout(10_000),
    })
    // Not the 401 for the API key ("Invalid API key in request"): every lookup fails then, so it throws, uncached.
    if (res.status === 401 && !/invalid api key/i.test(await res.text().catch(() => ''))) return null
    if (!res.ok) throw new Error(`viewer lookup ${res.status}`)
    const json = await res.json()
    const errors = Array.isArray(json?.errors) ? json.errors : []
    const viewer = json?.data?.viewer ?? null
    if (!viewer) {
      // No viewer and UNAUTHENTICATED only: as the 401 above (a stale or forged token), not a user.
      if (errors.length && errors.every((e) => e?.extensions?.code === 'UNAUTHENTICATED')) return null
      if (errors.length) throw new Error('viewer lookup errors')
      return null
    }
    if (strict && viewerErrorsHideLimits(errors)) throw new Error('viewer lookup errors')
    return viewer
  }
}

/**
 * `lookup(token) → Promise<Viewer | null>` without the cache, for elevated actions (PWP-1106):
 * a manager demoted a minute ago must not act on a cached answer. No token = null. Never rejects,
 * unless `throwOnFailure`: then a failed lookup rejects, for a caller that must tell "not a user"
 * (null) from "no answer" (an attachment download answering 503, not 403).
 */
export function freshViewerLookup(fetchViewer, { throwOnFailure = false } = {}) {
  return async (token) => {
    if (typeof token !== 'string' || !token.trim()) return null
    try {
      return toViewer(await fetchViewer(token))
    } catch (e) {
      if (throwOnFailure) throw e
      return null
    }
  }
}

// `exp` of a JWT in ms, unverified (Infinity when there is none): only ever used to SHORTEN how
// long something is trusted, never as proof the token is valid.
export function tokenExpiryMs(token) {
  try {
    const exp = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))?.exp
    return typeof exp === 'number' ? exp * 1000 : Infinity
  } catch {
    return Infinity
  }
}

/**
 * `lookup(token) → Promise<Viewer | null>`; never rejects. No token = null
 * without a request. Cached for `ttlMs` (never past the token's own `exp`).
 */
export function createViewerLookup(fetchViewer, { ttlMs = 5 * 60 * 1000, maxEntries = 1000, now = Date.now } = {}) {
  const cache = new Map()
  const inFlight = new Map()

  async function load(key, token) {
    let viewer
    try {
      viewer = toViewer(await fetchViewer(token))
    } catch {
      return null
    }
    cache.delete(key)
    cache.set(key, { viewer, expiresAt: Math.min(now() + ttlMs, tokenExpiryMs(token)) })
    // Oldest entry first in a Map: drop it once over the bound.
    while (cache.size > maxEntries) cache.delete(cache.keys().next().value)
    return viewer
  }

  function lookup(token) {
    if (typeof token !== 'string' || !token.trim()) return Promise.resolve(null)
    const key = createHash('sha256').update(token).digest('hex')
    const hit = cache.get(key)
    if (hit && hit.expiresAt > now()) return Promise.resolve(hit.viewer)
    let pending = inFlight.get(key)
    if (!pending) {
      pending = load(key, token).finally(() => inFlight.delete(key))
      inFlight.set(key, pending)
    }
    return pending
  }
  lookup.size = () => cache.size
  return lookup
}
