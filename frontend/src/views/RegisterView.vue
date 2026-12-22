<template>
  <div class="min-h-[70vh] flex items-center justify-center py-12 px-4">
    <div class="w-full max-w-5xl">
      <!-- The page owns its h1; the component's own title would be a second
           heading, so it is suppressed with an empty `title`. -->
      <h1 class="text-2xl font-bold text-center mb-6">{{ registerFormLabels.pageTitle }}</h1>

      <RegisterForm
        :labels="registerFormLabels"
        title=""
        :buttonText="registerFormLabels.submitButton"
        :countries="COUNTRIES_MAP"
        :cart="cartStore.cart as Cart | null"
        :preferredLanguage="languageStore.language"
        :onRegisterSubmit="submitRegistration"
        :afterRegistration="
          (user: any, _accessToken: any, _refreshToken: any, _expiresAt: any, anonymousCart: any) =>
            handleAfterRegistration(user, anonymousCart)
        "
        :onLoginClick="() => router.push(localizeHref('/login', languageStore.language))"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useRouter } from "vue-router";
import { CartService } from "@propeller-commerce/propeller-sdk-v2";
import type { Cart, Contact, Customer } from "@propeller-commerce/propeller-sdk-v2";
import { useAuthStore } from "@/stores/auth";
import { useCartStore } from "@/stores/cart";
import { useCompanyStore } from "@/stores/company";
import { useLanguageStore } from "@/stores/language";
import { graphqlClient } from "@/lib/api";
import { configuration, localizeHref } from "@/lib/config";
import { track } from "@/lib/tracking/bus";
import { trackLogin } from "@/lib/tracking/bootstrap";
import { mergeAnonymousCart } from "@propeller-commerce/propeller-v2-vue-ui";
import { useCart } from "@propeller-commerce/propeller-v2-vue-ui";
import type { AnyUser } from "@propeller-commerce/propeller-v2-vue-ui";
import { RegisterForm } from '@propeller-commerce/propeller-v2-vue-ui';
import { COUNTRIES_MAP } from "@/composables/shared/utils/countries";
import { registerOnServer } from "@/lib/auth/registerOnServer";
import type { RegisterSubmitRequest } from "@propeller-commerce/propeller-v2-vue-ui";
import { useTranslations } from '@/lib/i18n/composable';
import { useHead } from '@unhead/vue';

const pageTitles = useTranslations('PageTitles');
useHead({ title: () => pageTitles.value.register });

const router = useRouter();
const authStore = useAuthStore();
const registerFormLabels = useTranslations('RegisterForm');
const cartStore = useCartStore();
const companyStore = useCompanyStore();
const languageStore = useLanguageStore();

const { fetchActiveCart, resolveCart } = useCart({
  graphqlClient,
  user: computed(() => authStore.user as AnyUser),
  companyId: computed(
    () => companyStore.selectedCompany?.companyId ?? undefined,
  ),
  language: computed(() => languageStore.language),
  configuration,
});

// The account type, also when the new account is not signed in (no user comes back).
let submittedType: RegisterSubmitRequest["userType"] = "Customer";
function submitRegistration(request: RegisterSubmitRequest) {
  submittedType = request.userType;
  return registerOnServer(request, localizeHref("/account", languageStore.language));
}

async function handleAfterRegistration(
  user: Contact | Customer | null,
  anonymousCart?: Cart | null,
) {
  // `registration_submitted` covers BOTH outcomes; `sign_up` only the one that
  // ends signed in. Keeping them separate is what makes "how many registrations
  // need manual approval" answerable — with one event it is not.
  const accountType = submittedType === "Contact" ? "contact" : "customer";
  track(
    "registration_submitted",
    { account_type: accountType, requires_approval: !user },
    `registration_submitted:${accountType}:${Math.floor(Date.now() / 5000)}`,
  );

  // No user: registered but not signed in (no auto-login, or the account awaits
  // approval). Send them to the login page.
  if (!user) {
    router.push(localizeHref("/login", languageStore.language));
    return;
  }

  track(
    "sign_up",
    { method: "password", account_type: accountType },
    `sign_up:${accountType}:${Math.floor(Date.now() / 5000)}`,
  );
  // Through the shared helper, so a registration that auto-logs-in publishes
  // the same identity context a normal login does.
  trackLogin(user as { contactId?: number; customerId?: number }, {
    companyId: (user as Contact).company?.companyId ?? null,
    language: languageStore.language,
  });

  const cleanUser = user;
  authStore.setUser(cleanUser);
  // /api/register already set the httpOnly session cookies.
  authStore.sessionStartedOnServer();

  window.dispatchEvent(new CustomEvent("userLoggedIn"));

  const contactCompany = (cleanUser as Contact).company;
  if (contactCompany?.companyId) {
    companyStore.setSelectedCompany(contactCompany);
  }

  const userLang = (cleanUser as any).primaryLanguage;
  if (userLang && userLang !== languageStore.language) {
    languageStore.setLanguage(userLang);
  }

  let targetCart = await fetchActiveCart();

  if (anonymousCart?.items?.length) {
    if (!targetCart) {
      targetCart = await resolveCart();
    }
    const merged = await mergeAnonymousCart({
      graphqlClient,
      targetCartId: targetCart.cartId,
      anonymousCart,
      language: languageStore.language,
      imageSearchFilters: configuration.imageSearchFiltersGrid,
      imageVariantFilters: configuration.imageVariantFiltersSmall,
    });
    if (merged) targetCart = merged;

    if (anonymousCart.cartId && anonymousCart.cartId !== targetCart.cartId) {
      try {
        await new CartService(graphqlClient).deleteCart({
          id: anonymousCart.cartId,
        });
      } catch (e) {
        console.error("[auth] Failed to delete anonymous cart", e);
      }
    }
  }

  cartStore.setCart(targetCart ?? null);

  router.push(localizeHref("/account", userLang || languageStore.language));
}
</script>
