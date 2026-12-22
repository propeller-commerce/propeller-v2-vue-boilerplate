<template>
  <div class="py-8 bg-background">
    <div class="container-width">
      <!-- schema.org ItemList of the SSR first-page products. -->
      <ItemListJsonLd
        v-if="jsonLdFirstPage.length"
        :products="jsonLdFirstPage"
        :context="jsonLdContext"
      />
      <Breadcrumbs
        v-if="category"
        :categoryPath="(category as any).categoryPath || []"
        :currentCategory="category as Category"
        :showCurrent="true"
        :labels="breadcrumbsLabels"
      />

      <GridTitle :title="getCategoryName()" :labels="gridTitleLabels" />

      <CategoryDescription
        v-if="category"
        :category="category as Category"
        :labels="categoryDescriptionLabels"
      />

      <!-- Hybrid SSR island. The grid is now server-rendered too — when a
           seed is available we hand the items array to <ProductGrid> via the
           controlled `products` prop and the component skips its internal
           fetch. The first paint shows real product cards. As soon as the
           user changes a filter/sort/page `usingServerData` flips to false,
           we drop the prop, and the grid resumes its own fetching. Matches
           propeller-next's CategoryIsland posture exactly. -->
      <div class="flex flex-col lg:flex-row gap-8 mt-4">
        <!-- Filters: inline sidebar at lg+, slide-in drawer below lg -->
        <GridFiltersPanel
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

        <!-- Products Area -->
        <div class="flex-1 w-full min-w-0">
          <div
            class="sticky top-20 z-30 bg-background/95 backdrop-blur py-2 lg:static lg:bg-transparent lg:py-0 mb-2"
          >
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
              :onViewChange="
                (mode: string) => (viewMode = mode as 'grid' | 'list')
              "
              :onOffsetChange="handleOffsetChange"
              :onSortChange="handleSortChange"
              :onFilterRemove="handleFilterRemove"
              :onPriceFilterRemove="handlePriceFilterRemove"
              :onAvailabilityFilterRemove="handleAvailabilityFilterRemove"
              :onClearFilters="handleClearFilters"
              :labels="gridToolbarLabels"
            />
          </div>

          <ProductGrid
            :products="controlledProducts"
            :categoryId="categoryId"
            :columns="viewMode === 'list' ? 1 : 3"
            :cartId="cartStore.cartId || undefined"
            :createCart="true"
            :showModal="true"
            :textFilters="activeTextFilters"
            :showPrice="true"
            :showStock="SHOW_STOCK"
            :showAvailability="false"
            :allowAllCategories="true"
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
            :onCategoryChange="handleCategoryChange"
            :onCartCreated="(cart: Cart) => cartStore.setCart(cart)"
            :afterAddToCart="handleAddToCart"
            :onProductClick="handleProductClick"
            :onClusterClick="handleClusterClick"
            :onProceedToCheckout="
              () =>
                router.push(localizeHref('/checkout', languageStore.language))
            "
            :onRequestQuoteClick="
              () =>
                router.push(
                  localizeHref('/checkout?mode=quote', languageStore.language),
                )
            "
            :labels="productGridLabels"
            :productCardLabels="productCardLabels"
            :clusterCardLabels="clusterCardLabels"
            :stockLabels="itemStockLabels"
            :addToCartLabels="addToCartLabels"
            :priceLabels="productPriceLabels"
          />
          
          <div class="flex justify-center gap-2 mt-12">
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
import { ref, computed, watch, onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useHead } from "@unhead/vue";
import { type AttributeFilter, AttributeType, Cart, type CartMainItem, type Category, Cluster, Contact, Customer, Product, ProductSortField, type ProductsResponse, type ProductTextFilterInput, SortOrder } from "@propeller-commerce/propeller-sdk-v2";
import { type Availability, MIN_STOCK_THRESHOLD } from "@propeller-commerce/propeller-v2-core-ui";
import { useAuthStore } from "@/stores/auth";
import { useCartStore } from "@/stores/cart";
import { useCompanyStore } from "@/stores/company";
import { usePriceStore } from "@/stores/price";
import { useLanguageStore } from "@/stores/language";
import { useSsrCatalogStore } from "@/stores/ssrCatalog";
import { graphqlClient } from "@/lib/api";
import { configuration, localizeHref, portalMode } from "@/lib/config";
import { pricesHidden } from "@/lib/catalog/hidePrices";
import { parseFiltersFromQuery, parseAvailability, serializeAvailability } from "@/lib/listingParams";
import { resolveSeoTitle, resolveSeoDescription, resolveSeoKeywords, resolveCanonicalUrl, buildJsonLdContext } from "@/lib/seo";

