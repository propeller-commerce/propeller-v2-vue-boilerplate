/**
 * Server-side SDK helpers — for use from the SSR route loaders only.
 *
 * The Vue mirror of `propeller-next/lib/server.ts`. It is consumer-owned (not
 * in the `propeller-v2-vue-ui` package) because the upstream endpoint, the
 * auth cookie name and the API-key env contract are all application-specific.
 * The package contributes only `createServices` + `toPlain` (from its
 * `/shared` entry); this module composes them with propeller-vue's env.
 *
 * What it does:
 *  - Builds a fresh `GraphQLClient` per request that talks **directly** to the
 *    upstream Propeller API (`securityMode: 'direct'`) with the server-only
 *    API key. The browser-facing `/api/graphql` proxy is a public-surface
 *    shield for clients — paying a same-server hop per SSR render is wasteful.
 *  - Reads the JWT from the `access_token` cookie carried on the request for
 *    authenticated, contact-priced renders. Anonymous renders skip it and
 *    stay cacheable.
 *  - Exposes thin `fetchProduct` / `fetchCategory` / `fetchSearch` /
 *    `fetchCluster` helpers whose SDK inputs mirror the client composables
 *    (`useProductSearch`, `useProductInfo`) so the server's first paint
 *    matches what the client grid would have fetched.
 *
 * Import only from `entry-server.ts` / route `ssrPrefetch` loaders. It is not
 * `'use client'`-poisoned (Vue has no such concept) but it reads `process.env`
 * and must never run in the browser.
 */
import {
  GraphQLClient,
  type GraphQLClientConfig,
  type Contact,
  type Customer,
  type Product,
  type Category,
  type Cluster,
  type ProductsResponse,
  type CategoryProductSearchInput,
  type ProductSortInput,
  type SearchFieldsInput,
  type FilterAvailableAttributeInput,
  type ProductTextFilterInput,
  type PriceCalculateProductInput,
  type UserBulkPriceProductInput,
  type ProductPriceFilterInput,
  type ClusterConfigSetting,
  ProductStatus,
  ProductSortField,
  SortOrder,
  ProductSearchableField,
  channelService,
} from '@propeller-commerce/propeller-sdk-v2'
import { createServices, toPlain, type Services, type MenuCategory } from '@propeller-commerce/propeller-v2-vue-ui/shared'
import { buildInventoryFilter, type Availability } from '@propeller-commerce/propeller-v2-core-ui'
import {
  imageSearchFilters,
  imageSearchFiltersGrid,
  imageVariantFiltersMedium,
  imageVariantFiltersLarge,
  baseCategoryId as configBaseCategoryId,
  channelId,
  DEFAULT_LANGUAGE,
  configuration,
} from './config'
import { retypeTextFilters } from './listingParams'
import { forVisitor, pricesHidden } from './catalog/hidePrices'
import { listingOptionsFor } from './catalog/listingGate'
import { buildSearchProductInput } from './catalog/searchInput'
import { signedInUser, viewerLookupFailed } from './catalog/closedPortal'
import { portalMode } from './config'
import { cms } from './cms'
import { TAG_CMS, cmsPageTag, cmsArticleTag } from './cms/core'
import type {
  CmsRichPage,
  CmsArticle,
  CmsFetchArgs,
  CmsArticleArgs,
} from './cms/types'

/** Statuses the storefront grid shows — mirrors the client `useProductSearch`. */
const STOREFRONT_STATUSES: ProductStatus[] = [
  ProductStatus.A,
  ProductStatus.P,
  ProductStatus.T,
  ProductStatus.S,
]

/**
 * Boosted search-field config — identical to the client `useProductSearch`
 * term path so server-rendered search results rank the same as client ones.
 */
const SEARCH_FIELDS: SearchFieldsInput[] = [
  {
    fieldNames: [
      ProductSearchableField.NAME,
      ProductSearchableField.KEYWORDS,
      ProductSearchableField.SKU,
      ProductSearchableField.CUSTOM_KEYWORDS,
    ],
    boost: 5,
  },
  {
    fieldNames: [
      ProductSearchableField.DESCRIPTION,
      ProductSearchableField.MANUFACTURER,
      ProductSearchableField.MANUFACTURER_CODE,
      ProductSearchableField.EAN_CODE,
      ProductSearchableField.BAR_CODE,
      ProductSearchableField.CLUSTER_ID,
      ProductSearchableField.CUSTOM_KEYWORDS,
      ProductSearchableField.PRODUCT_ID,
      ProductSearchableField.SHORT_DESCRIPTION,
      ProductSearchableField.SUPPLIER,
      ProductSearchableField.SUPPLIER_CODE,
    ],
    boost: 1,
  },
]

/** Backend computes the attribute filter facets only when this is supplied. */
const FILTER_AVAILABLE_ATTRIBUTE_INPUT: FilterAvailableAttributeInput = {
  isSearchable: true,
}

// ── Environment (server-only) ────────────────────────────────────────────────
// The SSR_* vars are the canonical server-side names. We fall back to the
// upstream URL embedded in VITE_GRAPHQL_PROXY_TARGET so an unchanged .env still
// works for local development.
//
// These are read *lazily* (per call), not captured into module-level consts.
// `server.js` loads the .env files into `process.env` before it starts, but
// Vite may transform / evaluate this module at a point where a module-level
// `const` would snapshot an empty value. A getter sidesteps that entirely.

function env(...names: string[]): string {
  for (const name of names) {
    const value = process.env[name]
    if (value) return value
  }
  return ''
}

// ── Cache control: tags + header convention ─────────────────────────────────
//
// The Node SSR proxy in `server.js` runs a SHA-256-keyed LRU over anonymous
// `/api/graphql` POSTs. Tag-based invalidation works by attaching tags via a
// request header at SDK call time; the proxy parses the header, indexes the
// cache entry by tag, and `POST /api/revalidate` busts entries by tag. This
// module is the source of truth for the tag *naming* — never inline tag
// strings elsewhere, always call `tagFor()`.
//
// The header name is server-internal: never forwarded to the upstream API
// (the proxy strips it implicitly by only forwarding `apikey`, `Content-Type`,
// `Authorization`).

/**
 * HTTP header the SDK uses to ship per-call cache tags to the local SSR
 * proxy (`server.js`'s `/api/graphql` handler). Comma-separated string of
 * tag values. Server-only convention — never sent to the upstream API.
 */
export const CACHE_TAGS_HEADER = 'X-Propeller-Cache-Tags'

