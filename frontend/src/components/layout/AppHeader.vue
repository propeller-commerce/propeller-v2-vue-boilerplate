<template>
  <!-- Top Info Bar — outside sticky header, scrolls away naturally -->
  <div
    v-if="topBarEnabled"
    data-topbar
    class="relative h-10"
    style="background: #242526"
  >
    <div class="container-width h-full">
      <div class="flex items-center justify-between h-full text-xs font-medium text-white">
        <!-- Left: Phone + Announcement -->
        <div class="flex items-center gap-4">
          <div v-if="topBarPhone" class="flex items-center gap-2">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" :stroke-width="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
            </svg>
            <span>{{ topBarPhone }}</span>
          </div>
          <span v-if="topBarAnnouncementEnabled && topBarAnnouncement" class="hidden sm:inline text-white/80">
            {{ topBarAnnouncement }}
          </span>
        </div>

        <!-- Right: Company Switcher + VAT Toggle + Language Switcher -->
        <div class="flex items-center gap-4">
          <!-- Company Switcher — Contact users with multiple companies only -->
          <CompanySwitcher
            v-if="isContactWithMultipleCompanies"
            :selectedCompanyId="companyStore.companyId ?? undefined"
            :onCompanyChange="handleCompanyChange"
            :labels="companySwitcherLabels"
          />

          <PriceToggle
            v-if="showVatToggle"
            :value="priceStore.includeTax"
            :inclExclVatSwitched="(val: boolean) => priceStore.setIncludeTax(val)"
            :language="languageStore.language"
            :labels="priceToggleLabels"
          />

          <div v-if="showLanguageSwitcher && availableLanguages.length > 1" ref="langMenuRef" class="relative">
            <button
              type="button"
              :aria-haspopup="'listbox'"
              :aria-expanded="showLangMenu"
              :aria-label="headerLabels.selectLanguage"
              class="flex items-center gap-1.5 px-2 py-1 rounded-[var(--radius-control)] text-xs font-medium hover:bg-white/10 transition-colors"
              @click="toggleLangMenu"
            >
              <Globe class="w-3.5 h-3.5" />
              <span>{{ activeLanguage }}</span>
              <ChevronDown :class="['w-3 h-3 transition-transform', showLangMenu ? 'rotate-180' : '']" />
            </button>
            <div
              v-if="showLangMenu"
              role="listbox"
              class="absolute right-0 top-full mt-2 z-[60] min-w-[10rem] rounded-[var(--radius-container)] border border-border bg-card text-foreground shadow-lg overflow-hidden"
            >
              <button
                v-for="lang in availableLanguages"
                :key="lang"
                type="button"
                role="option"
                :aria-selected="activeLanguage === lang.toUpperCase()"
                :class="[
                  'w-full flex items-center justify-between gap-3 px-3 py-2 text-sm font-medium text-left transition-colors',
                  activeLanguage === lang.toUpperCase()
                    ? 'bg-primary/5 text-primary'
                    : 'hover:bg-surface-hover',
                ]"
                @click="selectLanguage(lang)"
              >
                <span>{{ lang.toUpperCase() }}</span>
                <Check v-if="activeLanguage === lang.toUpperCase()" class="w-4 h-4 text-primary" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <header ref="headerRef" class="w-full z-50 bg-background shadow-sm sticky top-0">
    <!-- Middle Section (dark bar) -->
    <div style="background-color: #242526">
      <div class="container-width">
        <div class="flex items-center justify-between h-16 sm:h-20 gap-4 sm:gap-8">
          <!-- Mobile hamburger -->
          <button
            type="button"
            class="md:hidden text-white p-2 -ml-2"
            :aria-label="headerLabels.menu || 'Menu'"
            :aria-expanded="showMobileMenu"
            @click="showMobileMenu = !showMobileMenu"
          >
            <svg v-if="showMobileMenu" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M18 6 6 18" /><path d="m6 6 12 12" />
            </svg>
            <MenuIcon v-else class="w-6 h-6 text-white" />
          </button>

          <!-- Logo -->
          <router-link :to="localizeHref('/', languageStore.language)" class="flex-shrink-0 relative h-10 sm:h-12 w-auto">
            <img
              v-if="logoSrc"
              :src="logoSrc"
              :alt="logoAlt"
              class="h-full w-auto object-contain"
            />
            <span v-else class="font-bold text-xl text-white">Propeller</span>
          </router-link>

          <!-- Search Bar (desktop only) -->
          <div v-if="showSearch" class="hidden md:block flex-1 max-w-2xl">
            <SearchBar
              :onSubmit="handleSearch"
              :onViewAllClick="handleSearch"
              :getViewAllHref="searchHref"
              :onResultClick="(result) => { if (result.url) router.push(result.url) }"
              :getResultHref="(result) => result.url || '#'"
              :clearSignal="searchClearSignal"
              :labels="searchBarLabels"
              :priceLabels="productPriceLabels"
              :placeholder="searchBarLabels.placeholder"
            />
          </div>

          <!-- Right Section -->
          <div class="flex items-center gap-2 sm:gap-4 flex-shrink-0">
            <!-- Mobile search toggle — icon only below md; expands the bar as
                 an overlay row (see below). The full bar is always visible from
                 md up, so this is hidden there. -->
            <button
              v-if="showSearch"
              type="button"
              class="md:hidden text-white p-2"
              :aria-label="searchBarLabels.placeholder || 'Search'"
              :aria-expanded="showMobileSearch"
              @click="showMobileSearch = !showMobileSearch"
            >
              <XIcon v-if="showMobileSearch" class="w-6 h-6" />
              <SearchIcon v-else class="w-6 h-6" />
            </button>

            <AccountIconAndMenu
              v-if="showAccount"
              :cart="cartStore.cart as Cart"
              :afterLogin="handleAfterLogin"
              :onMenuItemClick="(href: string) => router.push(href)"
              :onLogoutClick="handleLogout"
              :onForgotPasswordClick="() => router.push(localizeHref('/forgot-password', languageStore.language))"
              :onRegisterClick="() => router.push(localizeHref('/register', languageStore.language))"
              :accountHeaderLoginForm="true"
              :menuLinks="accountMenuLinks"
              iconClassName="text-white hover:text-white hover:bg-white/10"
              :labels="accountIconAndMenuLabels"
              :loginFormLabels="loginFormLabels"
            />

            <CartIconAndSidebar
              v-if="showCart"
              :cart="cartStore.cart as Cart"
              :cartCheckoutButton="true"
              :onCheckoutButtonClick="() => router.push(localizeHref('/checkout', languageStore.language))"
              :onCartPageButtonClick="() => router.push(localizeHref('/cart', languageStore.language))"
              :onRequestQuoteClick="() => router.push(localizeHref('/checkout?mode=quote', languageStore.language))"
              :afterRequestAuthorization="handleAfterRequestAuthorization"
              :onError="(err: Error) => console.error('Authorization request failed:', err)"
              :showTotals="true"
              iconClassName="text-white hover:text-white hover:bg-white/10"
              :labels="cartIconAndSidebarLabels"
              :cartItemLabels="cartItemLabels"
              :cartBonusItemsLabels="cartBonusItemsLabels"
            />
          </div>
        </div>

        <!-- Mobile expanding search — revealed by the icon toggle above.
             Below md only; from md up the always-visible bar handles search.
             Fades + slides in via an opacity/translate transition that flips
             on the frame after mount (mobileSearchIn). No height clipping, so
             the autosuggest dropdown (absolute top-full) is never cut off. -->
        <div
          v-if="showSearch && showMobileSearch"
          ref="mobileSearchRef"
          :class="[
            'md:hidden pb-4 transition-all duration-300 ease-out motion-reduce:transition-none',
            mobileSearchIn ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-2',
          ]"
        >
          <SearchBar
            :onSubmit="(term: string) => { showMobileSearch = false; handleSearch(term) }"
            :onViewAllClick="(term: string) => { showMobileSearch = false; handleSearch(term) }"
            :getViewAllHref="searchHref"
            :onResultClick="(result) => { showMobileSearch = false; if (result.url) router.push(result.url) }"
            :getResultHref="(result) => result.url || '#'"
            :clearSignal="searchClearSignal"
            :labels="searchBarLabels"
            :priceLabels="productPriceLabels"
            :placeholder="searchBarLabels.placeholder"
          />
        </div>
      </div>
    </div>

    <!-- Bottom Navigation — desktop only -->
    <div class="hidden md:block border-t border-border bg-background h-12">
      <div class="container-width h-full">
        <nav class="flex items-center h-full">
          <!-- Categories Dropdown (hover-triggered) -->
          <div
            v-if="showCategoriesMenu"
            ref="mainMenuRef"
            class="relative h-full"
            @mouseleave="showMainMenu = false"
          >
            <button
              class="h-full flex items-center gap-2 px-4 text-sm font-medium hover:bg-accent hover:text-accent-foreground transition-colors border-l border-r border-transparent hover:border-border"
              @mouseenter="showMainMenu = true"
            >
              <MenuIcon class="w-5 h-5" />
              <span>{{ categoriesMenuLabel }}</span>
            </button>

            <div
              :class="['absolute left-0 top-full z-50', showMainMenu ? 'visible opacity-100' : 'invisible opacity-0 pointer-events-none h-0 overflow-hidden']"
            >
              <!-- Pre-fetched tree from `entry-server.ts`'s menu prefetch
                   (lives in `useMenuStore`). When present, `<PropellerMenu>`
                   skips its internal `useMenu` fetch — anonymous menu HTML
                   is in the initial response, no loading flash, no client
                   roundtrip on hydration. -->
              <PropellerMenu
                v-if="menuCategoryId !== undefined"
                :categoryId="menuCategoryId"
                :depth="configuration.menuDepth"
                :tree="menuTreeProp"
                :onMenuItemClick="handleCategoryClick"
                menuStyle="dropdown-vertical"
                :labels="menuLabels"
              />
            </div>
          </div>

          <!-- Horizontal nav links -->
          <div :class="['flex items-center gap-6 text-sm font-medium text-muted-foreground', showCategoriesMenu ? 'ml-6' : 'ml-0']">
            <router-link
              v-for="link in navLinks"
              :key="link.url"
              :to="localizeHref(link.url, languageStore.language)"
              :class="['hover:text-foreground transition-colors', link.highlight ? 'text-destructive' : '']"
            >
              {{ link.label }}
            </router-link>
          </div>
        </nav>
      </div>
    </div>

    <!-- Mobile slide-down menu -->
    <div v-if="showMobileMenu" class="md:hidden bg-background border-t border-border overflow-y-auto max-h-[calc(100vh-64px)]">
      <!-- Search moved out of the hamburger — it now lives behind the dedicated
           search icon in the header row (see showMobileSearch). -->

      <!-- Mobile categories — same pre-fetched tree as the desktop instance.
           Both `<PropellerMenu>` mounts share one fetch via `useMenuStore`. -->
      <PropellerMenu
        v-if="showCategoriesMenu && menuCategoryId !== undefined"
        :categoryId="menuCategoryId"
        :depth="configuration.menuDepth"
        :tree="menuTreeProp"
        :onMenuItemClick="handleCategoryClick"
        menuStyle="dropdown-vertical"
        :labels="menuLabels"
      />

      <!-- Mobile nav links -->
      <div class="border-t border-border divide-y divide-border">
        <router-link
          v-for="link in navLinks"
          :key="link.url"
          :to="localizeHref(link.url, languageStore.language)"
          :class="['block px-4 py-3 text-sm font-medium text-foreground', link.highlight ? 'text-destructive' : '']"
          @click="showMobileMenu = false"
        >
          {{ link.label }}
        </router-link>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { Menu as MenuIcon, ChevronDown, Check, Globe, Search as SearchIcon, X as XIcon } from 'lucide-vue-next'
