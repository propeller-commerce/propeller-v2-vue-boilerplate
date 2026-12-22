/**
 * Listing-page URL query-param parsing — shared by the category and search
 * views (SSR + CSR variants). Extracted from the four views that each carried
 * an identical copy of this logic, so the fix below lives in one place.
 *
 * URL encoding contract (matches the rest of the app):
 *   - Attribute filters: `?BRAND=["acme","globex"]` — the value is a
 *     JSON.stringify'd string array.
 *   - Reserved keys: `page`, `minPrice`, `maxPrice`, `offset`, `sortField`,
 *     `sortOrder`, `availability` — handled explicitly, never a filter.
 */

import {
  ProductSortField,
  SortOrder,
  type AttributeType,
  type ProductTextFilterInput,
} from '@propeller-commerce/propeller-sdk-v2';
import { type Availability, MIN_STOCK_THRESHOLD } from '@propeller-commerce/propeller-v2-core-ui';

/** Reserved query keys — handled explicitly, never treated as a filter. */
export const RESERVED_QUERY_KEYS = [
  'page',
  'minPrice',
  'maxPrice',
  'offset',
  'sortField',
  'sortOrder',
  'availability',
] as const;

/**
 * Largest quantity a URL can ask for. The API's stock filter is a GraphQL
 * Int, so a bigger N failed the whole query; the cap also bounds the
 * anonymous cache keys. Same value as core-ui's `MAX_STOCK_THRESHOLD`.
 */
export const MAX_STOCK_THRESHOLD = 99999;

/**
 * Parse the `availability` query param: bare `in-stock` or `in-stock:N`.
 * Anything else (missing, unrecognised, garbage/sub-1 `N`) falls back to
 * `'all'` / the minimum threshold rather than manufacturing bad state;
 * N above `MAX_STOCK_THRESHOLD` is clamped to it.
 */
export function parseAvailability(
  raw: string | string[] | undefined | null,
): { availability: Availability; minStock: number } {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return { availability: 'all', minStock: MIN_STOCK_THRESHOLD };
  const [selection, qty] = value.split(':');
  if (selection !== 'in-stock') return { availability: 'all', minStock: MIN_STOCK_THRESHOLD };
  const parsedQty = qty !== undefined ? parseInt(qty, 10) : NaN;
  const minStock = Number.isFinite(parsedQty) && parsedQty >= MIN_STOCK_THRESHOLD
    ? Math.min(parsedQty, MAX_STOCK_THRESHOLD)
    : MIN_STOCK_THRESHOLD;
  return { availability: 'in-stock', minStock };
}

/**
 * Inverse of `parseAvailability` — `'all'` omits the param; `'in-stock'` at
 * the default threshold serialises bare; a raised quantity appends `:N`.
 * Never emits `:1` so existing shared links stay valid.
 */
export function serializeAvailability(
  availability: Availability,
  minStock: number,
): string | undefined {
  if (availability !== 'in-stock') return undefined;
  return minStock > MIN_STOCK_THRESHOLD ? `in-stock:${minStock}` : 'in-stock';
}

/**
 * Marketing / tracking query params that ad, email and social platforms append
 * to landing URLs. They are NOT facet filters and must be ignored, or the
 * listing filters on a non-existent attribute and returns zero products (every
 * paid/email/social click would land on an empty page). Matched by exact key or
 * by the `utm_` prefix. This is a defensive belt on top of the structural check
 * in parseFiltersFromQuery (a real facet value is always a JSON array); either
 * alone fixes the bug.
 */
const TRACKING_KEYS = new Set([
  'gclid', // Google Ads auto-tagging
  'fbclid', // Facebook / Meta
  'msclkid', // Microsoft Ads
  'mc_cid', // Mailchimp campaign id
  'mc_eid', // Mailchimp recipient id
]);

function isTrackingKey(key: string): boolean {
  return TRACKING_KEYS.has(key) || key.toLowerCase().startsWith('utm_');
}

/**
 * Parse a route query into the `{ [attributeName]: selectedValues }` filter map.
 * Ignores reserved keys, tracking params, and any param whose value is not a
 * JSON-stringified array (i.e. not produced by this app's own filter encoding).
 */
export function parseFiltersFromQuery(
  query: Record<string, any>,
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(query)) {
    const values = filterValues(key, value);
    if (values?.length) result[key] = values;
  }
  return result;
}

/** An attribute filter's values: a JSON string array under a key that is not reserved or tracking (utm_*, gclid). */
function filterValues(key: string, value: unknown): string[] | undefined {
  if ((RESERVED_QUERY_KEYS as readonly string[]).includes(key) || isTrackingKey(key)) return undefined;
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  return parsed.map(String).filter((v) => v.length > 0);
}

/** The query to keep on a language switch: attribute values are per language, so filters and the page go. */
export function queryForLanguageSwitch<T extends Record<string, unknown>>(query: T): T {
  const filterKeys = Object.keys(query).filter((key) => filterValues(key, query[key]) !== undefined);
  if (filterKeys.length === 0) return query;
  const kept: Record<string, unknown> = { ...query };
  for (const key of [...filterKeys, 'page']) delete kept[key];
  return kept as T;
}

/** The parsed, typed listing state derived from a route query. */
export interface ListingParams {
  page: number;
  offset: number;
  sortField: ProductSortField;
  sortOrder: SortOrder;
  minPrice: number | undefined;
  maxPrice: number | undefined;
  filters: Record<string, string[]>;
  /** Active stock-availability selection. `'all'` when not filtered. */
  availability: Availability;
  /** Minimum quantity for the `'in-stock'` selection. */
  minStock: number;
}