import { Breadcrumbs, CategoryDescription, GridFiltersPanel, GridPagination, GridTitle, GridToolbar, ItemListJsonLd, ProductGrid } from '@propeller-commerce/propeller-v2-vue-ui';
import { useTranslations } from '@/lib/i18n/composable';
import { track } from '@/lib/tracking/bus'
import { trackAddToCart, trackSelectItem, trackViewItemList } from '@/lib/tracking/events'

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
// No price sort for a visitor who sees no prices (semi-closed and closed guests).
const priceSortHidden = computed(() => pricesHidden(portalMode, authStore.isAuthenticated));
const cartStore = useCartStore();
const companyStore = useCompanyStore();
const priceStore = usePriceStore();
const languageStore = useLanguageStore();

const breadcrumbsLabels = useTranslations('Breadcrumbs');
const gridTitleLabels = useTranslations('GridTitle');
const categoryDescriptionLabels = useTranslations('CategoryDescription');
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

// Derived from route — ProductGrid fetches internally using this
const categoryId = computed(() => parseInt(route.params.id as string));

// SSR seed: the route's `ssrPrefetch` loader fetched the full Category (incl.
// its first product page + filter facets) and stashed it in the ssrCatalog
// store. Consuming it here means the breadcrumbs/title/description shell —
// and the <head> tags below — server-render real content for SEO.
const ssrCatalog = useSsrCatalogStore();
// peekSeed (not takeSeed): the SSR render and the client's hydration render
// must read the same value, or the resulting DOM differs and Vue warns about
// a hydration mismatch. The post-hydration consumeSeed call below clears the
// entry so a later client-side navigation back to this route fetches fresh.
const seed = ssrCatalog.peekSeed(route.fullPath);
const seededCategory =
  seed?.kind === "category" ? (seed.data as Category) : null;

// `category` starts from the SSR seed so it is non-null on the server render.
const category = ref<Category | null>(seededCategory);
// Seed the products + filters too, from the category the server already
// fetched, so first paint has data before ProductGrid's client fetch returns.
const seededProducts =
  (seededCategory?.products as ProductsResponse | undefined) ?? null;
const productsResponse = ref<ProductsResponse | null>(seededProducts);
const gridFilters = ref<AttributeFilter[]>(
  (seededProducts?.filters as AttributeFilter[] | undefined) ?? [],
);

// Controlled-mode seam (mirrors React's CategoryIsland `usingServerData`).
// While true and the SSR seed exists, ProductGrid receives the items array via
// :products and its internal fetch is skipped — so the SSR HTML renders real
// product cards. The first user interaction (filter / sort / page) flips this
// to false, the prop becomes undefined, and the grid resumes its own fetching
// for every subsequent change.
const usingServerData = ref(!!seededProducts);
// Derive from the reactive productsResponse — not a snapshot — so SPA
// navigation to a different category replaces the items as soon as
// ProductGrid emits :onProductsResponse.
const seededItems = computed<(Product | Cluster)[]>(
  () => (productsResponse.value?.items ?? []) as (Product | Cluster)[]
);