import { CartService, PurchaseRole } from '@propeller-commerce/propeller-sdk-v2';
import type { Cart, Category, Company, Contact, Customer } from '@propeller-commerce/propeller-sdk-v2'
import { useAuthStore } from '@/stores/auth'
import { useCartStore } from '@/stores/cart'
import { useCompanyStore } from '@/stores/company'
import { usePriceStore } from '@/stores/price'
import { useLanguageStore } from '@/stores/language'
import { useMenuStore } from '@/stores/menu'
import { graphqlClient } from '@/lib/api'
import { useCart } from '@propeller-commerce/propeller-v2-vue-ui'
import type { AnyUser } from '@propeller-commerce/propeller-v2-vue-ui'
import { configuration, localizeHref, stripLanguagePrefix, detectLanguageFromPath, portalMode } from '@/lib/config'
import { queryForLanguageSwitch } from '@/lib/listingParams'
import { restoreManagerCart } from '@/lib/cartHelpers'
import { mergeAnonymousCart, fetchActiveCart as fetchActiveCartShared, initCart } from '@propeller-commerce/propeller-v2-vue-ui'

import { AccountIconAndMenu, CartIconAndSidebar, CompanySwitcher, Menu as PropellerMenu, PriceToggle, SearchBar } from '@propeller-commerce/propeller-v2-vue-ui';
import { useTranslations } from '@/lib/i18n/composable'
import { trackLogin } from '@/lib/tracking/bootstrap';