/**
 * Umbrella tag for every anonymous catalog read. A single
 * `revalidateTag(TAG_CATALOG)` busts the whole catalog at once. Use
 * surgically (nightly refresh, schema migrations); per-entity tags below
 * are the right tool for routine invalidation.
 */
export const TAG_CATALOG = 'catalog'

type CacheableEntity = 'product' | 'category' | 'cluster' | 'menu' | 'search' | 'cms' | 'brand'

/**
 * Build a Next.js-style cache tag for a cacheable entity. Single source of
 * truth for tag shape — `/api/revalidate` only accepts tags this helper
 * produces. Mirrors `propeller-next/lib/server.ts` `tagFor()`.
 */
export function tagFor(entity: CacheableEntity, id?: number | string): string {
  return id === undefined ? entity : `${entity}:${id}`
}

/**
 * Serialise a tag set into the header value `server.js`'s
 * `parseCacheTagsHeader` expects: comma-joined, whitespace-trimmed.
 */
function tagsHeaderValue(tags: readonly string[]): string {
  return tags.join(',')
}

// ── Client factory ───────────────────────────────────────────────────────────

export interface CreateServerClientOptions {
  /** Override the access-token resolver (tests, anonymous infra). */
  getAccessToken?: () => string | undefined
  /**
   * Bearer token to attach as a static `Authorization` header. Required for
   * authenticated SSR: in `direct` mode the SDK sends the `apikey` header but
   * NOT the Bearer (its `getAccessToken` resolver is consulted only in `proxy`
   * mode), so without this an authenticated SSR call resolves against the bare
   * API key — e.g. `getViewer` returns the API key's default account instead of
   * the logged-in user.
   */
  bearerToken?: string
  endpoint?: string
  apiKey?: string
  /**
   * When set, every GraphQL POST issued by this client carries the
   * `X-Propeller-Cache-Tags` header so the SSR proxy in `server.js` can
   * index the cache entry under each tag and surgically invalidate later.
   *
   * Only set for anonymous infra — authenticated calls don't go through
   * the cache at all (the proxy's `cacheable` gate checks `Authorization`).
   * A static client-level tag set means every operation issued from this
   * infra carries the same umbrella + entity-class tags; per-entity-id
   * tags (e.g. `product:42`) are attached at the fetch-helper level via
   * `withCacheTags()` below.
   */
  cacheTags?: readonly string[]
}

/**
 * Build a fresh `GraphQLClient` for one SSR request. Each call returns a NEW
 * client — the access-token resolver closes over this request's cookies, so
 * sharing a client between requests would leak one user's token to another.
 */
export function createServerClient(
  opts: CreateServerClientOptions = {},
): GraphQLClient {
  const endpoint =
    opts.endpoint ??
    env('SSR_GRAPHQL_ENDPOINT', 'SSR_GRAPHQL_PROXY_TARGET', 'VITE_GRAPHQL_PROXY_TARGET')
  if (!endpoint) {
    console.warn(
      '[lib/server] No upstream endpoint configured. Set SSR_GRAPHQL_ENDPOINT ' +
        '(or VITE_GRAPHQL_PROXY_TARGET) for SSR data fetching.',
    )
  }
  const config: GraphQLClientConfig = {
    endpoint,
    apiKey: opts.apiKey ?? env('SSR_API_KEY'),
    orderEditorApiKey: env('SSR_ORDER_EDITOR_API_KEY'),
    securityMode: 'direct',
    timeout: 30000,
    getAccessToken: opts.getAccessToken,
    // Merge any static headers: the Bearer token for authenticated calls
    // (direct mode ignores `getAccessToken`, so the token has to ride here),
    // plus the cache-tags header for anonymous cacheable infra. Both are
    // request-scoped and mutually exclusive in practice (authenticated infra
    // isn't cacheable), but merging keeps the factory honest if that changes.
    ...((opts.bearerToken || opts.cacheTags?.length) && {
      headers: {
        ...(opts.bearerToken && { Authorization: `Bearer ${opts.bearerToken}` }),
        ...(opts.cacheTags?.length && { [CACHE_TAGS_HEADER]: tagsHeaderValue(opts.cacheTags) }),
      },
    }),
  }
  return new GraphQLClient(config)
}

/**
 * Build a one-shot child client that carries an additional per-call tag set.
 *
 * The SDK exposes `headers` on the client config, but only at construction
 * time — there's no per-operation header override. To attach per-entity tags
 * (e.g. `product:42`) on top of the infra's baseline tags, we mint a new
 * client whose `headers` merges the two. Cheap (the client is a thin wrapper
 * around `fetch`) and keeps the SSR side from having to invent its own
 * GraphQL transport.
 *
 * Returns the original `infra.client` when the infra isn't cacheable —
 * authenticated renders bypass the proxy cache entirely and don't need the
 * header overhead.
 */
function withCacheTags(infra: ServerInfra, extraTags: readonly string[]): GraphQLClient {
  if (!infra.cacheable || extraTags.length === 0) return infra.client
  const merged = [...(infra.cacheTags ?? []), ...extraTags]
  return createServerClient({
    getAccessToken: () => undefined, // cacheable === anonymous, by definition
    cacheTags: merged,
  })
}

/**
 * Convenience wrapper: returns a `Services` bag bound to a client that
 * carries the merged tag set. The fetch helpers below call this once and
 * issue all their service calls through the result.
 */
function withCacheTagsServices(infra: ServerInfra, extraTags: readonly string[]): Services {
  if (!infra.cacheable || extraTags.length === 0) return infra.services
  return createServices(withCacheTags(infra, extraTags))
}

// Semi-closed and closed shops send prices only to a signed-in Contact or Customer.
// `user` comes from getViewer with the request's token, so upstream verified it; an
// expired token resolves to the bare `User`, which has neither id and sees no prices.
// (core-ui's isContentHidden covers semi-closed only, so it isn't used here.)
export function viewerPricesHidden(infra: ServerInfra): boolean {
  const user = infra.user
  const signedIn = !!user && ('contactId' in user || 'customerId' in user)
  return pricesHidden(portalMode, signedIn)
}

/** Whether a closed shop sends this viewer no catalog data at all (a forged cookie included). */
function catalogHidden(infra: ServerInfra): boolean {
  return portalMode === 'closed' && viewerPricesHidden(infra)
}

// No cost prices for anyone; no prices or (closed) no catalog for an unknown viewer, cached entries too.
function forViewer<T>(infra: ServerInfra, data: T): T | null {
  if (catalogHidden(infra)) return null
  return forVisitor(data, viewerPricesHidden(infra))
}

// ── Per-request infra (mirrors the PropellerProvider value object) ───────────

