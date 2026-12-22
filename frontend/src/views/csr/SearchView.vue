<template>
  <div class="py-8 bg-background">
    <div class="container-width">
      <GridTitle
        :title="searchTerm ? `${searchLabels.resultsFor} '${searchTerm}'` : searchLabels.allProducts"
        :labels="gridTitleLabels"
      />

      <div class="flex flex-col lg:flex-row gap-8 mt-4">
        <!-- Filters Sidebar — hidden when search returned no results so the
             user isn't presented with a price-range slider that has nothing
             to filter (and the price bounds default to 0–9999, which is
             misleading when the result set is empty). -->
        <aside v-if="!hasNoResults" class="w-full lg:w-64 flex-shrink-0">
          <GridFilters
            :filters="gridFilters as AttributeFilter[]"
            :priceMin="priceBoundsMin"
            :priceMax="priceBoundsMax"
            :onFilterChange="handleFilterChange"
            :onPriceChange="handlePriceChange"
            :onClearFilters="handleClearFilters"
            :clearSignal="clearSignal"
            :activeTextFilters="filters"
            :activePriceMin="minPrice"
            :activePriceMax="maxPrice"
            :showAvailabilityFilter="SHOW_STOCK"
            :activeAvailability="availability"
            :activeMinStock="minStock"
            :onAvailabilityChange="handleAvailabilityChange"
            :isLoading="filtersLoading"
            :isMobile="false"
            :collapsed="true"
            :language="languageStore.language"
            :labels="gridFiltersLabels"
          />
        </aside>

        <!-- Products Area -->
        <div class="flex-1 w-full min-w-0">
          <div v-if="!hasNoResults" class="sticky top-20 z-30 bg-background/95 backdrop-blur py-2 lg:static lg:bg-transparent lg:py-0 mb-2">
            <GridToolbar
              :hidePriceSort="priceSortHidden"
              :viewMode="viewMode"
              :offset="[12, 24, 48]"
              :itemsFound="itemsFound"
              :defaultSort="[{ field: sortField, order: sortOrder }]"
              :defaultOffset="offset"
              :activeTextFilters="filters"
              :priceFilterMin="minPrice"
              :priceFilterMax="maxPrice"
              :availability="availability"
              :minStock="minStock"
              :onViewChange="(mode: string) => (viewMode = mode as 'grid' | 'list')"
              :onOffsetChange="handleOffsetChange"
              :onSortChange="handleSortChange"
              :onFilterRemove="handleFilterRemove"
              :onPriceFilterRemove="handlePriceFilterRemove"
              :onAvailabilityFilterRemove="handleAvailabilityFilterRemove"
              :onClearFilters="handleClearFilters"
              :labels="gridToolbarLabels"
            />
          </div>

          <!-- Custom empty state (replaces the ProductGrid fallback) so we can
               offer a "Go to homepage" action and reference the search term. -->
          <template v-if="hasNoResults">
            <div class="propeller-search-empty flex flex-col items-center justify-center text-center py-16 px-4 bg-card rounded-[var(--radius-container)] border border-border">
              <svg
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                class="h-12 w-12 text-foreground-subtle mb-4"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  :stroke-width="1.5"
                  d="M21 21l-4.35-4.35M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16z"
                />
              </svg>
              <h2 class="text-xl font-semibold text-foreground mb-2">
                {{ searchLabels.emptyTitle }} &quot;{{ searchTerm }}&quot;
              </h2>
              <p class="text-sm text-muted-foreground mb-6 max-w-md">
                {{ searchLabels.emptyBrowse }}
              </p>
              <button
                type="button"
                class="inline-flex items-center justify-center px-4 py-2 rounded-[var(--radius-control)] bg-primary text-primary-foreground hover:bg-primary/90 transition font-medium text-sm"
                @click="() => router.push(localizeHref('/', languageStore.language))"
              >
                {{ searchLabels.emptyGoHome }}
              </button>
            </div>
          </template>

          <!-- ProductGrid stays mounted in non-empty states; it owns the fetch
               cycle and reports itemsFound back to the parent. -->
          <ProductGrid
            v-show="!hasNoResults"
            :term="effectiveTerm"
            :categoryId="effectiveCategoryId"
            :columns="viewMode === 'list' ? 1 : 3"
            :cartId="cartStore.cartId || undefined"
            :createCart="true"
            :showModal="true"
            :textFilters="activeTextFilters"
            :showPrice="true"
            :showStock="SHOW_STOCK"
            :showAvailability="false"
            :allowIncrDecr="true"
            :allowAddToCart="true"
            :priceFilterMin="minPrice"
            :priceFilterMax="maxPrice"
            :availability="availability"
            :minStock="minStock"
            :pageSize="offset"
            :sortField="sortField"
            :sortOrder="sortOrder"
            :page="currentPage"
            :onFiltersChange="handleFiltersChange"
            :onPriceBoundsChange="handlePriceBoundsChange"
            :onItemsFoundChange="handleItemsFoundChange"
            :onLoadingChange="handleLoadingChange"
            :onPageChange="handleProductGridPageChange"
            :onProductsResponse="handleProductsResponse"
            :onCartCreated="(cart: Cart) => cartStore.setCart(cart)"
            :afterAddToCart="(cart: Cart) => cartStore.setCart(cart)"
            :onProductClick="(product: Product) => router.push(configuration.urls.getProductUrl(product, languageStore.language))"
            :onClusterClick="(cluster: Cluster) => router.push(configuration.urls.getClusterUrl(cluster, languageStore.language))"
            :onProceedToCheckout="() => router.push(localizeHref('/checkout', languageStore.language))"
            :onRequestQuoteClick="() => router.push(localizeHref('/checkout?mode=quote', languageStore.language))"
            :labels="productGridLabels"
            :productCardLabels="productCardLabels"
            :clusterCardLabels="clusterCardLabels"
            :stockLabels="itemStockLabels"
            :addToCartLabels="addToCartLabels"
            :priceLabels="productPriceLabels"
          />

          <div v-if="!hasNoResults" class="flex justify-center gap-2 mt-12">
            <GridPagination
              v-if="productsResponse"
              :products="productsResponse as ProductsResponse"
              :onPageChange="handleGridPaginationPageChange"
              :pageHref="pageHref"
              variant="full"
              :labels="gridPaginationLabels"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { type AttributeFilter, AttributeType, Cart, Cluster, Contact, Customer, Product, ProductSortField, type ProductsResponse, type ProductTextFilterInput, SortOrder } from '@propeller-commerce/propeller-sdk-v2';