const companySwitcherLabels = useTranslations('CompanySwitcher');
const priceToggleLabels = useTranslations('PriceToggle');
const searchBarLabels = useTranslations('SearchBar');
// Reuse the ProductPrice namespace for the autosuggest's incl./excl. VAT
// suffix, so the dropdown labels match the PLP/PDP price labels exactly.
const productPriceLabels = useTranslations('ProductPrice');
const accountIconAndMenuLabels = useTranslations('AccountIconAndMenu');
const loginFormLabels = useTranslations('LoginForm');
const cartIconAndSidebarLabels = useTranslations('CartIconAndSidebar');
const cartItemLabels = useTranslations('CartItem');
const cartBonusItemsLabels = useTranslations('CartBonusItems');
const menuLabels = useTranslations('Menu');
const accountLabels = useTranslations('Account');
const headerLabels = useTranslations('Header');

const router = useRouter()
const route = useRoute()
const authStore = useAuthStore()
const cartStore = useCartStore()
const companyStore = useCompanyStore()
const priceStore = usePriceStore()
const languageStore = useLanguageStore()
// Server-seeded category tree (set in `entry-server.ts`'s always-on
// prefetch). Passed to both `<PropellerMenu>` instances as `:tree` so the
// package component skips its internal `useMenu` fetch — anonymous menu
// HTML lands in the initial response and there is no client-side
// roundtrip on hydration. `null` on a stale-state seed → the package's
// `tree` prop is omitted (passing `null` would short-circuit it to an
// empty render), and the legacy client-side fetch kicks in as fallback.
const menuStore = useMenuStore()
const menuTreeProp = computed(() => menuStore.tree ?? undefined)
// Server-resolved root (env override, else the channel's catalogRootId), seeded
// by `entry-server.ts`. Only consulted on the fallback path — when the SSR
// prefetch failed and `<Menu>` fetches for itself — but it must be the same id
// the server would use, not a literal. `configuration.baseCategoryId`
// is the env override and is `undefined` when the channel is meant to drive it.
const menuCategoryId = computed(
  () => menuStore.baseCategoryId ?? configuration.baseCategoryId,
)