export interface ServerInfra {
  client: GraphQLClient
  services: Services
  /** The authenticated user when the request carries a valid auth cookie. */
  user: Contact | Customer | null
  language: string
  currency: string
  /** Tax-inclusive pricing — the server defaults to net prices. */
  includeTax: boolean
  /**
   * Active companyId selected via the CompanySwitcher (`selected_company_id`
   * cookie). Overrides the user's default company in product / price queries.
   * `undefined` for anonymous renders and for authenticated users who haven't
   * switched away from their default company.
   */
  selectedCompanyId?: number
  /**
   * Whether this infra carries no Bearer, so its results are the same for every
   * anonymous visitor: they go into the anonymous SSR cache and attach cache
   * tags. Decided by the token, never by `user`: a token whose getViewer failed
   * leaves `user` null while the client still sends the Bearer, and that
   * contact-priced result must not land under the anonymous key.
   */
  cacheable: boolean
  /**
   * Baseline tags every operation issued from this infra carries. Per-entity
   * tags (e.g. `product:42`) are added on top inside the fetch helpers.
   * `undefined` when `cacheable` is false.
   */
  cacheTags?: readonly string[]
  /** The viewer lookup failed (upstream unreachable), so `user` is unknown, not a guest. */
  viewerFailed?: boolean
}

/**
 * Resolve the per-request infra bundle for an **authenticated** render.
 * Reads the `access_token` cookie and hydrates `user` via `getViewer`. If the
 * token is missing or expired the page renders anonymously and the client
 * reconciles on its first action.
 */
export async function getServerInfra(
  cookies: Record<string, string>,
  language: string = DEFAULT_LANGUAGE,
): Promise<ServerInfra> {
  const token = cookies['access_token']
  // `bearerToken` attaches the static Authorization header — direct-mode SDK
  // calls ignore `getAccessToken`, so without this `getViewer` below would
  // resolve against the bare API key instead of the logged-in user.
  const client = createServerClient({ bearerToken: token })
  const services = createServices(client)

  let user: Contact | Customer | null = null
  let viewerFailed = false
  if (token) {
    try {
      // Paginate the viewer's companies + purchase-auth configs (present on
      // every viewer fetch) so the SSR-seeded user matches the client
      // refreshUser — no hydration drift in the company switcher. Machine
      // attributes stay CSR (no companyAttributesInput here).
      const viewer = await services.user.getViewer({
        contactPAConfigInput: configuration.contactPAConfigInput,
        contactCompaniesSearchInput: configuration.contactCompaniesSearchInput,
      })
      // Only a Contact or Customer: a forged or expired token resolves to the bare `User`, a guest.
      user = signedInUser((viewer ? toPlain(viewer) : null) as Contact | Customer | null)
    } catch (e) {
      user = null
      viewerFailed = viewerLookupFailed(e)
    }
  }

  const selectedCompanyIdRaw = cookies['selected_company_id']
  const selectedCompanyId = selectedCompanyIdRaw
    ? (Number.isFinite(parseInt(selectedCompanyIdRaw, 10))
      ? parseInt(selectedCompanyIdRaw, 10)
      : undefined)
    : undefined

  return {
    client,
    services,
    user,
    language,
    currency: '€',
    includeTax: cookies['price_include_tax'] === '1',
    selectedCompanyId,
    // Without a token the render is anonymous and shares the anonymous cache.
    cacheable: !token,
    ...(!token && { cacheTags: [TAG_CATALOG] }),
    viewerFailed,
  }
}

/**
 * Resolve the per-request infra for an **anonymous** render. Never reads ANY
 * cookies, never calls `getViewer` — `user` is always `null`, prices always
 * net. The route stays cacheable because it never depends on a per-user
 * cookie. Every GraphQL POST carries the `[TAG_CATALOG]` baseline tag header
 * so the server-side proxy LRU can later be busted by tag.
 *
 * Routes that render prices AND need the VAT toggle to take effect server-
 * side should use `getAnonymousInfraWithTax()` instead — that one reads the
 * `price_include_tax` cookie and is therefore non-cacheable.
 */
export function getAnonymousInfra(
  language: string = DEFAULT_LANGUAGE,
): ServerInfra {
  const cacheTags = [TAG_CATALOG] as const
  const client = createServerClient({
    getAccessToken: () => undefined,
    cacheTags,
  })
  const services = createServices(client)
  return {
    client,
    services,
    user: null,
    language,
    currency: '€',
    includeTax: false,
    cacheable: true,
    cacheTags,
  }
}

/**
 * Anonymous infra variant that honours the VAT toggle cookie, for routes that
 * render prices in the initial HTML and need the gross/net toggle to take
 * effect server-side. The toggle only changes how prices are shown, not what
 * is fetched, so the data stays in the anonymous cache.
 */
export function getAnonymousInfraWithTax(
  cookies: Record<string, string>,
  language: string = DEFAULT_LANGUAGE,
): ServerInfra {
  const client = createServerClient({ getAccessToken: () => undefined })
  const services = createServices(client)
  return {
    client,
    services,
    user: null,
    language,
    currency: '€',
    includeTax: cookies['price_include_tax'] === '1',
    cacheable: true,
    cacheTags: [TAG_CATALOG],
  }
}

/**
 * Pick the right infra for a listing page that renders prices: authenticated
 * (personalised + tax-aware, dynamic) when logged in; anonymous-with-tax
 * (no auth, tax cookie, dynamic) when logged out. Both branches read the tax
 * cookie, so this is always dynamic — pages that don't show prices should
 * call `getAnonymousInfra()` directly to stay cacheable.
 */
export function getListingInfra(
  cookies: Record<string, string>,
  language: string = DEFAULT_LANGUAGE,
): Promise<ServerInfra> | ServerInfra {
  return cookies['access_token']
    ? getServerInfra(cookies, language)
    : getAnonymousInfraWithTax(cookies, language)
}

// ── Listing fetch options ────────────────────────────────────────────────────

export interface ListingFetchOptions {
  /** 1-based page. Defaults to 1. */
  page?: number
  /** Items per page. Defaults to 12 (the storefront grid default). */
  offset?: number
  sortField?: ProductSortField
  sortOrder?: SortOrder
  textFilters?: ProductTextFilterInput[]
  priceFilterMin?: number
  priceFilterMax?: number
  /**
   * Active stock-availability selection. Mirrors the client `useProductSearch`
   * listing path — converted to the SDK's `inventory` filter via
   * `buildInventoryFilter` (never reimplement the operator semantics here).
   */
  availability?: Availability
  /** Minimum quantity for the `'in-stock'` selection. Defaults to the SDK's `MIN_STOCK_THRESHOLD`. */
  minStock?: number
  language?: string
  /** Exact manufacturer names to list (brand page). Honoured by `fetchSearch` only. */
  manufacturers?: string[]
}