import { type Availability, MIN_STOCK_THRESHOLD } from '@propeller-commerce/propeller-v2-core-ui';
import { useAuthStore } from '@/stores/auth'
import { useCartStore } from '@/stores/cart'
import { useCompanyStore } from '@/stores/company'
import { usePriceStore } from '@/stores/price'
import { useLanguageStore } from '@/stores/language'
import { graphqlClient } from '@/lib/api'
import { configuration, localizeHref, portalMode } from '@/lib/config'
import { pricesHidden } from '@/lib/catalog/hidePrices'
import { parseFiltersFromQuery, parseAvailability, serializeAvailability } from '@/lib/listingParams'

import { GridFilters, GridPagination, GridTitle, GridToolbar, ProductGrid } from '@propeller-commerce/propeller-v2-vue-ui';
import { useTranslations } from '@/lib/i18n/composable';

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
// No price sort for a visitor who sees no prices (semi-closed and closed guests).
const priceSortHidden = computed(() => pricesHidden(portalMode, authStore.isAuthenticated))
const cartStore = useCartStore()
const companyStore = useCompanyStore()
const priceStore = usePriceStore()
const languageStore = useLanguageStore()

const searchLabels = useTranslations('Search');
const gridTitleLabels = useTranslations('GridTitle');
const gridFiltersLabels = useTranslations('GridFilters');
const gridToolbarLabels = useTranslations('GridToolbar');
const productGridLabels = useTranslations('ProductGrid');
const productCardLabels = useTranslations('ProductCard');
const clusterCardLabels = useTranslations('ClusterCard');
const itemStockLabels = useTranslations('ItemStock');
const addToCartLabels = useTranslations('AddToCart');
const productPriceLabels = useTranslations('ProductPrice');
const gridPaginationLabels = useTranslations('GridPagination');

/**
 * Whether product cards show a stock indicator. Gates the availability
 * filter too: filtering by stock is meaningless when no stock is displayed,
 * so both read this one value rather than being set independently.
 */
const SHOW_STOCK = true;

const searchTerm = computed(() => {
  const term = route.params.term
  return Array.isArray(term) ? term.join(' ') : (term || '')
})