// `fetchActiveCart` here is the composable-bound version still used by
// handleCompanyChange (which fires AFTER login and relies on the reactive
// authStore). The login/register flow uses the shared `fetchActiveCart`
// util (imported above as `fetchActiveCartShared`) directly with the
// freshly-authenticated user, sidestepping any reactive-source staleness.
const { fetchActiveCart } = useCart({
  graphqlClient,
  user: computed(() => authStore.user as AnyUser),
  companyId: computed(() => companyStore.selectedCompany?.companyId ?? undefined),
  language: computed(() => languageStore.language),
  configuration,
})

const headerRef = ref<HTMLElement | null>(null)
const mainMenuRef = ref<HTMLDivElement | null>(null)
const showMainMenu = ref(false)
const showMobileMenu = ref(false)
const langMenuRef = ref<HTMLDivElement | null>(null)
const showLangMenu = ref(false)
// Mobile (< md): search collapses to an icon that expands the bar.
const showMobileSearch = ref(false)
// Drives the fade/slide-in: flipped true on the frame after the panel opens.
const mobileSearchIn = ref(false)
const mobileSearchRef = ref<HTMLDivElement | null>(null)

// The selected language displayed by the switcher is derived from the URL
// path (mirrors the React/Next behaviour where `language` is computed from
// `window.location.pathname`). The store can lag behind during initial
// navigation or hot-reload, but `route.path` is always the source of truth:
// if you're on `/en/...` you're seeing English content, period.
const activeLanguage = computed(() => detectLanguageFromPath(route.path))

function toggleLangMenu() {
  showLangMenu.value = !showLangMenu.value
}

function selectLanguage(lang: string) {
  switchLanguage(lang)
  showLangMenu.value = false
}