// schema.org ItemList of the first-page items. Built once from the SSR seed
// — filter/sort/page navigation does NOT re-emit (crawlers see this snapshot).
const jsonLdContext = computed(() =>
  buildJsonLdContext({
    language: languageStore.language,
    user: authStore.user as any,
  }),
);
const jsonLdFirstPage = computed(() => seededItems.value as Product[]);
const controlledProducts = computed<(Product | Cluster)[] | undefined>(() =>
  usingServerData.value ? seededItems.value : undefined,
);
function markUserInteracted(): void {
  if (usingServerData.value) usingServerData.value = false;
}
function derivePriceBounds(resp: ProductsResponse | null): { min: number; max: number } | null {
  if (!resp) return null;
  const aggMax = resp.maxPrice;
  if (typeof aggMax === 'number' && aggMax > 0) return { min: resp.minPrice ?? 0, max: aggMax };
  const prices = ((resp.items ?? []) as Product[])
    .map((p) => p?.price?.gross ?? p?.price?.net)
    .filter((n): n is number => typeof n === 'number' && n > 0);
  if (!prices.length) return null;
  return { min: Math.floor(Math.min(...prices)), max: Math.ceil(Math.max(...prices)) };
}

const seededBounds = derivePriceBounds(seededProducts);
const priceBoundsMin = ref<number | undefined>(seededBounds?.min);
const priceBoundsMax = ref<number | undefined>(seededBounds?.max);
const itemsFound = ref((seededProducts?.itemsFound as number | undefined) ?? 0);
const filtersLoading = ref(false);

function readNumberQuery(value: any): number | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string' || raw === '') return undefined;
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : undefined;
}

// Local filter / pagination state — initialised from URL so back-navigation restores
const filters = ref<Record<string, string[]>>(parseFiltersFromQuery(route.query as any));
const minPrice = ref<number | undefined>(readNumberQuery(route.query.minPrice));
const maxPrice = ref<number | undefined>(readNumberQuery(route.query.maxPrice));
const initialAvailability = parseAvailability(route.query.availability as string | string[] | undefined);
const availability = ref<Availability>(initialAvailability.availability);
const minStock = ref<number>(initialAvailability.minStock);
const clearSignal = ref(0);
const currentPage = ref(readNumberQuery(route.query.page) ?? 1);
const offset = ref(readNumberQuery(route.query.offset) ?? 12);
const sortField = ref<string>(
  (route.query.sortField as string) || ProductSortField.CATEGORY_ORDER,
);
const sortOrder = ref<string>(
  (route.query.sortOrder as string) || SortOrder.DESC,
);
const viewMode = ref<"grid" | "list">("list");

// Sync local state to URL — uses router.push so each navigation enters history
// and the browser back button can restore the filtered view after visiting a product.
let suppressQuerySync = false;
/** The listing query for the current state, with `page` optionally overridden. */
function buildListingQuery(pageOverride?: number): Record<string, string> {
  const page = pageOverride ?? currentPage.value;
  const query: Record<string, string> = {};
  if (page > 1) query.page = String(page);
  for (const [key, values] of Object.entries(filters.value)) {
    if (values.length > 0) query[key] = JSON.stringify(values);
  }
  if (minPrice.value !== undefined) query.minPrice = String(minPrice.value);
  if (maxPrice.value !== undefined) query.maxPrice = String(maxPrice.value);
  const availabilityParam = serializeAvailability(availability.value, minStock.value);
  if (availabilityParam !== undefined) query.availability = availabilityParam;
  if (offset.value !== 12) query.offset = String(offset.value);
  if (sortField.value !== ProductSortField.CATEGORY_ORDER) query.sortField = sortField.value;
  if (sortOrder.value !== SortOrder.DESC) query.sortOrder = sortOrder.value;
  return query;
}

/** The href for a page of the current listing, everything else unchanged. */
function pageHref(page: number): string {
  return router.resolve({ path: route.path, query: buildListingQuery(page) }).href;
}

function syncStateToUrl() {
  // First user-driven change → hand control back to ProductGrid's internal
  // fetcher. From this point on the SSR-seeded items are stale (the URL no
  // longer matches them) and the grid must re-query.
  markUserInteracted();
  const query = buildListingQuery();
  const currentJson = JSON.stringify(route.query);
  const nextJson = JSON.stringify(query);
  if (currentJson === nextJson) return;
  suppressQuerySync = true;
  router.push({ path: route.path, query }).finally(() => {
    suppressQuerySync = false;
  });
}

