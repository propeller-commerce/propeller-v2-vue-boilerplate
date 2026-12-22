<template>
  <div class="py-12 bg-background">
    <div class="container-width max-w-5xl">
      <!-- Loading -->
      <div v-if="loading" class="flex justify-center py-24">
        <div
          class="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"
        ></div>
      </div>

      <!-- Not found — also covers a product outside the visitor's assortment,
           so this must never echo the resolver's message. -->
      <div v-else-if="notFound" class="text-center py-24">
        <h1 class="text-3xl font-bold text-foreground mb-4">
          {{ errorLabels.notFoundTitle }}
        </h1>
        <p class="text-muted-foreground mb-6">
          {{ errorLabels.notFoundMessage }}
        </p>
        <button
          @click="router.back()"
          class="text-primary hover:underline"
        >
          {{ t.goBack }}
        </button>
      </div>

      <!-- Error -->
      <div v-else-if="error" class="text-center py-24 text-destructive">
        <p>{{ error }}</p>
        <button
          @click="router.back()"
          class="mt-4 text-primary hover:underline"
        >
          {{ t.goBack }}
        </button>
      </div>

      <template v-else-if="product">
        <!-- schema.org Product structured data for Google Rich Results.
             Renders as a `<script type="application/ld+json">` in the DOM. -->
        <ProductJsonLd :product="(product as Product)" :context="jsonLdContext" />
        <!-- Breadcrumbs -->
        <div class="mb-6">
          <Breadcrumbs
            :categoryPath="(product.categoryPath as Category[]) || []"
            :currentCategory="(product as any).category || undefined"
            :currentLabel="productName"
            :labels="breadcrumbsLabels"
          />
        </div>

        <!-- Main Grid -->
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-8 mb-12">
          <!-- Gallery -->
          <div class="bg-card rounded-[var(--radius-container)] shadow p-6">
            <ProductGallery :images="images" :labels="productGalleryLabels" />
          </div>

          <!-- Info -->
          <div class="flex flex-col gap-4">
            <ProductInfo
              :product="product as Product"
              :includeTax="priceStore.includeTax"
            />

            <div v-if="brandName" class="propeller-product-info__brand text-sm text-muted-foreground">
              {{ t.brand ?? 'Brand' }}:
              <RouterLink
                :to="configuration.urls.getBrandUrl(product?.manufacturer ?? '', languageStore.language)"
                class="text-primary hover:underline"
              >{{ brandName }}</RouterLink>
            </div>

            <ProductPrice
              :product="product as Product"
              :price="product.price as SDKProductPrice"
              :includeTax="priceStore.includeTax"
              :labels="productPriceLabels"
              :priceOnRequest="priceOnRequest"
            />

            <div
              v-if="surchargeLines.length > 0"
              class="propeller-product-surcharges text-sm text-muted-foreground"
            >
              <span class="font-medium">Additional surcharges:</span>
              <ul class="propeller-product-surcharges__list mt-1 space-y-0.5">
                <li
                  v-for="(line, idx) in surchargeLines"
                  :key="idx"
                  class="propeller-product-surcharges__item"
                >
                  {{ line }}
                </li>
              </ul>
            </div>

            <ProductBulkPrices
              v-if="product.price"
              :product="product as Product"
              :bulkPrices="product.bulkPrices as SDKProductPrice[]"
              :includeTax="priceStore.includeTax"
              :labels="productBulkPricesLabels"
            />

            <ProductShortDescription :product="product as Product | Cluster" />

            <ItemStock
              v-if="product.inventory"
              :inventory="product.inventory as ProductInventory"
              :showAvailability="false"
              :labels="itemStockLabels"
            />

            <!-- Semi-closed and not logged in: no quantity field and no
                 add-to-cart, or an anonymous visitor can order at a price the
                 page refuses to show them (PWP-1051). -->
            <div v-if="hideForAnonymous" class="mt-4">
              <LoginToOrderButton
                :labels="addToCartLabels"
                :onLoginClick="() => router.push(localizeHref('/login', languageStore.language))"
              />
            </div>

            <!-- Orderable first, then the display mode: a non-orderable
                 product gets no control, and a quoted price replaces
                 add-to-cart rather than joining it. -->
            <div v-else-if="priceOnRequest && product.orderable !== 'N'" class="mt-4">
              <RequestPriceButton
                :labels="priceRequestLabels"
                :isAuthenticated="!!authStore.user"
                :onLoginClick="() => router.push(localizeHref('/login', languageStore.language))"
                :added="priceRequest.ready.value && priceRequest.has(product.sku || '')"
                :onRequestPrice="handleRequestPrice"
              />
            </div>

            <div v-else-if="product.orderable !== 'N'" class="flex items-center gap-2 mt-4">
              <AddToCart
                :product="product as Product"
                :cartId="cartStore.cartId || undefined"
                :createCart="true"
                :showModal="true"
                :className="'flex items-center w-full gap-2'"
                :enableIncrementDecrement="true"
                :onCartCreated="(cart: any) => cartStore.setCart(cart)"
                :afterAddToCart="handlePdpAddToCart"
                :onProceedToCheckout="() => router.push(localizeHref('/checkout', languageStore.language))"
                :onRequestQuoteClick="() => router.push(localizeHref('/checkout?mode=quote', languageStore.language))"
                :labels="addToCartLabels"
              />
              <AddToFavorite
                v-if="authStore.user"
                :productId="product.productId"
                :onFavoriteChanged="(change) => { void authStore.refreshUser(); if (change) trackFavoriteChange(change); }"
                :labels="addToFavoriteLabels"
              />
            </div>
          </div>
        </div>

        <!-- Tabs -->
        <div class="mb-6">
          <ProductTabs
            :product="product as Product"
            :productId="product.productId"
            :labels="productTabsLabels"
          />
        </div>

        <!-- Bundles -->
        <ProductBundles
          :productId="product.productId"
          :cartId="cartStore.cartId || undefined"
          taxZone="NL"
          :createCart="true"
          :showIndividualItems="true"
          :showModal="true"
          :onCartCreated="(cart: Cart) => cartStore.setCart(cart)"
          :afterBundleAddToCart="(cart: Cart) => cartStore.setCart(cart)"
          :onProceedToCheckout="() => router.push(localizeHref('/checkout', languageStore.language))"
          :labels="productBundlesLabels"
        />

        <!-- Cross-sell sliders: one section per type. Passing multiple types
             to a single ProductSlider merges them into one section, which is
             NOT the UX we want — keep the array literal scoped to one type. -->
        <ProductSlider
          v-for="type in CROSS_SELLS"
          :key="type"
          :cartId="cartStore.cartId || undefined"
          :crossUpsellTypes="[type]"
          :productId="product.productId"
          :showAvailability="false"
          :showStock="true"
          :showModal="true"
          :createCart="true"
          :onCartCreated="(cart: Cart) => cartStore.setCart(cart)"
          :afterAddToCart="(cart: Cart) => cartStore.setCart(cart)"
          :onProceedToCheckout="() => router.push(localizeHref('/checkout', languageStore.language))"
          :onRequestQuoteClick="() => router.push(localizeHref('/checkout?mode=quote', languageStore.language))"
          :onProductClick="
            (p: Product) =>
              router.push(
                configuration.urls.getProductUrl(p, languageStore.language),
              )
          "
          :onClusterClick="
            (c: Cluster) =>
              router.push(
                configuration.urls.getClusterUrl(c, languageStore.language),
              )
          "
          :labels="productSliderLabels"
          :productCardLabels="productCardLabels"
          :clusterCardLabels="clusterCardLabels"
          :stockLabels="itemStockLabels"
          :addToCartLabels="addToCartLabels"
          :priceLabels="productPriceLabels"
        />

        <RecentlyViewed
          :productId="product.productId"
          :cartId="cartStore.cartId || undefined"
          taxZone="NL"
          :showAvailability="false"
          :showStock="true"
          :showModal="true"
          :createCart="true"
          :onCartCreated="(cart: Cart) => cartStore.setCart(cart)"
          :afterAddToCart="(cart: Cart) => cartStore.setCart(cart)"
          :onProceedToCheckout="() => router.push(localizeHref('/checkout', languageStore.language))"
          :onRequestQuoteClick="() => router.push(localizeHref('/checkout?mode=quote', languageStore.language))"
          :onProductClick="(p: Product) => router.push(configuration.urls.getProductUrl(p, languageStore.language))"
          :onClusterClick="(c: Cluster) => router.push(configuration.urls.getClusterUrl(c, languageStore.language))"
          :labels="recentlyViewedLabels"
          :productCardLabels="productCardLabels"
          :clusterCardLabels="clusterCardLabels"
          :stockLabels="itemStockLabels"
          :addToCartLabels="addToCartLabels"
          :priceLabels="productPriceLabels"
        />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useHead } from "@unhead/vue";