function handleLangClickOutside(event: MouseEvent) {
  if (langMenuRef.value && !langMenuRef.value.contains(event.target as Node)) {
    showLangMenu.value = false
  }
}

function handleLangKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') showLangMenu.value = false
}

watch(showLangMenu, (open) => {
  if (open) {
    document.addEventListener('mousedown', handleLangClickOutside)
    document.addEventListener('keydown', handleLangKeydown)
  } else {
    document.removeEventListener('mousedown', handleLangClickOutside)
    document.removeEventListener('keydown', handleLangKeydown)
  }
})

// Mobile search (< md): expand/collapse behaviour. On open, focus the
// SearchBar's internal input (by its package class, so we don't need an
// autoFocus prop) and flip `mobileSearchIn` on the next frame so the
// fade/slide transition runs. Close on outside click / Escape.
let mobileSearchRaf = 0
function handleMobileSearchClickOutside(event: MouseEvent) {
  if (mobileSearchRef.value && !mobileSearchRef.value.contains(event.target as Node)) {
    showMobileSearch.value = false
  }
}
function handleMobileSearchKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') showMobileSearch.value = false
}
watch(showMobileSearch, async (open) => {
  if (open) {
    await nextTick()
    mobileSearchRaf = requestAnimationFrame(() => { mobileSearchIn.value = true })
    const input = mobileSearchRef.value?.querySelector<HTMLInputElement>(
      'input.propeller-search-bar__input',
    )
    input?.focus()
    document.addEventListener('mousedown', handleMobileSearchClickOutside)
    document.addEventListener('keydown', handleMobileSearchKeydown)
  } else {
    cancelAnimationFrame(mobileSearchRaf)
    mobileSearchIn.value = false
    document.removeEventListener('mousedown', handleMobileSearchClickOutside)
    document.removeEventListener('keydown', handleMobileSearchKeydown)
  }
})

// CMS settings — replace with a global store when CMS integration is added
const topBarEnabled = ref(true)
const topBarPhone = import.meta.env.VITE_TOP_BAR_PHONE || ''
const topBarAnnouncement = import.meta.env.VITE_TOP_BAR_ANNOUNCEMENT || ''
const topBarAnnouncementEnabled = !!topBarAnnouncement
const showVatToggle = ref(true)
const showLanguageSwitcher = ref(true)
const availableLanguages = ref(['EN', 'NL'])
// Closed shop: a visitor gets no catalog parts in the header.
const catalogLocked = computed(() => portalMode === 'closed' && !authStore.isAuthenticated)
const showSearch = computed(() => !catalogLocked.value)
const showAccount = ref(true)
const showCart = computed(() => !catalogLocked.value)
const showCategoriesMenu = computed(() => !catalogLocked.value)
const categoriesMenuLabel = computed(() => headerLabels.value.browseCategories)
// Contact-only: the machines section reads the contact's MY_INSTALLATIONS, so
// the nav entry only appears for a logged-in contact. Mirrors propeller-next's
// Header `isContact` gate.
const isContact = computed(() => !!(authStore.user && 'contactId' in authStore.user))
// Quick order is available to any signed-in user (contact OR customer).
const isLoggedIn = computed(() => !!(authStore.isAuthenticated && authStore.user))
// Only routes this boilerplate actually ships. Campaign links (new arrivals,
// sale, ...) belong to a shop's own nav once it has pages for them.
const navLinks = computed(() => {
  const links: { label: string; url: string; highlight: boolean }[] = []
  if (isLoggedIn.value) {
    links.unshift({ label: headerLabels.value.quickOrder || 'Quick order', url: '/quick-order', highlight: false })
  }
  if (isContact.value) {
    links.unshift({ label: headerLabels.value.machines || 'Machines', url: '/machines', highlight: false })
  }
  return links
})

// Logo: env var or fallback
const logoSrc = import.meta.env.VITE_LOGO_URL || '/propeller_logo.webp'
const logoAlt = import.meta.env.VITE_LOGO_ALT || import.meta.env.VITE_SITE_NAME || 'Logo'

const isContactWithMultipleCompanies = computed(() => {
  const user = authStore.user
  return !!(
    user &&
    'contactId' in user &&
    (user as Contact).companies &&
    ((user as Contact).companies!.items?.length || 0) > 1
  )
})