// Restore state when the user navigates via back/forward (route.query changes externally)
watch(
  () => route.query,
  (q) => {
    if (suppressQuerySync) return;
    const nextFilters = parseFiltersFromQuery(q as any);
    if (JSON.stringify(nextFilters) !== JSON.stringify(filters.value)) {
      filters.value = nextFilters;
    }
    minPrice.value = readNumberQuery(q.minPrice);
    maxPrice.value = readNumberQuery(q.maxPrice);
    const nextAvailability = parseAvailability(q.availability as string | string[] | undefined);
    availability.value = nextAvailability.availability;
    minStock.value = nextAvailability.minStock;
    currentPage.value = readNumberQuery(q.page) ?? 1;
    offset.value = readNumberQuery(q.offset) ?? 12;
    sortField.value = (q.sortField as string) || ProductSortField.CATEGORY_ORDER;
    sortOrder.value = (q.sortOrder as string) || SortOrder.DESC;
  },
);

// SPA-nav between categories. Vue Router reuses the same CategoryView
// component instance when only :id/:slug change — setup() does not re-run,
// so the seeded category/products/usingServerData refs would stay frozen
// at the first-visit values without this. Re-peek the SSR store, reset all
// dependent state, and re-arm controlled-mode if a new seed exists.
// Mirrors the propeller-nuxt fix in app/pages/category/[id]/[slug].vue.
watch(
  () => route.fullPath,
  () => {
    const nextSeed = ssrCatalog.peekSeed(route.fullPath);
    const nextSeededCategory =
      nextSeed?.kind === "category" ? (nextSeed.data as Category) : null;
    category.value = nextSeededCategory;
    const nextSeededProducts =
      (nextSeededCategory?.products as ProductsResponse | undefined) ?? null;
    productsResponse.value = nextSeededProducts;
    gridFilters.value =
      (nextSeededProducts?.filters as AttributeFilter[] | undefined) ?? [];
    itemsFound.value =
      (nextSeededProducts?.itemsFound as number | undefined) ?? 0;
    const nextBounds = derivePriceBounds(nextSeededProducts);
    priceBoundsMin.value = nextBounds?.min;
    priceBoundsMax.value = nextBounds?.max;
    // If we have a fresh server-side seed for the new route, re-arm
    // controlled mode so the grid shows it directly. Otherwise drop the
    // controlled prop so ProductGrid resumes its own fetch.
    usingServerData.value = !!nextSeededProducts;
  },
);

// Convert local filters state → ProductGrid textFilters prop format
const activeTextFilters = computed<ProductTextFilterInput[]>(() =>
  Object.entries(filters.value)
    .filter(([, values]) => values.length > 0)
    .map(([name, values]) => ({
      name,
      values,
      exclude: false,
      type: AttributeType.TEXT,
    })),
);

// A category with no name in this language (names are fetched for the active
// language only) falls back to the URL slug, as propeller-nuxt does, so the
// grid heading is never empty.
function getCategoryName(): string {
  const slug = String(route.params.slug ?? "");
  if (!category.value) return slug;
  const nameArr = category.value.names ?? [];
  const match = nameArr.find((n) => n.language === languageStore.language);
  return match?.value || nameArr[0]?.value || slug;
}

