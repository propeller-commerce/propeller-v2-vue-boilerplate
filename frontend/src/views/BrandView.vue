<template>
  <div class="py-8 bg-background propeller-brand-page">
    <div class="container-width">
      <!-- Blank name: the SSR answer is a 404, so no brand heading. -->
      <div v-if="!brand.trim()" class="propeller-brand-empty flex flex-col items-center justify-center text-center py-16 px-4 bg-card rounded-[var(--radius-container)] border border-border">
        <h2 class="text-xl font-semibold text-foreground mb-2">{{ errorLabels.notFoundTitle }}</h2>
        <p class="text-sm text-muted-foreground mb-6 max-w-md">{{ errorLabels.notFoundMessage }}</p>
        <button
          type="button"
          class="inline-flex items-center justify-center px-4 py-2 rounded-[var(--radius-control)] bg-primary text-primary-foreground hover:bg-primary/90 transition font-medium text-sm"
          @click="() => router.push(localizeHref('/', languageStore.language))"
        >
          {{ t.goToHomepage }}
        </button>
      </div>
      <template v-else>
      <ItemListJsonLd
        v-if="jsonLdFirstPage.length"
        :products="jsonLdFirstPage"
        :context="jsonLdContext"
      />
      <GridTitle :title="t.brandTitle.replace('{brand}', () => brand.trim())" :labels="gridTitleLabels" />

      <!-- Hybrid SSR island, same seam as SearchView: seeded first page, then the grid fetches. -->
      <div class="flex flex-col lg:flex-row gap-8 mt-4">
        <GridFiltersPanel
          v-if="!hasNoResults"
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
          :collapsed="true"
          :language="languageStore.language"
          :labels="gridFiltersLabels"
        />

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

          <template v-if="hasNoResults">
            <div class="propeller-brand-empty flex flex-col items-center justify-center text-center py-16 px-4 bg-card rounded-[var(--radius-container)] border border-border">
              <h2 class="text-xl font-semibold text-foreground mb-2">
                {{ t.brandNoResults.replace('{brand}', () => brand.trim()) }}
              </h2>
              <p class="text-sm text-muted-foreground mb-6 max-w-md">
                {{ t.brandTryOther }}
              </p>
              <button
                type="button"
                class="inline-flex items-center justify-center px-4 py-2 rounded-[var(--radius-control)] bg-primary text-primary-foreground hover:bg-primary/90 transition font-medium text-sm"
                @click="() => router.push(localizeHref('/', languageStore.language))"
              >
                {{ t.goToHomepage }}
              </button>
            </div>
          </template>

          <ProductGrid
            v-show="!hasNoResults"
            :products="controlledProducts"
            :brand="brand"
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
            :afterAddToCart="handleAddToCart"
            :onProductClick="handleProductClick"
            :onClusterClick="handleClusterClick"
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
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useHead } from '@unhead/vue'
import { type AttributeFilter, AttributeType, Cart, type CartMainItem, Cluster, Product, ProductSortField, type ProductsResponse, type ProductTextFilterInput, SortOrder } from '@propeller-commerce/propeller-sdk-v2'
import { type Availability, MIN_STOCK_THRESHOLD } from '@propeller-commerce/propeller-v2-core-ui'
import { useAuthStore } from '@/stores/auth'
import { useCartStore } from '@/stores/cart'
import { useLanguageStore } from '@/stores/language'
import { useSsrCatalogStore } from '@/stores/ssrCatalog'
import { configuration, localizeHref, portalMode } from '@/lib/config'
import { pricesHidden } from '@/lib/catalog/hidePrices'
import { parseFiltersFromQuery, parseAvailability, serializeAvailability } from '@/lib/listingParams'
import { buildJsonLdContext } from '@/lib/seo'
import { GridFiltersPanel, GridPagination, GridTitle, GridToolbar, ItemListJsonLd, ProductGrid } from '@propeller-commerce/propeller-v2-vue-ui'
import { useTranslations } from '@/lib/i18n/composable'
import { track } from '@/lib/tracking/bus'
import { brandEntityId } from '@/lib/tracking/brandEntityId'
import { trackAddToCart, trackSelectItem, trackViewItemList } from '@/lib/tracking/events'

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const priceSortHidden = computed(() => pricesHidden(portalMode, authStore.isAuthenticated))
const cartStore = useCartStore()
const languageStore = useLanguageStore()