const isAuthManagerForCurrentCompany = computed(() => {
  const user = authStore.user
  const companyId = companyStore.companyId
  if (!user || !companyId || !('contactId' in user)) return false
  const pacData = (user as any).purchaseAuthorizationConfigs
  const items: any[] = pacData?.items ?? pacData?._items ?? []
  return items.some((pac: any) => {
    const role = pac.purchaseRole ?? pac._purchaseRole
    const pacCompanyId =
      pac.company?.companyId ?? pac.company?._companyId ??
      pac._company?.companyId ?? pac._company?._companyId
    return role === PurchaseRole.AUTHORIZATION_MANAGER && pacCompanyId === companyId
  })
})

const accountMenuLinks = computed(() => {
  const lang = languageStore.language
  const links = [
    { label: accountLabels.value.navDashboard, href: localizeHref('/account', lang) },
    { label: accountLabels.value.navAddresses, href: localizeHref('/account/addresses', lang) },
    { label: accountLabels.value.navOrders, href: localizeHref('/account/orders', lang) },
    { label: accountLabels.value.navQuotes, href: localizeHref('/account/quotes', lang) },
    { label: accountLabels.value.navQuoteRequests, href: localizeHref('/account/quote-requests', lang) },
    { label: accountLabels.value.navFavorites, href: localizeHref('/account/favorites', lang) },
  ]
  if (isAuthManagerForCurrentCompany.value) {
    links.push(
      { label: accountLabels.value.navAuthorizationSettings, href: localizeHref('/account/authorization-settings', lang) },
      { label: accountLabels.value.navAuthorizationRequests, href: localizeHref('/account/authorization-requests', lang) },
    )
  }
  return links
})

async function handleAfterLogin(
  user: Contact | Customer,
  accessToken?: string,
  refreshToken?: string,
  expiresAt?: string,
  anonymousCart?: Cart | null
) {
  const cleanUser = user
  authStore.setUser(cleanUser)
  // The tokens go to the server (httpOnly cookies), never into storage.
  if (accessToken) authStore.setSession(accessToken, refreshToken)

  window.dispatchEvent(new CustomEvent('userLoggedIn'))

  const contactCompany = (cleanUser as Contact).company
  if (contactCompany?.companyId) {
    companyStore.setSelectedCompany(contactCompany)
  }

  const userLang = (cleanUser as any).primaryLanguage
  if (userLang && userLang !== languageStore.language) {
    languageStore.setLanguage(userLang)
  }

  // Use the shared fetchActiveCart util with the freshly-logged-in user
  // rather than the composable's reactive `fetchActiveCart` — the composable
  // was created before login completed, so its internal `user.value` may
  // still be stale when called here. This mirrors the React login page fix.
  let targetCart = await fetchActiveCartShared({
    graphqlClient,
    user: cleanUser,
    companyId: contactCompany?.companyId,
    language: languageStore.language,
    imageSearchFilters: configuration.imageSearchFiltersGrid,
    imageVariantFilters: configuration.imageVariantFiltersSmall,
  })

  if (anonymousCart?.items?.length) {
    if (!targetCart) {
      targetCart = await initCart({
        graphqlClient,
        user: cleanUser,
        companyId: contactCompany?.companyId,
        language: languageStore.language,
        imageSearchFilters: configuration.imageSearchFiltersGrid,
        imageVariantFilters: configuration.imageVariantFiltersSmall,
      })
    }
    const merged = await mergeAnonymousCart({
      graphqlClient,
      targetCartId: targetCart.cartId,
      anonymousCart,
      language: languageStore.language,
      imageSearchFilters: configuration.imageSearchFiltersGrid,
      imageVariantFilters: configuration.imageVariantFiltersSmall,
    })
    if (merged) targetCart = merged

    if (anonymousCart.cartId && anonymousCart.cartId !== targetCart.cartId) {
      try {
        await new CartService(graphqlClient).deleteCart({ id: anonymousCart.cartId })
      } catch (e) {
        console.error('[auth] Failed to delete anonymous cart', e)
      }
    }
  }

  cartStore.setCart(targetCart ?? null)

  // The header dropdown is its own `afterLogin` sink — it does NOT go through
  // `useAfterLogin`. Without this call the most common way to log in emitted
  // no `login` event at all.
  trackLogin(cleanUser as { contactId?: number; customerId?: number }, {
    companyId: contactCompany?.companyId ?? null,
    language: userLang || languageStore.language,
  })

  router.push(localizeHref('/account', userLang || languageStore.language))
}