import { Cart, type CartMainItem, Cluster, CrossupsellType, Inventory, ProductInventory } from "@propeller-commerce/propeller-sdk-v2";
import { isContentHidden } from "@propeller-commerce/propeller-v2-core-ui";
import { useAuthStore } from "@/stores/auth";
import { useCartStore } from "@/stores/cart";
import { useCompanyStore } from "@/stores/company";
import { usePriceStore } from "@/stores/price";
import { useLanguageStore } from "@/stores/language";
import { useSsrCatalogStore } from "@/stores/ssrCatalog";
import { graphqlClient, productService } from "@/lib/api";
import {
  configuration,
  imageVariantFiltersLarge,
  imageSearchFilters,
  localizeHref,
  portalMode,
} from "@/lib/config";
import { getLanguageString } from "@propeller-commerce/propeller-v2-vue-ui";
import { resolveSeoTitle, resolveSeoDescription, resolveCanonicalUrl, buildJsonLdContext } from "@/lib/seo";
import { stripHtml } from "@propeller-commerce/propeller-v2-vue-ui/shared";
import {
  ProductPrice as SDKProductPrice,
  type Category,
  type Contact,
  type Customer,
  type Price,
  type PriceCalculateProductInput,
  type Product,
  type UserBulkPriceProductInput,
} from "@propeller-commerce/propeller-sdk-v2";