/** Read a single scalar query value (first occurrence), or undefined when empty. */
function readScalarQuery(query: Record<string, any>, key: string): string | undefined {
  const v = query[key];
  const raw = Array.isArray(v) ? v[0] : v;
  return typeof raw === 'string' && raw !== '' ? raw : undefined;
}

/**
 * Parse a route query into typed listing state — the fuller sibling of
 * `parseFiltersFromQuery`, adding page/offset/sort/price. Mirrors
 * propeller-next/lib/listingParams.ts so the machines view URL shape matches.
 *
 * `defaultSortOrder` must match the one given to `buildListingSearchParams`:
 * the writer omits the param when it equals the default, so a reader
 * defaulting to something else parses the written URL back as the wrong
 * order — with DESC hardcoded here, an ASC-defaulted listing could never be
 * sorted ascending.
 */
export function parseListingParams(
  query: Record<string, any>,
  defaultSortField: ProductSortField,
  defaultSortOrder: SortOrder = SortOrder.DESC,
): ListingParams {
  const filters = parseFiltersFromQuery(query);
  const minRaw = readScalarQuery(query, 'minPrice');
  const maxRaw = readScalarQuery(query, 'maxPrice');
  const { availability, minStock } = parseAvailability(readScalarQuery(query, 'availability'));
  return {
    page: Math.max(1, parseInt(readScalarQuery(query, 'page') || '1', 10) || 1),
    offset: parseInt(readScalarQuery(query, 'offset') || '12', 10) || 12,
    sortField: (readScalarQuery(query, 'sortField') as ProductSortField) || defaultSortField,
    sortOrder: (readScalarQuery(query, 'sortOrder') as SortOrder) || defaultSortOrder,
    minPrice: minRaw ? parseFloat(minRaw) : undefined,
    maxPrice: maxRaw ? parseFloat(maxRaw) : undefined,
    filters,
    availability,
    minStock,
  };
}

/**
 * Encode listing state back into a URL query string — the inverse of
 * `parseListingParams`, omitting anything at its default so URLs stay clean.
 * Accepts the widened `sortField`/`sortOrder` string unions so both
 * `ListingParams` (category) and `MachineListingState` (machines) can be encoded.
 */
export function buildListingSearchParams(
  listing: {
    page: number;
    offset: number;
    sortField: ProductSortField | string;
    sortOrder: SortOrder | string;
    filters: Record<string, string[]>;
    minPrice?: number;
    maxPrice?: number;
    term?: string;
  },
  opts: {
    defaultSortField: ProductSortField | string;
    defaultSortOrder?: SortOrder | string;
    defaultOffset?: number;
  },
): string {
  const { defaultSortField, defaultSortOrder = SortOrder.DESC, defaultOffset = 12 } = opts;
  const sp = new URLSearchParams();
  if (listing.page > 1) sp.set('page', String(listing.page));
  for (const [key, values] of Object.entries(listing.filters)) {
    if (values.length > 0) sp.set(key, JSON.stringify(values));
  }
  if (listing.minPrice !== undefined) sp.set('minPrice', String(listing.minPrice));
  if (listing.maxPrice !== undefined) sp.set('maxPrice', String(listing.maxPrice));
  if (listing.offset !== defaultOffset) sp.set('offset', String(listing.offset));
  if (listing.sortField !== defaultSortField) sp.set('sortField', String(listing.sortField));
  if (listing.sortOrder !== defaultSortOrder) sp.set('sortOrder', String(listing.sortOrder));
  if (listing.term) sp.set('term', listing.term);
  return sp.toString();
}

/** The facet-list shape `retypeTextFilters` reads — a structural subset of the
 *  SDK's `AttributeFilter`, so callers can pass the response array as-is. */
interface FacetTypeSource {
  type?: AttributeType | null
  attributeDescription?: { name?: string | null; type?: AttributeType | null } | null
}

/**
 * Correct the `type` on already-applied text filters against the facet list the
 * backend returned, and hand back the corrected array — or `undefined` when
 * every type already matched (the common case: nothing to redo).
 *
 * Attribute filters are typed (TEXT / ENUM / …) and the backend silently matches
 * NOTHING when the type is wrong — no error, just zero results. The server
 * builds its filters from the URL, which carries names and values but no types,
 * so ENUM-backed facets server-rendered an empty listing on any refreshed,
 * pasted or shared filtered URL. The client path never hit this: it resolves
 * each type from the facet list it already holds.
 *
 * Facets come back correctly typed even on a zero-result response, so one
 * corrected retry is enough and nothing extra is paid when the guess was right.
 *
 * Ported from propeller-next's lib/listingParams.ts — keep the three copies in
 * step (PWP-992).
 */
export function retypeTextFilters(
  applied: ProductTextFilterInput[] | undefined,
  facets: readonly FacetTypeSource[] | undefined,
): ProductTextFilterInput[] | undefined {
  if (!applied?.length || !facets?.length) return undefined

  let changed = false
  const corrected = applied.map((filter) => {
    const facet = facets.find((f) => f?.attributeDescription?.name === filter.name)
    const real = facet?.type ?? facet?.attributeDescription?.type
    if (!real || real === filter.type) return filter
    changed = true
    return { ...filter, type: real }
  })

  return changed ? corrected : undefined
}