const t = useTranslations('SearchPage')
const errorLabels = useTranslations('ErrorPages')
const gridTitleLabels = useTranslations('GridTitle')
const gridFiltersLabels = useTranslations('GridFilters')
const gridToolbarLabels = useTranslations('GridToolbar')
const productGridLabels = useTranslations('ProductGrid')
const productCardLabels = useTranslations('ProductCard')
const clusterCardLabels = useTranslations('ClusterCard')
const itemStockLabels = useTranslations('ItemStock')
const addToCartLabels = useTranslations('AddToCart')
const productPriceLabels = useTranslations('ProductPrice')
const gridPaginationLabels = useTranslations('GridPagination')

/** Cards show stock, so the availability filter is offered too. */
const SHOW_STOCK = true

/** Exact manufacturer name, untrimmed (the listing matches it exactly); vue-router has already URL-decoded the param. */
const brand = computed(() => String(route.params.name || ''))

const ssrCatalog = useSsrCatalogStore()
function seededFor(path: string): ProductsResponse | null {
  const s = ssrCatalog.peekSeed(path)
  return s?.kind === 'brand' ? (s.data as ProductsResponse) : null
}
const seededResponse = seededFor(route.fullPath)
/** The server's verdict (did it narrow the listing upstream) for the URL it rendered. */
function verdictFor(path: string): { path: string; filtered: boolean } | null {
  const s = ssrCatalog.peekSeed(path)
  return s?.kind === 'brand' ? { path, filtered: s.filtered } : null
}
const serverVerdict = ref(verdictFor(route.fullPath))

const productsResponse = ref<ProductsResponse | null>(seededResponse)
const gridFilters = ref<AttributeFilter[]>((seededResponse?.filters as AttributeFilter[] | undefined) ?? [])
function derivePriceBounds(resp: ProductsResponse | null): { min: number; max: number } | null {
  if (!resp) return null
  const aggMax = resp.maxPrice
  if (typeof aggMax === 'number' && aggMax > 0) return { min: resp.minPrice ?? 0, max: aggMax }
  const prices = ((resp.items ?? []) as Product[])
    .map((p) => p?.price?.gross ?? p?.price?.net)
    .filter((n): n is number => typeof n === 'number' && n > 0)
  if (!prices.length) return null
  return { min: Math.floor(Math.min(...prices)), max: Math.ceil(Math.max(...prices)) }
}
const seededBounds = derivePriceBounds(seededResponse)
const priceBoundsMin = ref<number | undefined>(seededBounds?.min)
const priceBoundsMax = ref<number | undefined>(seededBounds?.max)
const itemsFound = ref(seededResponse?.itemsFound ?? 0)
const filtersLoading = ref(false)

const usingServerData = ref(!!seededResponse)
const seededItems = computed<(Product | Cluster)[]>(
  () => (productsResponse.value?.items ?? []) as (Product | Cluster)[],
)
const jsonLdContext = computed(() =>
  buildJsonLdContext({ language: languageStore.language, user: authStore.user as any }),
)
const jsonLdFirstPage = computed(() => seededItems.value as Product[])
const controlledProducts = computed<(Product | Cluster)[] | undefined>(() =>
  usingServerData.value ? seededItems.value : undefined,
)
function markUserInteracted(): void {
  if (usingServerData.value) usingServerData.value = false
}

function readNumberQuery(value: any): number | undefined {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string' || raw === '') return undefined
  const n = parseFloat(raw)
  return Number.isFinite(n) ? n : undefined
}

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

function pageHref(page: number): string {
  return router.resolve({ path: route.path, query: buildListingQuery(page) }).href
}