import { AddToCart, AddToFavorite, Breadcrumbs, ItemStock, LoginToOrderButton, ProductBulkPrices, ProductBundles, ProductGallery, ProductInfo, ProductJsonLd, ProductPrice, ProductShortDescription, ProductSlider, ProductTabs, RecentlyViewed, RequestPriceButton, isPriceOnRequest, recordRecentlyViewed, usePriceRequest } from '@propeller-commerce/propeller-v2-vue-ui';
import { useTranslations } from '@/lib/i18n/composable';
import { track } from '@/lib/tracking/bus'
import { itemOptions, trackAddToCart, trackFavoriteChange } from '@/lib/tracking/events'
import { itemsFromProducts } from '@/lib/tracking/items'
import { trackPreprEvent } from '@/lib/preprEvent';

const t = useTranslations('ProductDetail');
const breadcrumbsLabels = useTranslations('Breadcrumbs');
const errorLabels = useTranslations('ErrorPages');
const productGalleryLabels = useTranslations('ProductGallery');
const productPriceLabels = useTranslations('ProductPrice');
const productBulkPricesLabels = useTranslations('ProductBulkPrices');
const itemStockLabels = useTranslations('ItemStock');
const addToCartLabels = useTranslations('AddToCart');
const priceRequestLabels = useTranslations('PriceRequest');
const priceRequest = usePriceRequest();
const priceOnRequest = computed<boolean>(() => isPriceOnRequest(product.value as never));

/** Semi-closed shop, nobody logged in — the same gate the cards already apply. */
const hideForAnonymous = computed<boolean>(() =>
  isContentHidden(portalMode, authStore.user as never, authStore.isAuthenticated),
);