// SEO <head> — driven by the (SSR-seeded) category. Reactive: a client-side
// category switch updates the title without a reload. Server-rendered into
// the initial HTML so crawlers see the right title/description/canonical/og:*.
//
// Title + description are computed once and reused for og:title / og:description
// so the meta tags can't drift from the visible <title>.
const seoTitle = computed(
  () =>
    resolveSeoTitle(
      category.value?.metadataTitles,
      category.value?.names,
      languageStore.language,
    ) || getCategoryName() || "Category",
);
const seoDescription = computed(
  () =>
    resolveSeoDescription(
      category.value?.metadataDescriptions,
      [category.value?.shortDescriptions, category.value?.descriptions],
      languageStore.language,
    ) || "",
);
const seoKeywords = computed(
  () =>
    resolveSeoKeywords(
      category.value?.metadataKeywords,
      languageStore.language,
    ) || "",
);
const seoCanonical = computed(() =>
  resolveCanonicalUrl(category.value?.metadataCanonicalUrls, languageStore.language),
);
useHead({
  title: seoTitle,
  meta: [
    { name: "description", content: seoDescription },
    { name: "keywords", content: seoKeywords },
    { property: "og:title", content: seoTitle },
    { property: "og:description", content: seoDescription },
    { property: "og:type", content: "website" },
    // Twitter card: `summary` (no image) — categories rarely have a single
    // representative image, so we don't try to pick one.
    { name: "twitter:card", content: "summary" },
    { name: "twitter:title", content: seoTitle },
    { name: "twitter:description", content: seoDescription },
  ],
  link: computed(() =>
    // Omit the canonical link entirely when there's no curated URL —
    // a `<link rel="canonical">` with an empty href is worse than no tag.
    seoCanonical.value ? [{ rel: "canonical", href: seoCanonical.value }] : [],
  ),
});

// ── Category tracking ──────────────────────────────────────────────
//
// The surface this view represents. Passed into the grid callbacks so an
// add-to-cart from a category listing is distinguishable from the same product
// added on its PDP.
const categorySource = computed(() => ({
  type: 'category' as const,
  id: Number.isFinite(categoryId.value) ? categoryId.value : null,
  name: getCategoryName() || null,
  page: currentPage.value,
}));

// Self-reported `page_viewed` — carries the entity id and name, which is why
// the generic router hook skips this route (`lib/tracking/pageType.ts`).
watch(
  [categoryId, category],
  () => {
    if (!Number.isFinite(categoryId.value)) return;
    track(
      'page_viewed',
      {
        page_type: 'category',
        entity_type: 'category',
        entity_id: categoryId.value,
        entity_name: getCategoryName() || null,
      },
      `page_viewed:category:${categoryId.value}`,
    );
  },
  { immediate: true },
);

// One `view_item_list` per rendered result set. `trackViewItemList` keys on the
// source + page, so a re-render or a filter round-trip that returns the same
// page does not inflate it.
watch(
  [productsResponse, itemsFound, currentPage],
  () => {
    if (filtersLoading.value || productsResponse.value === null) return;
    trackViewItemList(
      categorySource.value,
      itemsFound.value,
      seededItems.value.length,
      seededItems.value,
      { language: languageStore.language, offset: productsResponse.value?.offset },
    );
  },
  { immediate: true },
);

function handleAddToCart(cart: Cart, item?: CartMainItem) {
  cartStore.setCart(cart);
  trackAddToCart(categorySource.value, item, cart, null, languageStore.language);
}

function handleProductClick(product: Product) {
  // Before the navigation, not after: `router.push` tears this view down and
  // the bus's flush timer does not wait for the unmount.
  trackSelectItem(categorySource.value, product, null, languageStore.language);
  router.push(configuration.urls.getProductUrl(product, languageStore.language));
}

function handleClusterClick(cluster: Cluster) {
  trackSelectItem(categorySource.value, cluster, null, languageStore.language);
  router.push(configuration.urls.getClusterUrl(cluster, languageStore.language));
}

// ── ProductGrid callbacks ─────────────────────────────────────────────────────

function handleFiltersChange(f: AttributeFilter[]) {
  gridFilters.value = f;
}
function handleItemsFoundChange(count: number) {
  itemsFound.value = count;
}
function handleLoadingChange(loading: boolean) {
  filtersLoading.value = loading;
}
function handleProductGridPageChange(p: number) {
  currentPage.value = p;
}
function handleProductsResponse(r: ProductsResponse) {
  productsResponse.value = r;
}
function handleCategoryChange(c: Category) {
  category.value = c;
}