/**
 * Build the optional `textFilters` / `price` / `inventory` slice of the
 * search input. The inventory filter is built exclusively via
 * `buildInventoryFilter` — it returns `undefined` for both an empty
 * selection and a both-buckets selection (both mean "unfiltered"), so the
 * field is only spread in when it resolves to a real filter.
 */
function buildFilterInput(
  opts: ListingFetchOptions,
): Partial<CategoryProductSearchInput> {
  const slice: Partial<CategoryProductSearchInput> = {}
  if (opts.textFilters?.length) slice.textFilters = opts.textFilters
  if (opts.priceFilterMin !== undefined || opts.priceFilterMax !== undefined) {
    const price: ProductPriceFilterInput = {
      from: opts.priceFilterMin ?? 0,
      to: opts.priceFilterMax ?? 999999,
    }
    slice.price = price
  }
  const inventory = buildInventoryFilter(opts.availability, opts.minStock)
  if (inventory) slice.inventory = inventory
  return slice
}

/**
 * Stable, content-only key fragment for a listing's filter slice. Sort attribute
 * names + their value arrays so two calls with the same filters (regardless of
 * input order) hit the same cache entry. Price bounds and availability are
 * appended explicitly — availability MUST be part of the key or a filtered and
 * an unfiltered request collide on the same cache entry and serve each other's
 * results. `minStock` is included alongside the selection: two `'in-stock'`
 * requests with different thresholds (e.g. "at least 1" vs "at least 5") are
 * different queries and must not collide on one cache entry.
 */