/** Add to the quote list, then show it. */
function handleRequestPrice(): void {
  const p = product.value as Product | null;
  if (!p) return;
  priceRequest.add({
    productId: p.productId,
    code: p.sku || '',
    name: getLanguageString(p.names, languageStore.language) || p.sku || '',
    quantity: p.minimumQuantity || 1,
    minQuantity: p.minimumQuantity || 1,
    unit: p.unit || 1,
  });
  void router.push(localizeHref('/price-request', languageStore.language));
}
const addToFavoriteLabels = useTranslations('AddToFavorite');
const productTabsLabels = useTranslations('ProductTabs');
const productBundlesLabels = useTranslations('ProductBundles');
const productSliderLabels = useTranslations('ProductSlider');
const productCardLabels = useTranslations('ProductCard');
const clusterCardLabels = useTranslations('ClusterCard');
const recentlyViewedLabels = useTranslations('RecentlyViewed');

// Ordered list of cross-sell sections shown below the PDP fold. Each entry
// becomes one `<ProductSlider>` with its own title — passing multiple types to
// a single slider merges them into one section, which is NOT the UX we want.
const CROSS_SELLS = [
  CrossupsellType.ACCESSORIES,
  CrossupsellType.RELATED,
  CrossupsellType.ALTERNATIVES,
  CrossupsellType.OPTIONS,
  CrossupsellType.PARTS,
] as const;

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const cartStore = useCartStore();
const companyStore = useCompanyStore();
const priceStore = usePriceStore();
const languageStore = useLanguageStore();

// SSR seed: the route's prefetch loader fetched the product server-side and
// stashed it. Seeding `product` here means the whole detail block — gallery,
// info, price, breadcrumbs — and the <head> tags server-render real content.
const ssrCatalog = useSsrCatalogStore();
// peekSeed (not takeSeed): SSR + hydration must agree, or Vue warns of a
// mismatch. consumeSeed in onMounted below clears the entry so a later
// client-side re-navigation fetches fresh.
const seed = ssrCatalog.peekSeed(route.fullPath);
const seededProduct = seed?.kind === "product" ? (seed.data as Product) : null;

const product = ref<Product | null>(seededProduct);
// When seeded there is no spinner — render the product immediately. Without a
// seed (client-side nav) `onMounted` fetches and the spinner shows meanwhile.
const loading = ref(!seededProduct);
const error = ref<string | null>(null);
const notFound = ref(false);

/** A product the visitor may not see resolves to null or a not-found error. */
function isProductNotFound(e: unknown): boolean {
  const message = (e as { message?: string } | null)?.message ?? '';
  return /not found|PRODUCT_NOT_FOUND/i.test(message);
}

const images = computed(
  () =>
    product.value?.media?.images?.items
      ?.map((img: any) => img.imageVariants?.[0]?.url)
      .filter((url: any): url is string => !!url) ?? [],
);

const productName = computed(() =>
  product.value
    ? getLanguageString(product.value.names, languageStore.language, "")
    : "",
);
// Trimmed for display only: the brand link carries the stored name, which the listing matches exactly.
const brandName = computed(() => product.value?.manufacturer?.trim() || "");

// Additional product surcharges (e.g. "Statiegeld" / deposit), shown under the
// price.
// `product.surcharges` is fetched by the SDK's getProduct query — no extra
// request. Quantity is 1 (the price block has no quantity selector).
const surchargeLines = computed<string[]>(() => {
  const list = (product.value?.surcharges ?? []).filter(
    (s) => (s as { enabled?: boolean }).enabled !== false,
  );
  const fmtValue = (v: number) =>
    new Intl.NumberFormat("nl-NL", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(v || 0));
  return list
    .map((s) => {
      const names = (s as { name?: { value?: string; language?: string }[] }).name ?? [];
      const name =
        names.find((n) => n.language === languageStore.language)?.value ??
        names[0]?.value ??
        "";
      const isPercentage = String(s.type ?? "").toLowerCase() === "percentage";
      return isPercentage
        ? `1 x ${s.value}% (${name})`
        : `1 x ${configuration.currency} ${fmtValue(Number(s.value))} (${name})`;
    })
    .filter((line) => line.length > 0);
});