async function handleCompanyChange(company: Company) {
  companyStore.setSelectedCompany(company)
  if (authStore.user) {
    const newCart = await fetchActiveCart()
    cartStore.setCart(newCart ?? null)
  }
}

function handleAfterRequestAuthorization(cart: Cart) {
  // If a manager parked their own cart to act on this request, hand it back;
  // otherwise clear.
  const parked = restoreManagerCart()
  cartStore.setCart(parked)
  router.push(localizeHref(`/authorization-request-sent/${cart.cartId}`, languageStore.language))
}

// URL builder for the SearchBar's <a href> result/view-all links (so they are
// middle-clickable / new-tab-able / crawlable); the onClick callbacks still
// drive SPA navigation.
function searchHref(term: string): string {
  return localizeHref(term ? `/search/${encodeURIComponent(term)}` : '/search/', languageStore.language)
}

function handleSearch(term: string) {
  router.push(localizeHref(term ? `/search/${encodeURIComponent(term)}` : '/search/', languageStore.language))
}

// Bumped on every route change away from the search results page so the
// SearchBar(s) reset their input. This is what gives users an empty search
// box when they navigate via product clicks, the homepage logo, the menu, etc.
const searchClearSignal = ref(0)
watch(
  () => route.path,
  (newPath, oldPath) => {
    if (newPath === oldPath) return
    const onSearchRoute = stripLanguagePrefix(newPath).startsWith('/search')
    if (!onSearchRoute) searchClearSignal.value++
  },
)

function switchLanguage(lang: string) {
  // Update the store first so the next navigation has the right language for
  // any URL builders called during render. The router guard would also do this
  // post-navigation, but updating now avoids a one-frame mismatch.
  languageStore.setLanguage(lang)
  // Drop the SSR tree (previous language) so <Menu> refetches.
  menuStore.clearTree()
  // Compute "the same page in the new language" by stripping any existing prefix
  // off the current path, then re-applying via localizeHref. Keep query/hash, minus attribute filters.
  const canonical = stripLanguagePrefix(route.path)
  const target = localizeHref(canonical, lang)
  router.push({ path: target, query: queryForLanguageSwitch(route.query), hash: route.hash })
}

function handleCategoryClick(category: Category) {
  showMainMenu.value = false
  showMobileMenu.value = false
  router.push(configuration.urls.getCategoryUrl(category, languageStore.language))
}

function handleLogout() {
  authStore.logout()
  cartStore.setCart(null)
  // Home, or the login page in a closed shop (home would only redirect there).
  router.push(localizeHref(portalMode === 'closed' ? '/login' : '/', languageStore.language))
}

// Collapse the mobile search once the viewport reaches md (where the full bar
// is always visible), so it can't get stuck open after resizing up.
let mobileSearchMq: MediaQueryList | null = null
function handleMobileSearchMq() {
  showMobileSearch.value = false
}

onMounted(() => {
  mobileSearchMq = window.matchMedia('(min-width: 768px)')
  mobileSearchMq.addEventListener('change', handleMobileSearchMq)

  // Apply the configured VAT default ONLY on a visitor's first visit — i.e.
  // when no `price_include_tax` preference has been persisted yet. The store
  // persists this choice to a COOKIE (so the SSR server can read it), not to
  // localStorage, so the first-visit guard must inspect the cookie too.
  // Guarding on localStorage was always-null, which re-applied the env default
  // on every mount and silently discarded the user's toggle on each navigation.
  const hasStoredPref = /(?:^|;\s*)price_include_tax=/.test(document.cookie)
  if (!hasStoredPref) {
    priceStore.setIncludeTax(import.meta.env.VITE_INCLUDE_VAT === 'true')
  }
  // NOTE: the authenticated mount-time cart reconcile lives in `entry-client.ts`
  // (after the company store is restored from localStorage), NOT here — doing it
  // in onMounted fetched the cart before the SELECTED company was restored, so a
  // refresh showed the default company's cart. See entry-client's post-mount block.
})

onUnmounted(() => {
  mobileSearchMq?.removeEventListener('change', handleMobileSearchMq)
  cancelAnimationFrame(mobileSearchRaf)
  document.removeEventListener('mousedown', handleMobileSearchClickOutside)
  document.removeEventListener('keydown', handleMobileSearchKeydown)
})
</script>