function handlePriceBoundsChange(min: number, max: number) {
  // Set bounds once on first fetch so filter slider has correct range
  if (priceBoundsMin.value === undefined) priceBoundsMin.value = min;
  if (priceBoundsMax.value === undefined) priceBoundsMax.value = max;
}

// ── GridFilters callbacks ─────────────────────────────────────────────────────

function handleFilterChange(filter: AttributeFilter, value: string | number) {
  const name = filter.attributeDescription?.name || "";
  const current = filters.value[name] || [];
  const valueStr = String(value);
  const next = current.includes(valueStr)
    ? current.filter((v) => v !== valueStr)
    : [...current, valueStr];
  if (next.length === 0) {
    const updated = { ...filters.value };
    delete updated[name];
    filters.value = updated;
  } else {
    filters.value = { ...filters.value, [name]: next };
  }
  currentPage.value = 1;
  syncStateToUrl();
}

function handleFilterRemove(filterName: string, value: string) {
  const current = filters.value[filterName] || [];
  const next = current.filter((v) => v !== value);
  if (next.length === 0) {
    const updated = { ...filters.value };
    delete updated[filterName];
    filters.value = updated;
  } else {
    filters.value = { ...filters.value, [filterName]: next };
  }
  currentPage.value = 1;
  syncStateToUrl();
}

function handlePriceFilterRemove() {
  minPrice.value = undefined;
  maxPrice.value = undefined;
  currentPage.value = 1;
  syncStateToUrl();
}

function handlePriceChange(min: number, max: number) {
  minPrice.value = min;
  maxPrice.value = max;
  currentPage.value = 1;
  syncStateToUrl();
}

function handleAvailabilityChange(sel: Availability, newMinStock: number) {
  availability.value = sel;
  minStock.value = newMinStock;
  currentPage.value = 1;
  syncStateToUrl();
}

function handleAvailabilityFilterRemove() {
  handleAvailabilityChange('all', MIN_STOCK_THRESHOLD);
}

function handleClearFilters() {
  filters.value = {};
  minPrice.value = undefined;
  maxPrice.value = undefined;
  availability.value = 'all';
  minStock.value = MIN_STOCK_THRESHOLD;
  clearSignal.value++;
  currentPage.value = 1;
  syncStateToUrl();
}

// ── GridToolbar callbacks ─────────────────────────────────────────────────────

function handleOffsetChange(val: number) {
  offset.value = val;
  currentPage.value = 1;
  syncStateToUrl();
}

function handleSortChange(field: string, order?: string) {
  sortField.value = field;
  if (order) sortOrder.value = order;
  currentPage.value = 1;
  syncStateToUrl();
}

// ── GridPagination callback ───────────────────────────────────────────────────

function handleGridPaginationPageChange(page: number) {
  currentPage.value = page;
  syncStateToUrl();
}

// Post-hydration: discard the seed so a later client-side navigation back to
// this route falls back to a client fetch (the cached items would be stale by
// then). This runs only on the client because Vue does not call onMounted
// during server rendering, which is exactly the contract we want.
onMounted(() => {
  ssrCatalog.consumeSeed(route.fullPath);
});

// Reset state when navigating to a different category
watch(
  () => route.params.id,
  (newId, oldId) => {
    if (newId === oldId) return;
    category.value = null;
    productsResponse.value = null;
    filters.value = parseFiltersFromQuery(route.query as any);
    gridFilters.value = [];
    priceBoundsMin.value = undefined;
    priceBoundsMax.value = undefined;
    minPrice.value = readNumberQuery(route.query.minPrice);
    maxPrice.value = readNumberQuery(route.query.maxPrice);
    const resetAvailability = parseAvailability(route.query.availability as string | string[] | undefined);
    availability.value = resetAvailability.availability;
    minStock.value = resetAvailability.minStock;
    currentPage.value = readNumberQuery(route.query.page) ?? 1;
    clearSignal.value++;
    // Drop the controlled-products seam — the seeded items belong to the
    // previous category; the grid must fetch the new one itself.
    markUserInteracted();
  },
);
</script>