// When the user hits /search with no term, show all products under the
// store's base category. When a term is present, use full-text search
// without a categoryId filter (mirrors React's isAllProducts branching).
const isAllProducts = computed(() => !searchTerm.value)
const effectiveTerm = computed(() => (isAllProducts.value ? undefined : searchTerm.value))
const effectiveCategoryId = computed(() =>
  isAllProducts.value ? configuration.baseCategoryId : undefined,
)

// Populated via ProductGrid callbacks
const productsResponse = ref<ProductsResponse | null>(null)
const gridFilters = ref<AttributeFilter[]>([])
const priceBoundsMin = ref<number | undefined>()
const priceBoundsMax = ref<number | undefined>()
const itemsFound = ref(0)
const filtersLoading = ref(false)

function readNumberQuery(value: any): number | undefined {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string' || raw === '') return undefined
  const n = parseFloat(raw)
  return Number.isFinite(n) ? n : undefined
}

// Local filter / pagination state — initialised from URL so back-navigation restores
const filters = ref<Record<string, string[]>>(parseFiltersFromQuery(route.query as any))
const minPrice = ref<number | undefined>(readNumberQuery(route.query.minPrice))
const maxPrice = ref<number | undefined>(readNumberQuery(route.query.maxPrice))
const initialAvailability = parseAvailability(route.query.availability as string | string[] | undefined)
const availability = ref<Availability>(initialAvailability.availability)
const minStock = ref<number>(initialAvailability.minStock)
const clearSignal = ref(0)
const currentPage = ref(readNumberQuery(route.query.page) ?? 1)
const offset = ref(readNumberQuery(route.query.offset) ?? 12)
const sortField = ref<string>((route.query.sortField as string) || ProductSortField.RELEVANCE)
const sortOrder = ref<string>((route.query.sortOrder as string) || SortOrder.DESC)
const viewMode = ref<'grid' | 'list'>('list')

let suppressQuerySync = false
/** The listing query for the current state, with `page` optionally overridden. */
function buildListingQuery(pageOverride?: number): Record<string, string> {
  const page = pageOverride ?? currentPage.value
  const query: Record<string, string> = {}
  if (page > 1) query.page = String(page)
  for (const [key, values] of Object.entries(filters.value)) {
    if (values.length > 0) query[key] = JSON.stringify(values)
  }
  if (minPrice.value !== undefined) query.minPrice = String(minPrice.value)
  if (maxPrice.value !== undefined) query.maxPrice = String(maxPrice.value)
  const availabilityParam = serializeAvailability(availability.value, minStock.value)
  if (availabilityParam !== undefined) query.availability = availabilityParam
  if (offset.value !== 12) query.offset = String(offset.value)
  if (sortField.value !== ProductSortField.RELEVANCE) query.sortField = sortField.value
  if (sortOrder.value !== SortOrder.DESC) query.sortOrder = sortOrder.value
  return query
}

/** The href for a page of the current listing, everything else unchanged. */
function pageHref(page: number): string {
  return router.resolve({ path: route.path, query: buildListingQuery(page) }).href
}

function syncStateToUrl() {
  const query = buildListingQuery()
  if (JSON.stringify(route.query) === JSON.stringify(query)) return
  suppressQuerySync = true
  router.push({ path: route.path, query }).finally(() => {
    suppressQuerySync = false
  })
}

watch(
  () => route.query,
  (q) => {
    if (suppressQuerySync) return
    const nextFilters = parseFiltersFromQuery(q as any)
    if (JSON.stringify(nextFilters) !== JSON.stringify(filters.value)) {
      filters.value = nextFilters
    }
    minPrice.value = readNumberQuery(q.minPrice)
    maxPrice.value = readNumberQuery(q.maxPrice)
    const nextAvailability = parseAvailability(q.availability as string | string[] | undefined)
    availability.value = nextAvailability.availability
    minStock.value = nextAvailability.minStock
    currentPage.value = readNumberQuery(q.page) ?? 1
    offset.value = readNumberQuery(q.offset) ?? 12
    sortField.value = (q.sortField as string) || ProductSortField.RELEVANCE
    sortOrder.value = (q.sortOrder as string) || SortOrder.DESC
  },
)

// True when a search term is present, no filter is active, the grid has
// finished loading, and the server returned zero matches. Drives the
// simplified empty-state UI that hides the filter sidebar / toolbar /
// pagination and offers a homepage link. Zero hits with a filter active keeps
// the filters and chips so the shopper can undo it.
const hasNoResults = computed(() =>
  !!searchTerm.value &&
  !Object.values(filters.value).some((v) => v.length > 0) &&
  minPrice.value === undefined &&
  maxPrice.value === undefined &&
  availability.value === 'all' &&
  !filtersLoading.value &&
  itemsFound.value === 0 &&
  productsResponse.value !== null,
)