function syncStateToUrl() {
  markUserInteracted()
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
    if (JSON.stringify(nextFilters) !== JSON.stringify(filters.value)) filters.value = nextFilters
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

// Brand → brand navigation reuses this instance; reset state from the new URL.
watch(brand, (next, prev) => {
  if (next === prev) return
  const nextSeeded = seededFor(route.fullPath)
  productsResponse.value = nextSeeded
  gridFilters.value = (nextSeeded?.filters as AttributeFilter[] | undefined) ?? []
  itemsFound.value = nextSeeded?.itemsFound ?? 0
  const nextBounds = derivePriceBounds(nextSeeded)
  priceBoundsMin.value = nextBounds?.min
  priceBoundsMax.value = nextBounds?.max
  filters.value = parseFiltersFromQuery(route.query as any)
  minPrice.value = readNumberQuery(route.query.minPrice)
  maxPrice.value = readNumberQuery(route.query.maxPrice)
  const resetAvailability = parseAvailability(route.query.availability as string | string[] | undefined)
  availability.value = resetAvailability.availability
  minStock.value = resetAvailability.minStock
  currentPage.value = readNumberQuery(route.query.page) ?? 1
  clearSignal.value++
  usingServerData.value = !!nextSeeded
  serverVerdict.value = verdictFor(route.fullPath)
})

// A viewer who may not see prices sends no price range (the proxy strips it), so it narrows nothing.
const hasActiveFilters = computed(
  () =>
    Object.keys(filters.value).length > 0 ||
    (!priceSortHidden.value && (minPrice.value !== undefined || maxPrice.value !== undefined)) ||
    availability.value !== 'all',
)
// The brand has no products at all — filters can't be the cause. On the URL the server rendered, its
// verdict decides (as it did the 404), so the SSR HTML and hydration agree whatever the client's auth.
const hasNoResults = computed(() => {
  if (filtersLoading.value || itemsFound.value !== 0 || productsResponse.value === null) return false
  const verdict = serverVerdict.value
  return verdict && verdict.path === route.fullPath ? !verdict.filtered : !hasActiveFilters.value
})

const activeTextFilters = computed<ProductTextFilterInput[]>(() =>
  Object.entries(filters.value)
    .filter(([, values]) => values.length > 0)
    .map(([name, values]) => ({ name, values, exclude: false, type: AttributeType.TEXT })),
)

useHead({
  title: computed(() => t.value.brandSeoTitle.replace('{brand}', () => brand.value.trim())),
})

const brandSource = computed(() => ({ type: 'brand' as const, id: brandEntityId(brand.value), name: brand.value, page: currentPage.value }))

watch(
  [brand, filtersLoading, productsResponse, itemsFound, currentPage],
  () => {
    if (filtersLoading.value || productsResponse.value === null) return
    trackViewItemList(
      brandSource.value,
      itemsFound.value,
      seededItems.value.length,
      seededItems.value,
      { language: languageStore.language, offset: productsResponse.value?.offset },
    )
  },
  { immediate: true },
)

watch(
  brand,
  (name) => {
    track(
      'page_viewed',
      {
        page_type: 'brand',
        entity_type: 'brand',
        entity_id: name ? brandEntityId(name) : null,
        entity_name: name || null,
        path: '/brand',
      },
      `page_viewed:brand:${name}`,
    )
  },
  { immediate: true },
)

function handleAddToCart(cart: Cart, item?: CartMainItem) {
  cartStore.setCart(cart)
  trackAddToCart(brandSource.value, item, cart, null, languageStore.language)
}

function handleProductClick(product: Product) {
  trackSelectItem(brandSource.value, product, null, languageStore.language)
  router.push(configuration.urls.getProductUrl(product, languageStore.language))
}

function handleClusterClick(cluster: Cluster) {
  trackSelectItem(brandSource.value, cluster, null, languageStore.language)
  router.push(configuration.urls.getClusterUrl(cluster, languageStore.language))
}

function handleFiltersChange(f: AttributeFilter[]) { gridFilters.value = f }
function handleItemsFoundChange(count: number) { itemsFound.value = count }
function handleLoadingChange(loading: boolean) { filtersLoading.value = loading }
function handleProductGridPageChange(p: number) { currentPage.value = p }
function handleProductsResponse(r: ProductsResponse) { productsResponse.value = r }

function handlePriceBoundsChange(min: number, max: number) {
  if (priceBoundsMin.value === undefined) priceBoundsMin.value = min
  if (priceBoundsMax.value === undefined) priceBoundsMax.value = max
}

function setFilterValues(name: string, values: string[]) {
  const updated = { ...filters.value }
  if (values.length === 0) delete updated[name]
  else updated[name] = values
  filters.value = updated
  currentPage.value = 1
  syncStateToUrl()
}

function handleFilterChange(filter: AttributeFilter, value: string | number) {
  const name = filter.attributeDescription?.name || ''
  const current = filters.value[name] || []
  const valueStr = String(value)
  setFilterValues(name, current.includes(valueStr) ? current.filter((v) => v !== valueStr) : [...current, valueStr])
}

function handleFilterRemove(filterName: string, value: string) {
  setFilterValues(filterName, (filters.value[filterName] || []).filter((v) => v !== value))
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

function handleGridPaginationPageChange(page: number) {
  currentPage.value = page
  syncStateToUrl()
}

onMounted(() => {
  ssrCatalog.consumeSeed(route.fullPath)
})
</script>