// SEO <head> — server-rendered from the seeded product. Mirrors the React
// PDP's `generateMetadata`: curated metadata fields win, with sensible
// fallbacks to product name / shortDescriptions / descriptions. Computed
// once and shared into og:title / og:description so meta tags can't drift
// from the visible <title>.
const seoTitle = computed(
  () =>
    resolveSeoTitle(
      (product.value as any)?.metadataTitles,
      product.value?.names,
      languageStore.language,
    ) || productName.value || "Product",
);
const seoDescription = computed(() => {
  const resolved = resolveSeoDescription(
    (product.value as any)?.metadataDescriptions,
    [
      (product.value as any)?.shortDescriptions,
      (product.value as any)?.descriptions,
    ],
    languageStore.language,
  );
  // `descriptions` / `shortDescriptions` may contain HTML — strip it so the
  // meta description is plain text.
  return resolved ? stripHtml(resolved) : "";
});
const seoCanonical = computed(() =>
  resolveCanonicalUrl(
    (product.value as any)?.metadataCanonicalUrls,
    languageStore.language,
  ),
);
// First gallery image, used for og:image + twitter:image. Cheap because the
// `images` computed is already evaluated for the gallery; we just take [0].
const seoImage = computed(() => images.value[0] ?? "");

// schema.org Product JSON-LD — gated by portalMode + user inside the builder.
const jsonLdContext = computed(() =>
  buildJsonLdContext({
    language: languageStore.language,
    user: authStore.user as Contact | Customer | null,
  }),
);
useHead({
  title: seoTitle,
  meta: [
    { name: "description", content: seoDescription },
    { property: "og:title", content: seoTitle },
    { property: "og:description", content: seoDescription },
    { property: "og:type", content: "product" },
    { property: "og:image", content: seoImage },
    // Twitter card: when there's no image, `summary` is the right type;
    // when there is, `summary_large_image` shows the image preview.
    { name: "twitter:card", content: computed(() => seoImage.value ? "summary_large_image" : "summary") },
    { name: "twitter:title", content: seoTitle },
    { name: "twitter:description", content: seoDescription },
    { name: "twitter:image", content: seoImage },
  ],
  link: computed(() =>
    seoCanonical.value ? [{ rel: "canonical", href: seoCanonical.value }] : [],
  ),
});

/**
 * Company the viewer is acting for, validated against their own companies —
 * the selection lives in user-writable storage and the API rejects a company
 * the contact isn't a member of ("Unauthorized use of companyId").
 * Mirrors `resolveCompanyId` in lib/server.ts.
 */
function resolveCompanyId(): number | undefined {
  const u = authStore.user as Contact | null;
  if (!u || !('contactId' in u)) return undefined;
  const selId = companyStore.companyId;
  if (selId != null) {
    const match = u.companies?.items?.find((c) => c?.companyId === selId);
    if (match?.companyId !== undefined) return match.companyId;
  }
  return u.company?.companyId;
}

async function loadProduct() {
  loading.value = true;
  error.value = null;
  notFound.value = false;
  try {
    const productId = parseInt(route.params.productId as string);
    // Scope exactly as the SSR fetch does, or this request prices for the
    // contact's default company and skips assortment filtering — overwriting
    // the correct server-rendered product (PWP-1015). A guest sends no user id: the API
    // refuses the channel's guest account by id and applies its order lists itself (PWP-1162).
    const user = authStore.user as Contact | Customer | null;
    const companyId = resolveCompanyId();
    const userId = user
      ? ('contactId' in user
          ? (user as Contact).contactId
          : (user as Customer).customerId)
      : undefined;
    const priceInput: PriceCalculateProductInput | undefined = user
      ? {
          taxZone: configuration.taxZone,
          ...('contactId' in user
            ? { contactId: (user as Contact).contactId }
            : { customerId: (user as Customer).customerId }),
          ...(companyId != null && { companyId }),
        }
      : undefined;
    const result = await productService.getProduct({
      productId,
      language: languageStore.language,
      // imageSearchFilters (offset 20) returns the full set of product images
      // for the gallery; imageSearchFiltersGrid (offset 1) would only return
      // the first one and the gallery would render a single thumbnail.
      imageSearchFilters,
      imageVariantFilters: imageVariantFiltersLarge,
      ...(userId !== undefined && { userId }),
      ...(companyId !== undefined && { companyId }),
      ...(priceInput && {
        priceCalculateProductInput: priceInput,
        userBulkPriceProductInput: priceInput as UserBulkPriceProductInput,
      }),
    });
    product.value = result || null;
    if (!result) notFound.value = true;
  } catch (e: any) {
    // A product outside the assortment throws rather than resolving to null,
    // so treat it as not-found: the raw resolver message names a product the
    // visitor may not see (PWP-1015).
    if (isProductNotFound(e)) notFound.value = true;
    else error.value = errorLabels.value.genericErrorMessage;
  } finally {
    loading.value = false;
  }
}