const activeTextFilters = computed<ProductTextFilterInput[]>(() =>
  Object.entries(filters.value)
    .filter(([, values]) => values.length > 0)
    .map(([name, values]) => ({
      name,
      values,
      exclude: false,
      type: AttributeType.TEXT,
    }))
)

// ── ProductGrid callbacks ─────────────────────────────────────────────────────

function handleFiltersChange(f: AttributeFilter[]) { gridFilters.value = f }
function handleItemsFoundChange(count: number) { itemsFound.value = count }
function handleLoadingChange(loading: boolean) { filtersLoading.value = loading }
function handleProductGridPageChange(p: number) { currentPage.value = p }
function handleProductsResponse(r: ProductsResponse) { productsResponse.value = r }

function handlePriceBoundsChange(min: number, max: number) {
  if (priceBoundsMin.value === undefined) priceBoundsMin.value = min
  if (priceBoundsMax.value === undefined) priceBoundsMax.value = max
}

// ── GridFilters callbacks ─────────────────────────────────────────────────────

function handleFilterChange(filter: AttributeFilter, value: string | number) {
  const name = filter.attributeDescription?.name || ''
  const current = filters.value[name] || []
  const valueStr = String(value)
  const next = current.includes(valueStr)
    ? current.filter(v => v !== valueStr)
    : [...current, valueStr]
  if (next.length === 0) {
    const updated = { ...filters.value }
    delete updated[name]
    filters.value = updated
  } else {
    filters.value = { ...filters.value, [name]: next }
  }
  currentPage.value = 1
  syncStateToUrl()
}

function handleFilterRemove(filterName: string, value: string) {
  const current = filters.value[filterName] || []
  const next = current.filter(v => v !== value)
  if (next.length === 0) {
    const updated = { ...filters.value }
    delete updated[filterName]
    filters.value = updated
  } else {
    filters.value = { ...filters.value, [filterName]: next }
  }
  currentPage.value = 1
  syncStateToUrl()
}

function handlePriceFilterRemove() {
  minPrice.value = undefined
  maxPrice.value = undefined
  currentPage.value = 1
  syncStateToUrl()
}

function handlePriceChange(min: number, max: number) {
  minPrice.value = min
  maxPrice.value = max
  currentPage.value = 1
  syncStateToUrl()
}

function handleAvailabilityChange(sel: Availability, newMinStock: number) {
  availability.value = sel
  minStock.value = newMinStock
  currentPage.value = 1
  syncStateToUrl()
}

function handleAvailabilityFilterRemove() {
  handleAvailabilityChange('all', MIN_STOCK_THRESHOLD)
}

function handleClearFilters() {
  filters.value = {}
  minPrice.value = undefined
  maxPrice.value = undefined
  availability.value = 'all'
  minStock.value = MIN_STOCK_THRESHOLD
  clearSignal.value++
  currentPage.value = 1
  syncStateToUrl()
}

// ── GridToolbar callbacks ─────────────────────────────────────────────────────

function handleOffsetChange(val: number) {
  offset.value = val
  currentPage.value = 1
  syncStateToUrl()
}

function handleSortChange(field: string, order?: string) {
  sortField.value = field
  if (order) sortOrder.value = order
  currentPage.value = 1
  syncStateToUrl()
}

// ── GridPagination callback ───────────────────────────────────────────────────

function handleGridPaginationPageChange(page: number) {
  currentPage.value = page
  syncStateToUrl()
}

// Reset filter/page state when search term changes
watch(searchTerm, (newTerm, oldTerm) => {
  if (newTerm === oldTerm) return
  filters.value = parseFiltersFromQuery(route.query as any)
  gridFilters.value = []
  priceBoundsMin.value = undefined
  priceBoundsMax.value = undefined
  minPrice.value = readNumberQuery(route.query.minPrice)
  maxPrice.value = readNumberQuery(route.query.maxPrice)
  const resetAvailability = parseAvailability(route.query.availability as string | string[] | undefined)
  availability.value = resetAvailability.availability
  minStock.value = resetAvailability.minStock
  currentPage.value = readNumberQuery(route.query.page) ?? 1
  clearSignal.value++
})
</script>