function stableListingKey(opts: ListingFetchOptions): string {
  const filters = (opts.textFilters ?? [])
    .map((f) => ({
      // The SDK types `name` as optional; treat missing as the empty string so
      // the sort and resulting JSON stay deterministic across calls.
      name: f.name ?? '',
      values: [...(f.values ?? [])].sort(),
      exclude: !!f.exclude,
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return JSON.stringify({
    f: filters,
    pMin: opts.priceFilterMin ?? null,
    pMax: opts.priceFilterMax ?? null,
    avail: opts.availability ?? 'all',
    minStock: opts.minStock ?? null,
  })
}

/**
 * Resolve the `userId` the SDK search input expects from the infra user.
 * For anonymous renders (`user === null`) falls back to the channel's
 * `anonymousUserId` when supplied — so anonymous pricing follows the
 * channel's configured anon user instead of the backend apikey default.
 */
function resolveUserId(
  user: Contact | Customer | null,
  anonymousUserId?: number,
): number | undefined {
  if (!user) return anonymousUserId
  if ('contactId' in user) return (user as Contact).contactId
  if ('customerId' in user) return (user as Customer).customerId
  return anonymousUserId
}

/**
 * Resolve the active `companyId` for product/search scoping. The client grid
 * scopes a contact's listing query by the active company (CompanyContext's
 * `selectedCompany`), falling back to the user's default. The SSR fetch must
 * do the same — else the server seeds products from a different company than
 * the client re-fetches and any filter the user picks from the seeded sidebar
 * returns 0 products. The active selection arrives via the
 * `selected_company_id` cookie set by the consumer's company store.
 */
function resolveCompanyId(infra: ServerInfra): number | undefined {
  const user = infra.user
  if (!user || !('contactId' in user)) return undefined
  const contact = user as Contact
  // `selected_company_id` is a non-httpOnly cookie, so it is user-writable and
  // can outlive the identity that set it. The API rejects a company the contact
  // is not a member of ("Unauthorized use of companyId") — an error the fetch
  // catch blocks do NOT swallow, so an unchecked value fails the page. Validate
  // against the contact's companies and fall back to their default.
  if (infra.selectedCompanyId !== undefined) {
    const match = contact.companies?.items?.find(
      (c) => c?.companyId === infra.selectedCompanyId,
    )
    if (match?.companyId !== undefined) return match.companyId
  }
  return contact.company?.companyId
}

/**
 * Price scoping for a logged-in viewer: contact/customer plus the company they
 * are acting for. Without it the backend prices for the bearer token's default
 * company, so a contact who switched company saw their default company's prices
 * while the cart charged the selected one's (PWP-1015).
 *
 * Returns `undefined` for anonymous visitors on purpose — they never reach this
 * anyway (`withAnonymousCache` only caches infra without a Bearer), and
 * leaving their request bodies untouched keeps the cached shape stable.
 */
export function buildPriceInput(
  infra: ServerInfra,
): PriceCalculateProductInput | undefined {
  const user = infra.user
  if (!user) return undefined
  const input: PriceCalculateProductInput = { taxZone: configuration.taxZone }
  if ('contactId' in user) input.contactId = (user as Contact).contactId
  else if ('customerId' in user) input.customerId = (user as Customer).customerId
  const companyId = resolveCompanyId(infra)
  if (companyId != null) input.companyId = companyId
  return input
}

// ── Channel-derived anonymous defaults ───────────────────────────────────────
//
// Anonymous catalog/search renders send the channel's `anonymousUserId` as the
// `userId` (so anon pricing follows the channel's configured anon user, not the
// backend apikey default), and use the channel's `catalogRootId` as the base-
// category fallback. Both come from a single `channel(channelId)` query, memoised
// process-wide for a short TTL — channel config barely changes and this saves a
// round-trip on every anonymous render. propeller-next uses Next's `unstable_cache`
// here; Vue has no equivalent, so this is a plain module-level TTL memo.

/** Anonymous-render defaults derived from the active channel. */
export interface ChannelDefaults {
  anonymousUserId?: number
  catalogRootId?: number
}

const CHANNEL_DEFAULTS_TTL_MS = 300 * 1000 // 5 min — mirrors the anon SSR cache posture

let channelDefaultsCache: { value: ChannelDefaults; expires: number } | undefined

async function getChannelDefaults(id: number): Promise<ChannelDefaults> {
  const now = Date.now()
  if (channelDefaultsCache && channelDefaultsCache.expires > now) return channelDefaultsCache.value
  try {
    const client = createServerClient({ getAccessToken: () => undefined })
    const channel = await channelService(client).getChannel({ channelId: id })
    const value: ChannelDefaults = {
      anonymousUserId: channel?.anonymousUserId ?? undefined,
      catalogRootId: channel?.catalogRootId ?? undefined,
    }
    channelDefaultsCache = { value, expires: now + CHANNEL_DEFAULTS_TTL_MS }
    return value
  } catch (cause) {
    // Rethrow with context — never swallow. A bare `catch { return {} }` here
    // collapsed three very different failures into one indistinguishable
    // value: a DNS/transport failure, a 401 from a wrong api key, and "this
    // channel genuinely has no catalogRootId". Downstream only the last one
    // could be reported, so a mistyped endpoint or key surfaced as "channel N
    // exposes no catalogRootId".
    //
    // Throwing also keeps the failure out of the memo above: the assignment to
    // `channelDefaultsCache` never runs, so the next render retries instead of
    // serving the swallowed `{}` for a full TTL.
    throw new Error(
      `Channel ${id} lookup failed — check SSR_GRAPHQL_ENDPOINT and SSR_API_KEY.`,
      { cause },
    )
  }
}

/**
 * The channel's anonymous user, for the CLIENT to scope logged-out listings to.
 *
 * The SSR seed already sends it (see `listingUserId`). Without handing it to
 * the client, the first client-side refetch asks a differently-scoped question
 * and quietly replaces the correct server-rendered list — assortment rules,
 * negative order lists in particular, are applied per user.
 */
export async function resolveAnonymousUserId(): Promise<number | undefined> {
  const { anonymousUserId } = await getChannelDefaults(channelId)
  return anonymousUserId
}

/**
 * Resolve the listing `userId` for a fetch. Authenticated renders use the
 * user's own id; anonymous renders hit the channel query once for its
 * `anonymousUserId`. Only anonymous renders pay the channel round-trip.
 */
async function listingUserId(infra: ServerInfra): Promise<number | undefined> {
  if (infra.user) return resolveUserId(infra.user)
  const { anonymousUserId } = await getChannelDefaults(channelId)
  return anonymousUserId
}

/**
 * Resolve the catalog-root category id for the server-side menu / search base.
 *
 * An explicit `VITE_BASE_CATEGORY_ID` wins; otherwise the channel's
 * `catalogRootId`. Those two are the only permitted sources — there is no
 * literal fallback, because guessing an id that doesn't exist on this tenant
 * surfaces to shoppers as an unexplained "Failed to load menu".
 *
 * @throws when neither source yields an id.
 */
export async function resolveBaseCategoryId(): Promise<number> {
  if (configBaseCategoryId !== undefined) return configBaseCategoryId
  const { catalogRootId } = await getChannelDefaults(channelId)
  if (catalogRootId == null) {
    throw new Error(
      `No catalog root: channel ${channelId} exposes no catalogRootId and ` +
        'VITE_BASE_CATEGORY_ID is unset. Set one of the two.',
    )
  }
  return catalogRootId
}

// ── Anonymous-only SSR response cache ────────────────────────────────────────
//
// Mirrors propeller-next's `export const revalidate = 300` posture — anonymous
// catalog renders are byte-identical across visitors and may be served from
// memory for up to 5 minutes. Renders with a Bearer are skipped entirely (the
// `infra.cacheable` check at the wrapper level): contact-specific pricing must
// never be cross-served.
//
// Why hand-rolled and not a library: it is ~40 lines, has no peer deps, and
// the cache key shape needs to know the SDK input domain anyway. A library
// would add a build dep for no real win.
//
// Eviction: a `Map` preserves insertion order, so re-inserting a key on read
// moves it to the end and the oldest entry sits at `keys().next()`. When the
// store exceeds `SSR_CACHE_MAX_ENTRIES` we drop the head. True LRU in O(1).
//
// Scope: one cache per Node process. PM2 in prod usually runs SSR with a
// single instance; if scaled out, each worker keeps its own — fine for a
// 5-minute TTL on catalog data. Process restart clears it (acceptable).
//
// Negative results (`null`) are cached for a shorter window so a 404'd ID
// can't hammer the upstream, but recover quickly once a slug is fixed.

interface CacheEntry<T> {
  value: T
  expiresAt: number
  /** Tag set the entry was inserted with. Used by `invalidateCache(tag)`. */
  tags: Set<string>
}

const SSR_CACHE_TTL_MS = 24 * 60 * 60 * 1000  // 24 h — anonymous SSR data is essentially static
const SSR_CACHE_NEG_TTL_MS = 60 * 1000        // 60 s — `null` results recover quickly if a slug is fixed
const SSR_CACHE_MAX_ENTRIES = 500             // ~500 unique catalog URLs is generous

const ssrCache = new Map<string, CacheEntry<unknown>>()

/**
 * Secondary index: tag → Set<key>. Mirror of `server.js`'s `gqlTagToKeys`,
 * scoped to this parsed-object SSR cache. Maintained in lock-step with
 * `ssrCache` so `invalidateCache(tag)` is O(entries-for-tag), not O(all).
 */
const ssrTagToKeys = new Map<string, Set<string>>()

/** Remove a single key from both `ssrCache` and `ssrTagToKeys`. */
function cacheDeleteKey(key: string): void {
  const entry = ssrCache.get(key)
  if (!entry) return
  ssrCache.delete(key)
  for (const tag of entry.tags) {
    const keys = ssrTagToKeys.get(tag)
    if (!keys) continue
    keys.delete(key)
    if (keys.size === 0) ssrTagToKeys.delete(tag)
  }
}

/** Read a cache entry, honouring TTL. Touches LRU order on a hit. */
function cacheGet<T>(key: string): T | undefined {
  const hit = ssrCache.get(key)
  if (!hit) return undefined
  if (hit.expiresAt < Date.now()) {
    cacheDeleteKey(key)
    return undefined
  }
  // Re-insert to move the entry to the end (most-recently-used).
  ssrCache.delete(key)
  ssrCache.set(key, hit)
  return hit.value as T
}

/** Write a cache entry with the appropriate TTL, evicting the LRU head if full. */
function cacheSet<T>(key: string, value: T, tags: readonly string[] = []): void {
  // Replace any prior entry first so the tag index stays consistent.
  if (ssrCache.has(key)) cacheDeleteKey(key)
  const ttl = value === null ? SSR_CACHE_NEG_TTL_MS : SSR_CACHE_TTL_MS
  const tagSet = new Set(tags)
  ssrCache.set(key, { value, expiresAt: Date.now() + ttl, tags: tagSet })
  for (const tag of tagSet) {
    let keys = ssrTagToKeys.get(tag)
    if (!keys) {
      keys = new Set<string>()
      ssrTagToKeys.set(tag, keys)
    }
    keys.add(key)
  }
  if (ssrCache.size > SSR_CACHE_MAX_ENTRIES) {
    const oldest = ssrCache.keys().next().value
    if (oldest !== undefined) cacheDeleteKey(oldest)
  }
}

/**
 * Memoise an anonymous fetch by `key`. Infra that carries a Bearer
 * (`cacheable` false) bypasses the cache entirely, whether or not its viewer
 * lookup succeeded — authenticated renders are dynamic, never cached. Errors
 * are not cached; only successful resolutions (including `null` "not found").
 *
 * `tags` is merged with the infra baseline tags and recorded on the entry so
 * `invalidateCache(tag)` can bust matching entries surgically. Defaults to
 * the infra baseline alone if no per-call tags are provided.
 */
async function withAnonymousCache<T>(
  infra: ServerInfra,
  key: string,
  tags: readonly string[],
  load: () => Promise<T>,
): Promise<T> {
  if (!infra.cacheable) return load()
  const cached = cacheGet<T>(key)
  if (cached !== undefined) return cached
  const fresh = await load()
  const allTags = [...(infra.cacheTags ?? []), ...tags]
  cacheSet(key, fresh, allTags)
  return fresh
}

/**
 * Invalidate every SSR-cache entry tagged with `tag`. Exported so the Node
 * server (`server.js`'s `/api/revalidate` route) can bust the parsed-object
 * cache alongside its own raw-response LRU. Returns the number of evicted
 * entries (zero is a valid outcome).
 */
export function invalidateCache(tag: string): number {
  const keys = ssrTagToKeys.get(tag)
  if (!keys || keys.size === 0) return 0
  const victims = [...keys]
  for (const key of victims) cacheDeleteKey(key)
  return victims.length
}

/**
 * Nuclear wipe — drop every entry from the SSR cache and its tag index.
 * Paired with the proxy LRU's `gqlCacheClearAll` by the `/api/revalidate`
 * route when called with `{"tag":"*"}`. Returns the number of evicted
 * entries.
 */
export function clearCache(): number {
  const count = ssrCache.size
  ssrCache.clear()
  ssrTagToKeys.clear()
  return count
}

// ── Thin fetch helpers ───────────────────────────────────────────────────────

/**
 * Fetch a single product by ID with the gallery-sized image variant.
 * Returns `null` when the product genuinely doesn't exist; throws otherwise.
 */
export async function fetchProduct(
  infra: ServerInfra,
  productId: number,
  language?: string,
): Promise<Product | null> {
  const lang = language ?? infra.language
  const cacheKey = `product:${productId}:${lang}`
  // Per-entity tag attached on top of the infra baseline (`catalog`). The
  // proxy LRU indexes the response under both `product` (class bust) and
  // `product:${id}` (surgical bust).
  const tags = [tagFor('product'), tagFor('product', productId)]
  const services = withCacheTagsServices(infra, tags)
  const priceInput = buildPriceInput(infra)
  // Not `listingUserId`: `product` and `cluster` refuse the channel's guest account by id. Sent
  // nothing, the API applies that account's order lists itself (PWP-1162, CLOUD-4210).
  const userId = resolveUserId(infra.user)
  const companyId = resolveCompanyId(infra)
  return withAnonymousCache<Product | null>(infra, cacheKey, tags, async () => {
    try {
      const result = await services.product.getProduct({
        productId,
        language: lang,
        imageSearchFilters,
        imageVariantFilters: imageVariantFiltersLarge,
        ...(userId !== undefined && { userId }),
        ...(companyId !== undefined && { companyId }),
        // Logged-in only, so the anonymous body — and its cache entry — is
        // unchanged. Anonymous renders never reach this branch anyway.
        ...(priceInput
          ? {
              priceCalculateProductInput: priceInput,
              userBulkPriceProductInput: priceInput as UserBulkPriceProductInput,
            }
          : {}),
      })
      return result ? forViewer(infra, toPlain(result) as Product) : null
    } catch (e) {
      if (e instanceof Error && /not found|null for non-nullable/i.test(e.message)) {
        return null
      }
      throw e
    }
  })
}

/**
 * Fetch a single category WITH its first page of products — the shape the
 * category page needs to server-render real product cards. The
 * `categoryProductSearchInput` mirrors the client `useProductSearch` listing
 * path. Returns `null` when the category doesn't exist.
 */
export async function fetchCategory(
  infra: ServerInfra,
  categoryId: number,
  requested: ListingFetchOptions = {},
): Promise<Category | null> {
  // Before anything is built from them, the cache key included (see listingOptionsFor).
  const opts = listingOptionsFor(requested, viewerPricesHidden(infra))
  const lang = opts.language ?? infra.language
  const sortField = opts.sortField ?? ProductSortField.CATEGORY_ORDER
  const sortOrder = opts.sortOrder ?? SortOrder.DESC
  const page = opts.page ?? 1
  const offset = opts.offset ?? 12
  const sortInputs: ProductSortInput[] = [{ field: sortField, order: sortOrder }]
  const userId = await listingUserId(infra)
  const companyId = resolveCompanyId(infra)

  const categoryProductSearchInput: CategoryProductSearchInput = {
    language: lang,
    page,
    offset,
    statuses: STOREFRONT_STATUSES,
    hidden: false,
    sortInputs,
    ...buildFilterInput(opts),
    ...(userId !== undefined && { userId }),
    ...(companyId !== undefined && { companyId }),
  }

  const cacheKey = `category:${categoryId}:${lang}:${sortField}:${sortOrder}:${page}:${offset}:${stableListingKey(opts)}`
  const tags = [tagFor('category'), tagFor('category', categoryId)]
  const services = withCacheTagsServices(infra, tags)
  const priceInput = buildPriceInput(infra)
  return withAnonymousCache<Category | null>(infra, cacheKey, tags, async () => {
    const run = (input: CategoryProductSearchInput) =>
      services.category.getCategory({
        categoryId,
        language: lang,
        categoryProductSearchInput: input,
        filterAvailableAttributeInput: FILTER_AVAILABLE_ATTRIBUTE_INPUT,
        imageSearchFilters: imageSearchFiltersGrid,
        imageVariantFilters: imageVariantFiltersMedium,
        // Logged-in only, so the anonymous body is unchanged.
        ...(priceInput ? { priceCalculateProductInput: priceInput } : {}),
      })

    try {
      let result = await run(categoryProductSearchInput)
      // The URL carries filter names and values but no attribute types, and the
      // backend matches NOTHING when a type is wrong — no error, just an empty
      // grid. Correct them against the facets we just got back and redo the query,
      // but only when a type actually differed. See `retypeTextFilters` (PWP-992).
      const retyped = retypeTextFilters(
        categoryProductSearchInput.textFilters,
        (result?.products as ProductsResponse | undefined)?.filters,
      )
      if (retyped) {
        result = await run({ ...categoryProductSearchInput, textFilters: retyped })
      }
      return result ? forViewer(infra, toPlain(result) as Category) : null
    } catch (e) {
      if (e instanceof Error && /not found|null for non-nullable/i.test(e.message)) {
        return null
      }
      throw e
    }
  })
}

/**
 * Server-side product search — the first page of results for a search term.
 * Mirrors the client `useProductSearch` term path: it queries the base
 * category with a boosted `term` + `searchFields`. `baseCategoryId` defaults
 * to the project's configured base category. With `manufacturers` (and an
 * empty term) it is the brand page listing.
 */
export async function fetchSearch(
  infra: ServerInfra,
  term: string,
  requested: ListingFetchOptions = {},
  baseCategoryId?: number,
): Promise<ProductsResponse | null> {
  // Before anything is built from them, the cache key included (see listingOptionsFor).
  const opts = listingOptionsFor(requested, viewerPricesHidden(infra))
  // Env override, else the channel's catalog root — never a literal.
  const rootCategoryId = baseCategoryId ?? (await resolveBaseCategoryId())
  const lang = opts.language ?? infra.language
  const sortField = opts.sortField ?? ProductSortField.RELEVANCE
  const sortOrder = opts.sortOrder ?? SortOrder.DESC
  const page = opts.page ?? 1
  const offset = opts.offset ?? 12
  const sortInputs: ProductSortInput[] = [{ field: sortField, order: sortOrder }]
  const userId = await listingUserId(infra)
  const companyId = resolveCompanyId(infra)
  const manufacturers = opts.manufacturers?.length ? opts.manufacturers : undefined

  const categoryProductSearchInput = buildSearchProductInput({
    language: lang,
    page,
    offset,
    statuses: STOREFRONT_STATUSES,
    term,
    searchFields: SEARCH_FIELDS,
    manufacturers,
    sortInputs,
    filters: buildFilterInput(opts),
    userId,
    companyId,
  }) as CategoryProductSearchInput

  const cacheKey = manufacturers
    ? `brand:${rootCategoryId}:${lang}:${term}:${JSON.stringify(manufacturers)}:${sortField}:${sortOrder}:${page}:${offset}:${stableListingKey(opts)}`
    : `search:${rootCategoryId}:${lang}:${term}:${sortField}:${sortOrder}:${page}:${offset}:${stableListingKey(opts)}`
  // Search isn't tagged per-term — long-tail terms would explode the tag
  // namespace. Cardinality is controlled by the TTL; class-level
  // `tagFor('search')` busts all search-result entries at once.
  // Brand is class-level too: tags travel in an ASCII header, names may not.
  const tags = [manufacturers ? tagFor('brand') : tagFor('search')]
  const services = withCacheTagsServices(infra, tags)
  const priceInput = buildPriceInput(infra)
  return withAnonymousCache<ProductsResponse | null>(infra, cacheKey, tags, async () => {
    const run = (input: CategoryProductSearchInput) =>
      services.category.getCategory({
        categoryId: rootCategoryId,
        language: lang,
        categoryProductSearchInput: input,
        filterAvailableAttributeInput: FILTER_AVAILABLE_ATTRIBUTE_INPUT,
        imageSearchFilters: imageSearchFiltersGrid,
        imageVariantFilters: imageVariantFiltersMedium,
        // Logged-in only, so the anonymous body is unchanged.
        ...(priceInput ? { priceCalculateProductInput: priceInput } : {}),
      })

    try {
      let result = await run(categoryProductSearchInput)
      // The URL carries filter names and values but no attribute types, and the
      // backend matches NOTHING when a type is wrong — no error, just an empty
      // grid. Correct them against the facets we just got back and redo the query,
      // but only when a type actually differed. See `retypeTextFilters` (PWP-992).
      const retyped = retypeTextFilters(
        categoryProductSearchInput.textFilters,
        (result?.products as ProductsResponse | undefined)?.filters,
      )
      if (retyped) {
        result = await run({ ...categoryProductSearchInput, textFilters: retyped })
      }
      const products = result?.products as ProductsResponse | undefined
      return products ? forViewer(infra, toPlain(products) as ProductsResponse) : null
    } catch (e) {
      if (e instanceof Error && /not found|null for non-nullable/i.test(e.message)) {
        return null
      }
      throw e
    }
  })
}

/**
 * Fetch a single cluster for the cluster detail page. Mirrors the two-step
 * fetch the client `useProductInfo` performs: `getClusterConfig` to discover
 * the configurator attribute names, then `getCluster` scoped to those names.
 * Returns `null` when the cluster doesn't exist.
 */
export async function fetchCluster(
  infra: ServerInfra,
  clusterId: number,
  language?: string,
): Promise<Cluster | null> {
  const lang = language ?? infra.language
  const cacheKey = `cluster:${clusterId}:${lang}`
  const tags = [tagFor('cluster'), tagFor('cluster', clusterId)]
  const services = withCacheTagsServices(infra, tags)
  const priceInput = buildPriceInput(infra)
  // No guest id here, see `fetchProduct`.
  const userId = resolveUserId(infra.user)
  const companyId = resolveCompanyId(infra)
  return withAnonymousCache<Cluster | null>(infra, cacheKey, tags, async () => {
    try {
      const clusterConfig = await services.cluster.getClusterConfig(clusterId)
      const attributeNames: string[] = (clusterConfig?.config?.settings ?? []).map(
        (setting: ClusterConfigSetting) => setting.attributeName,
      )

      const result = await services.cluster.getCluster({
        clusterId,
        language: lang,
        imageSearchFilters: imageSearchFiltersGrid,
        imageVariantFilters: imageVariantFiltersLarge,
        ...(userId !== undefined && { userId }),
        ...(companyId !== undefined && { companyId }),
        ...(attributeNames.length > 0 && {
          attributeResultSearchInput: {
            attributeDescription: { names: attributeNames },
          },
        }),
        // Logged-in only, so the anonymous body is unchanged.
        ...(priceInput
          ? {
              priceCalculateProductInput: priceInput,
              userBulkPriceProductInput: priceInput as UserBulkPriceProductInput,
            }
          : {}),
      })
      return result ? forViewer(infra, toPlain(result) as Cluster) : null
    } catch (e) {
      if (e instanceof Error && /not found|null for non-nullable/i.test(e.message)) {
        return null
      }
      throw e
    }
  })
}

// ── Menu (category tree) ────────────────────────────────────────────────────

/**
 * Default depth of the menu tree. Matches `useMenu`'s default (3) so the
 * server-fetched tree and the legacy client-fetched tree have the same shape.
 */
const MENU_DEPTH_DEFAULT = 3

/**
 * Raw shape returned by the recursive `categories { ... }` GraphQL query —
 * mirrors the package's `useMenu` `MenuCategoryRaw`. Mapped down to the
 * serialisable `MenuCategory` shape `<Menu :tree="...">` consumes before
 * returning, so the Pinia → `__INITIAL_STATE__` → hydration round-trip
 * carries plain data (no nested LocalizedString arrays).
 */
interface RawMenuCategory {
  categoryId: number
  hidden?: boolean | string
  names?: Array<{ value: string; language: string }>
  slugs?: Array<{ value: string; language?: string }>
  categories?: RawMenuCategory[]
}

function isMenuCategoryHidden(raw: RawMenuCategory): boolean {
  return raw.hidden === true || raw.hidden === 'Y'
}

function buildMenuCategoriesFragment(depth: number): string {
  if (depth === 0) return ''
  return `
    categories {
      categoryId
      hidden
      names { value language }
      slugs { value language }
      ${buildMenuCategoriesFragment(depth - 1)}
    }
  `
}

function mapRawMenuCategory(raw: RawMenuCategory, language: string): MenuCategory {
  const nameEntry = raw.names?.find((n) => n.language === language) ?? raw.names?.[0]
  const slugEntry = raw.slugs?.find((s) => s.language === language) ?? raw.slugs?.[0]
  return {
    categoryId: raw.categoryId,
    name: nameEntry?.value ?? '',
    slug: slugEntry?.value ?? '',
    children: (raw.categories ?? [])
      .filter((child) => !isMenuCategoryHidden(child))
      .map((child) => mapRawMenuCategory(child, language)),
  }
}

/**
 * Server-side menu fetch — returns the `MenuCategory[]` tree
 * `<Menu :tree="...">` consumes. Calls the same recursive GraphQL query
 * the client `useMenu` composable uses, but via `client.execute` so cache
 * tags can be attached and the response lands in `server.js`'s
 * `/api/graphql` proxy LRU under the `menu` tag.
 *
 * Returns an empty array on failure rather than throwing — the menu is
 * non-critical chrome and a transient backend error shouldn't break the
 * whole render. `<Menu>` shows its empty state in that case (and the
 * client falls back to `useMenu` on next interaction).
 */
export async function fetchMenu(
  infra: ServerInfra,
  rootCategoryId: number,
  language?: string,
  depth: number = MENU_DEPTH_DEFAULT,
): Promise<MenuCategory[]> {
  if (catalogHidden(infra)) return []
  const lang = language ?? infra.language
  const cacheKey = `menu:${rootCategoryId}:${lang}:${depth}`
  const tags = [tagFor('menu')]
  return withAnonymousCache<MenuCategory[]>(infra, cacheKey, tags, async () => {
    const client = withCacheTags(infra, tags)
    // Cache-key keying note: variable order locked (categoryId, language).
    // See the note on `fetchProduct`.
    const query = `
      query Menu($categoryId: Float) {
        category(categoryId: $categoryId) {
          categoryId
          hidden
          names { value language }
          slugs { value language }
          ${buildMenuCategoriesFragment(depth)}
        }
      }
    `
    try {
      const result = await client.execute<{ category: RawMenuCategory | null }>({
        query,
        variables: { categoryId: rootCategoryId },
        operationName: 'Menu',
      })
      const root = result.data?.category ?? null
      if (!root) return []
      return (root.categories ?? [])
        .filter((cat) => !isMenuCategoryHidden(cat))
        .map((cat) => mapRawMenuCategory(cat, lang))
    } catch {
      return []
    }
  })
}

// ── CMS (Strapi / Prepr) fetch helpers ───────────────────────────────────────
// The CMS provider (src/lib/cms) does its own HTTP fetch (Strapi REST / Prepr
// GraphQL), so unlike the SDK helpers above these don't mint a tagged SDK
// client — they wrap the provider call in `withAnonymousCache` with `cms` tags
// so the parsed page/article is cached + surgically bustable via
// `/api/cms-revalidate`. Preview (draft) and personalized (segments /
// extraHeaders) reads bypass the cache: they vary per draft/visitor, so a
// shared cache entry would be wrong. Those signals come from the SSR loader
// (forwarded from the request), not from the SDK infra.

/** Fetch + cache a CMS page. `null` when the slug has no page. */
export async function fetchCmsPage(
  infra: ServerInfra,
  slug: string,
  args?: CmsFetchArgs,
): Promise<CmsRichPage | null> {
  const personalized = !!args?.segments?.length || !!args?.extraHeaders
  const bypass = !!infra.user || !!args?.preview || !!args?.noStore || personalized
  const load = () => cms.getPage(slug, args)
  if (bypass) return load()
  const cacheKey = `cms:page:${slug}:${args?.locale ?? infra.language}`
  return withAnonymousCache<CmsRichPage | null>(
    infra,
    cacheKey,
    [TAG_CMS, cmsPageTag(slug)],
    load,
  )
}

/** Fetch + cache the blog article list. */
export async function fetchCmsArticles(
  infra: ServerInfra,
  language?: string,
  args?: CmsArticleArgs,
): Promise<CmsArticle[]> {
  const bypass = !!infra.user || !!args?.preview || !!args?.extraHeaders
  const load = () => cms.getArticles(language ?? infra.language, args)
  if (bypass) return load()
  const cacheKey = `cms:articles:${language ?? infra.language}`
  return withAnonymousCache<CmsArticle[]>(infra, cacheKey, [TAG_CMS], load)
}

/** Fetch + cache a single blog article. `null` when the slug has no article. */
export async function fetchCmsArticle(
  infra: ServerInfra,
  slug: string,
  language?: string,
  args?: CmsArticleArgs,
): Promise<CmsArticle | null> {
  const bypass = !!infra.user || !!args?.preview || !!args?.extraHeaders
  const load = () => cms.getArticle(slug, language ?? infra.language, args)
  if (bypass) return load()
  const cacheKey = `cms:article:${slug}:${language ?? infra.language}`
  return withAnonymousCache<CmsArticle | null>(
    infra,
    cacheKey,
    [TAG_CMS, cmsArticleTag(slug)],
    load,
  )
}