// Skip the initial client fetch when the SSR seed already populated `product`
// — re-fetching identical data on mount would be wasteful. A later route
// param change (client-side nav to another product) still triggers a fetch.
// Also discard the seed post-hydration so a later same-route navigation
// fetches fresh (the seed would be stale by then).
// ── PDP tracking ───────────────────────────────────────────────────

function handlePdpAddToCart(cart: Cart, item?: CartMainItem) {
  cartStore.setCart(cart);
  trackPreprEvent('AddToCart');
  // Source `pdp` is what separates a considered add from a grid one-click —
  // the single highest-value dimension in the taxonomy.
  trackAddToCart(
    { type: 'pdp', id: product.value?.productId ?? null },
    item,
    cart,
    null,
    languageStore.language,
  );
}

watch(
  () => product.value?.productId,
  (id) => recordRecentlyViewed('product', id),
  { immediate: true },
);

// Keyed on the product id, so a re-render or an SPA re-entry cannot inflate it.
watch(
  product,
  (current) => {
    if (!current?.productId) return;
    track(
      'page_viewed',
      {
        page_type: 'product',
        entity_type: 'product',
        entity_id: current.productId,
        entity_name: productName.value || null,
      },
      `page_viewed:product:${current.productId}`,
    );
    // Prices are suppressed in closed/semi-closed portals for the same reason
    // the card suppresses them: an anonymous visitor must not learn them from
    // the datalayer either.
    const hidePrices = isContentHidden(portalMode, authStore.user as never);
    const items = itemsFromProducts([current], itemOptions({
      language: languageStore.language,
      hidePrices,
    }));
    track(
      'view_item',
      {
        product_id: current.productId,
        sku: current.sku ?? null,
        entity_name: productName.value || null,
        items,
        value: items[0]?.price ?? null,
      },
      `view_item:${current.productId}`,
    );
  },
  { immediate: true },
);

// The URL carries the product's own slug in the active language (else its
// first), as Next's PDP does: after a language switch or on a stale typed slug
// the right one is swapped in. Same route record, so nothing reloads.
const productPath = computed(() => {
  const p = product.value;
  if (!p) return null;
  const path = configuration.urls.getProductUrl(p, languageStore.language);
  return path.includes(`/product/${p.productId}/`) ? path : null;
});

onMounted(() => {
  if (!seededProduct) loadProduct();
  ssrCatalog.consumeSeed(route.fullPath);
  // Registered after the seed is consumed: the swap changes route.fullPath.
  watch(productPath, (path) => {
    if (path && decodeURI(route.path) !== decodeURI(path)) {
      void router.replace({ path, query: route.query, hash: route.hash });
    }
  }, { immediate: true });
});
watch(
  () => route.params.productId,
  (id, prev) => {
    if (id !== prev) loadProduct();
  },
);

// Prices and assortment are company-scoped, so a switch while on the PDP has
// to re-ask. `null -> id` is login hydration settling, which the SSR render
// already covered — only a switch between two real companies refetches.
watch(
  () => companyStore.companyId,
  (id, prev) => {
    if (id == null || prev == null || id === prev) return;
    loadProduct();
  },
);
</script>
