# Changelog

All notable changes to the propeller-vue boilerplate are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.25.1] - 2026-12-24

### Dependencies

- `@propeller-commerce/propeller-v2-vue-ui` ^0.34.1, with core-ui 0.13.4: the checkout fix and the cart-call fix below need it.

### Fixed

- **Checking out again after leaving the payment page works.** It ended in "This operation is not allowed", because
  the API answered with the first order. Checkout now places a new order from the cart as it is at that moment, also
  when only the address, payment method or reference changed.
- **A guest's cart is never answered from the server's response cache.** The GraphQL proxy kept an anonymous `cart`
  query for up to 24 hours, so a guest could get their cart back as it was before the last changes.
- **Cart calls no longer overlap.** The API refuses a write to a cart while another one is running
  (`CART_CONCURRENT_WRITE_ERROR`); core-ui now sends them one after the other. Checkout step 3 with one payment method
  and at most one carrier saves both in one call.

## [1.25.0] - 2026-12-22

### Dependencies

- `@propeller-commerce/propeller-sdk-v2` ^0.21.0 (PWP-1165): the storefront queries and types follow the production API of
  December 2026. Code of your own that uses the SDK: see the breaking changes in its CHANGELOG.

### Security

- **Nonce-based Content Security Policy** (PWP-1153). Every response gets a fresh 128-bit nonce; `script-src`
  is `'nonce-…' 'strict-dynamic'` (with `https:` and `'unsafe-inline'` only as fallbacks that nonce-capable
  browsers ignore), plus `object-src 'none'`. The server puts the nonce on the template's scripts and module
  preloads, the `__INITIAL_STATE__` script and the app's head scripts (the Prepr snippet), never on rendered
  page content; `'strict-dynamic'` trusts what they load (gtag, GTM, reCAPTCHA). HTML injected into a page,
  such as an `<img onerror>` in CMS text, no longer runs. Violations are reported to the new `/api/csp-report`
  (rate-limited, logged once per kind, page path only). `CSP_MODE=report-only` keeps the previous policy
  enforced and only reports the new one. The punchout transfer page keeps its own policy (it submits from
  `<body onload>`). README: Content Security Policy.
- **CSP review fixes** (PWP-1153). The GTM loader carries the page nonce, so GTM passes it on to Custom HTML
  tags. `media-src 'self' https:` lets product videos from a media host play. The violation log dedups per
  kind (not per page) for an hour and counts what it drops past the cap instead of going silent, and strips
  control characters from reports. Rendered HTML containing `$&` or `` $` `` is spliced into the page as is.
  `withNonce` no longer mistakes `data-nonce=` or `?nonce=` for a nonce. The punchout transfer page sends no
  report-only policy. README: corrected the advice on adding inline scripts.
- **Self-registration runs on the server** (PWP-1151). The register page posts the form once to the
  new `/api/register` route instead of running `companyCreate`, `contactRegister` and
  `companyAddressCreate` from the browser through `/api/graphql`. The route takes only allowlisted
  fields, keeps the registration rate limits (`REGISTRATION_LIMIT_PER_IP`, `REGISTRATION_LIMIT_TOTAL`,
  now counting every registration, customers included), runs the steps with the order-editor key,
  signs the new account in and sets the httpOnly session cookies itself: no access or refresh token
  reaches the browser. When a step fails, the contact and company created before it are deleted, so
  no half-registered company is left and the visitor can retry with the same email. The proxy
  refuses `companyCreate` from anyone and `contactRegister` and `companyAddressCreate` from guests,
  whatever the cookies. The signed `propeller_registration` cookie and its pinned SDK document hashes
  are gone. Needs vue-ui with `RegisterForm` `onRegisterSubmit`.
- **Self-registration review fixes** (PWP-1151). A failed registration also deletes the new login
  (`contactDeleteAccount` / `customerDeleteAccount`), and a contact the API created without returning
  its id (found among the new company's contacts), so the email can be used again. A customer registers
  without the order-editor key. Only valid posts count against the registration limits. Signing up ends
  any punchout session, registers in the shop's language, and no longer reports a failure when the
  account was created but its profile could not be read (the account page loads instead). The proxy
  also refuses `customerRegister` from anyone and `customerAddressCreate` from guests.

### Added

- **The cart shows its promotions** (PWP-1156). A cart line that a promotion discounted shows a
  "Promotion" badge with its name, the discount per piece and the line total before it; the cart summary
  names the promotions behind the order-total discount under "Discount". New labels in `CartItem`
  (`promotion`, `promotionDiscountPerPiece`, `originalPrice`) and `CartSummary` (`appliedPromotions`), en and nl.
  Needs `@propeller-commerce/propeller-v2-vue-ui` with the cart promotions.

- **An authorization manager can give a company contact a webshop login, or remove one** (PWP-1106,
  plugin parity). Contacts that come from the ERP often have no login. On Account → Authorization settings,
  a row without a login gets "Create login" and other contacts' rows get "Remove login", with a
  confirmation; neither appears on the manager's own row. The new route `/api/account/contact-login`
  (POST create, DELETE remove) runs `contactCreateAccount` / `contactDeleteAccount`, which the backend
  allows only under the order-editor key. Before it uses that key, the route checks that the verified
  viewer is an authorization manager of the company and that the contact belongs to that company. Only
  the contact id is read back: the create response also carries a session for the contact. A new login
  gets a random password nobody sees, and the contact gets the password-reset mail to set their own,
  in their own language when the shop has it. A contact who is also in a company the manager does not
  manage is refused: a login opens every company of the contact. The route checks the manager role
  upstream on each call (not from the 5-minute viewer cache), and a create whose answer is lost after
  the account was made still sends the mail.
  Needs `@propeller-commerce/propeller-v2-vue-ui` with `onContactLoginCreate` / `onContactLoginDelete`
  on `PurchaseAuthorizationConfigurator`. New labels in `PurchaseAuthorizationConfigurator`.
- **Order history sorting.** The orders, quotes and quote-requests pages offer the sort controls (date,
  total, status, both directions), and the sort is kept in the URL with the other filters (`sort`, `dir`), so
  it survives a reload and returning from an order.
- **Bundles on cluster pages.** A cluster page shows the combo deals of the selected variant, like the
  product page, and follows the variant when the shopper picks other options.
- **Closed shops are closed.** With `VITE_PORTAL_MODE=closed`, the router sends a visitor who is not logged in
  to `/login?redirect=<page>` (a 302 on the server render), and login returns there. Login, register, password
  reset and magic login stay open, plus any paths in `VITE_PORTAL_PUBLIC_PATHS`. `/api/graphql` refuses catalog
  queries from anyone the API does not know, the server sends no catalog data to such a viewer, and logout goes
  to the login page.
- **Closed shops: no catalog parts in the header for visitors.** Search, cart and the categories menu are
  hidden until the visitor logs in, so the login and register pages send no refused requests.
- **Closed shops: tighter gate, menu for buyers.** `/api/graphql` answers a visitor the API does not know only
  for sign-in, registration and password reset (an allowlist of root fields, mutations included), refused with
  `401 UNAUTHENTICATED`. A signed-in buyer gets the server-rendered menu again, and logout drops it.
- **Brand pages.** `/brand/<name>` (and `/en/brand/<name>`) lists every product whose manufacturer is
  exactly `<name>`: server-rendered first page (route `brand`, `ssrKey: 'brand'`, loader `prefetchBrand`),
  filters, sort and paging as on the search page, heading `Brand "<name>"`, and an empty state for a brand
  without products. The product page shows "Brand: <name>" below the product info, linked to its brand page.
  Brand URLs come from `configuration.urls.getBrandUrl(name, language)` (`/brand/` +
  `encodeURIComponent(name)`). The server `fetchSearch` takes a `manufacturers` option; brand listings are
  cached under their own key and the `brand` tag. New labels `SearchPage.brandTitle`, `brandNoResults`,
  `brandTryOther`, `brandSeoTitle` and `ProductDetail.brand`; tracking page and source type `brand`. No brand
  sitemap: the API has no brand list, so it would need a full catalog scan.
- **An unknown brand answers 404.** `prefetchBrand` sets `ctx.status = 404` when the brand has no products
  and no filters are set; the page still renders the heading and empty state. A blank name is a 404 with a
  plain not-found box instead of `Brand ""`. No HTML is cached by URL; the empty listing ages out of the SSR
  data cache with its TTL. Brand page views carry a stable `entity_id` (FNV-1a of the name), so the tracker
  dashboard counts each brand on its own row. Names with `$&`-style sequences render literally.
- **Recently viewed on the product and cluster pages.** Product and cluster pages record the view in the
  browser (`localStorage` `propeller_recently_viewed`, newest first, at most 12, a revisit moves to the
  front), and show a "Recently viewed" slider below the cross-sells with the earlier items, never the
  current one, priced for the signed-in user and company. A new visitor sees no strip and no query is sent.
  New label namespace `RecentlyViewed` (en, nl). Needs vue-ui's `RecentlyViewed`.
- **Order attachments can be downloaded.** The order details page lists the files the back office
  attached to the order (invoices, delivery notes) with vue-ui's `OrderAttachments`, below the
  shipments. Each download goes through `GET /api/orders/:orderId/attachments/:attachmentId?lang=`
  (`src/server/orderAttachments.js`), which verifies the session's Bearer, reads the order's
  attachments with the order-editor key, refuses anyone but the order's owner (401 anonymous, 403
  another account or a draft, 404 an unknown attachment), and streams the file with
  `Content-Disposition: attachment` and its MIME type. Only https files under
  `ORDER_ATTACHMENT_HOSTS` (default: Propeller's attachment buckets) are fetched, redirects are
  re-checked against that list, and files over 25 MB are refused. The attachment bucket is private, so
  the caller's own session token goes along as Firebase Storage auth, to
  `firebasestorage.googleapis.com` only. A refused download opened in the browser shows a one-line
  plain-text error in the page language (`?lang=`, else the shop default, else English; new label
  `OrderAttachments.downloadFailed`, en and nl) (API callers still get JSON); a GraphQL error reading the order answers 502, not
  403. Every 5xx refusal is logged with its reason (`[api/orders/attachments] <order>/<attachment>:
  <error> (<reason>)`, as in Next and Nuxt), so a file outside `ORDER_ATTACHMENT_HOSTS` shows up in
  the log. An encoded upstream body is sent without its `Content-Length`. New labels
  `OrderAttachments.*` (en, nl). Needs vue-ui with `OrderAttachments`.

### Fixed

- **The checkout no longer sends a delivery date that has passed** (PWP-1166). With one payment method and one carrier the
  checkout fills in the payment and delivery step itself, with the date saved on the cart. On an older cart that date can be
  in the past; the API refused it and the step stayed open. It now takes the first available day. Needs
  `@propeller-commerce/propeller-v2-vue-ui` with the same fix for the date field.
- **Ready for SDK 0.21** (PWP-1165). The server runs the order reads (`orders`, `order`, the order and quote PDF) and an
  authorization manager's `contactRegister` only as the SDK's own documents, checked by hash. SDK 0.21 changed those
  documents, so the order pages were refused with it. It now accepts the documents of SDK 0.21 and of 0.19. The order
  list can also be sorted by company name (label `COMPANY_NAME` in `OrderList`). A shop that upgrades to SDK 0.21 needs
  this change first.
- **Product and cluster pages load for visitors who are not logged in** (PWP-1162). The shop asked for them
  with the channel's guest account as `userId`, which the API now refuses for a storefront key ("Unauthorized
  use of userId"). A guest's product and cluster request no longer names a user; the API applies the guest
  account's order lists by itself. Listings still name it, which the API accepts.

- **A language switch drops the listing's attribute filters** (PWP-1159). Filter values are per
  language, so a value ticked in NL ("Op wand") kept filtering the EN listing, which showed the Dutch
  chip and "No products found". Switching language now leaves out the attribute filters and the page
  number; sort, price range and availability stay.

- **Order attachment downloads, after review** (PWP-1101). A file still streaming after 60 s was cut
  off after its 200: the timeout now covers only the wait for the file host's answer, and a body that
  sends nothing for 60 s is stopped. Downloads are rate-limited per IP (30 a minute, 429 with
  `Retry-After`). The download's login check is the uncached identity lookup that throws on no
  answer (`freshViewerLookup(…, { throwOnFailure: true })`): a failed lookup answers 502 with a logged
  reason instead of 401. With GraphQL errors in the order query, a refusal that may come from a
  nulled field (owner, status, the attachment) is 502, not 403 / 404. An order id beyond the GraphQL
  Int range is 404. A download the visitor cancels is no longer logged as "stream failed". The error
  page gives the reason in the page language: new labels `OrderAttachments.error401`, `error403`,
  `error404`, `error429`, `error502` (temporary failures), `errorTooLarge` and `errorSource` (a file
  the shop can't deliver).
  The order details page lists up to 100 attachments, not 12, once the app runs the SDK whose `order`
  document asks for them: the order-read allowlist accepts that document and, until every app has it,
  the previous one.
- **Closed shops: review fixes** (PWP-1094). The home page, CMS pages and the blog render only for a
  Contact or Customer the API verifies, or a verified CMS preview; any other request goes to the
  login page. SSR treats the bare `User` a forged or expired token resolves to as a guest, so a
  forged `access_token` no longer signs anyone in. The page gate lets a live session cookie (or, on
  the server, a CMS preview) through even when the viewer lookup fails, so a passing upstream error
  no longer sends a signed-in buyer to the login page; an access token `renewSession` could not
  renew counts as none. The first page after a server render is no longer re-checked in the
  browser. Every logout (inactivity, a dead session, another tab) now drops a closed shop's menu,
  not only the header button. `/.well-known/` files are served (`express.static` skipped the
  dot-folder). `VITE_PORTAL_PUBLIC_PATHS` entries with non-ASCII characters now match their
  percent-encoded URLs.
- **Closed shops: gate follow-ups** (PWP-1094). The page gate's "SSR saw a session cookie or a CMS
  preview" flag is separate from `hasSession`, so a cookie whose viewer lookup failed (or a forged one)
  no longer half signs anyone in (provider `isAuthenticated`, the selected company); it is serialized,
  so links inside a CMS preview stay in the preview, and dropped on logout. A CMS page whose viewer
  lookup gets no answer (upstream down, not a refused token) renders without its content as a 503
  instead of sending a signed-in buyer to the login page and back. SSR loaders write to their own
  request's stores: after an `await` the global active Pinia could belong to a concurrent render. A
  token upstream refuses with a 401 (the SDK reports it as "GraphQL request failed: HTTP 401 …") is
  a refusal, so that visitor goes to login, not to a 503; and a failed lookup no longer clears the
  buyer's selected company.
- **Brand page review fixes** (PWP-1095). A brand, category or search link carrying a tracking
  parameter (`utm_*`, `gclid`) or any other non-JSON query value no longer server-renders "No products
  found": the SSR prefetch parses filters with the views' own `parseFiltersFromQuery` instead of turning
  every unknown parameter into a TEXT filter. Each brand's `view_item_list` carries its own list id
  (`brandEntityId`, case-folded as the `manufacturers` filter ignores case), so a second brand viewed within 30 seconds is no longer dropped as a duplicate and
  GA4 gets a per-brand `item_list_id` and `entity_id`. The product page links the manufacturer as
  stored, untrimmed, and the brand page lists that exact name (the API's `manufacturers` filter does not
  ignore surrounding spaces), so a manufacturer with a leading or trailing space no longer gets a
  "Brand: X" link to a 404; the heading and title show the name trimmed. An unknown brand answers 404
  also with a price range from a guest who may not see prices (the listing ignores it): the server's
  verdict on what it sent upstream rides in the SSR seed, and the brand's empty state follows it on that
  URL, so the server HTML and hydration agree whatever auth state the browser holds; on another URL
  (Back, Forward) such a price range still counts as no filter. The brand SSR cache key includes the
  search term.
- **Stock filter and account dashboard follow-ups** (PWP-1107):
  - `?availability=in-stock:N` caps N at 99999. A larger N (past the API's Int range) failed the product
    query.
  - Search (SSR and CSR views): a filter that leaves no results keeps the filter panel and the toolbar
    chips, and the grid shows "No products found". It used to show the no-results page for the term with no
    way to undo the filter.
  - Search analytics: the `search` event's dedupe key carries the price range and the stock filter,
    `filters_active` counts an active price range and stock filter, and the events fire only for a response
    that belongs to the current filters and page. A page change (or a filter change off page 1) used to send
    the previous response's `results_count` and items under the new key, and the right event was then
    dropped as a duplicate.
  - Order statuses `VALIDATED` and `ORDER` (the latest-orders card's defaults) have en/nl labels, and the
    Dutch card title is "Laatste bestellingen" (was "Lopende bestellingen", "ongoing orders").
  - The filter panel showing a reloaded or shared stock filter comes with the vue-ui `GridFilters` fix.
- **Order filters: the sort control's label and malformed URL dates** (PWP-1103). The orders, quotes and
  quote-requests filters label the sort controls "Sort by" / "Sorteren op" (new `OrderList` label
  `colSortInput`) instead of the raw "SortInput". A `dateFrom` / `dateTo` in the URL that is not a real
  `YYYY-MM-DD` date is ignored instead of breaking the order list.

- **An over-limit purchaser can no longer check out or accept a quote above the limit.** Opening `/checkout`
  directly sends them back to the cart (where "Send for authorization" is offered). For a contact with a
  PURCHASER limit, `/api/graphql` answers 403 to: `cartProcess` with any status but `REQUEST` when the cart
  (read with their own session: company, `total.totalNet`, `purchaseAuthorizationRequired`) is above the limit;
  `orderSetStatus` to anything but `REQUEST` for an order this browser processed as a quote request above the
  limit (flagged in the signed last-order cookie); and quote acceptance (`orderSetStatus` to NEW) when the
  quote's `total.net` is above the limit for its company. A cart the API marks
  `purchaseAuthorizationRequired: false` passes; an unreadable cart or quote is refused. A document with
  `cartProcess` next to other fields is refused for everyone. The total incl. VAT is
  compared, also with a core-ui that reads `totalGross`, and a 0 limit authorizes nothing. New label
  `QuoteActions.overLimitMessage`.
- **The purchase-limit check can no longer be stepped around** (PWP-1105). `/api/graphql` refuses
  `cartValidateAndProcess`, which placed an order past the check, every order and tender mutation the
  shop never sends (`orderCreate`, `orderUpdate`, `orderItemCreate`, `orderItemUpdate`,
  `orderRevisionRestore`, `tenderStart`, `tenderProcess` and the rest, all but `orderSetStatus`), and
  every order-status mutation. Every `cartProcess` reads the cart first, now with its `contactId`: a
  contact's cart is processed only with that contact's own session (in any of its companies), a
  company's cart without a contact only by a contact of that company, so leaving the session out (or
  using another account) no longer skips the limit. A cart the shopper's own session can't read goes
  on only for a guest or customer, and only when the order-editor key shows it belongs to no contact
  and no company. A cart id or status left to a variable's declared
  default is refused instead of skipping the check. An order processed as an over-limit quote request stays one whoever sends the
  status change, signed in or not. The check asks the API who the viewer is each time it needs to (no
  cache); a failed lookup refuses instead of counting as "no limit", as does an error that may hide
  the limits (only one on the contact's company list is tolerated). Every other viewer lookup keeps a
  viewer that came back despite errors on its sub-fields, so a signed-in user is never made anonymous
  by one. A token the API doesn't accept is no viewer; a 401 for the API key or an unreadable answer
  is a failed lookup. A quote without a company is measured against the contact's default company,
  and one without a total counts as over. A purchaser's `cartProcess` runs only as the SDK's own
  document, and the order it places is held from the moment its id is known while it is read back
  with the order-editor key: when it came out above the limit (for a cart the API approved above the
  limit: above that cart's own total by more than five cents) or can't be read, it is set to
  `REQUEST` (tried twice, logged when it fails) and stays held, so the checkout can't make it an
  order; otherwise the hold is lifted. The payment routes refuse a held order, and a payment
  notification for one is logged and not processed. The server's record of held orders is the
  authority (the last-order cookie's flag only mirrors it) and keeps a hold 30 days; it lives in the
  process, so a shop on several instances needs a shared store for it. The refusals now say which
  case it is: an order above the limit, a quote above the limit, or a checkout that couldn't be
  checked.
- **A category page states its number of products** on first load. `itemsFound` started at 0 and was only
  filled by the route watcher, so the grid toolbar's count never showed on a direct visit. It is now seeded
  from the server data, as the search page already was.
- **Opening `/checkout` directly works.** A reload, link or bookmark to the checkout bounced to `/cart`: the
  checkout checked for items on mount, before the client entry had loaded the cart. The cart store now has
  a `loaded` flag; the checkout shows a loading state until it is set and decides "empty" only then. The
  thank-you page of a card payment also waits for it before clearing the cart, so a late cart load can no
  longer put the paid cart back.
- **The thank-you page clears only the cart that was paid.** When the cart that loads is a different,
  newer one (the paid cart is already gone on the server), it is kept; a parked manager cart is still
  dropped. (PWP-1115)
- **An add to cart made while the cart loads is kept.** The client entry's late cart load no longer
  overwrites a cart written in the meantime (an early add, a company switch), and it settles the
  checkout's loading state even if the load throws. (PWP-1115)
- The checkout's loading state is announced to screen readers. (PWP-1115)

## [1.24.4] - 2026-12-22

### Security

- **A page never holds another visitor's account.** When a logged-in user and someone else opened a page at the
  same moment, the server could write the user's name, e-mail address and company addresses into the other
  visitor's page: after waiting for the API, the page loaders took whichever Pinia was active in the process.
  They now use their own request's Pinia (`ssrContext.pinia`), and a test fails on a store resolved without it.
  Shops scaffolded from an earlier version need this change in `src/router/ssrPrefetch.ts`,
  `src/entry-server.ts` and `src/lib/server-context.ts`. (PWP-1163)

## [1.24.3] - 2026-11-20

### Fixed

- **Self-registration no longer depends on the storefront key's rights.** Its contact step
  (`contactRegister`) needs a role the storefront key shouldn't have, so it now runs with the order-editor
  key and without a Bearer, like the company and address steps: only the SDK's own document, only for a
  guest, only into the company this browser just created (signed registration cookie), once. Any other
  `contactRegister` that isn't an authorization manager's call is refused. (PWP-1134)

## [1.24.2] - 2026-11-20

Follow-up to the 2026-11 security review (PWP-1120).

### Security

- **Only self-registration creates a company.** The proxy refuses every `companyCreate` that isn't the
  registration step (the SDK's own document, anonymous, rate-limited, registration fields only), also when
  it is aliased or sent next to other fields. Before, a hand-written `companyCreate` went to Propeller with
  the storefront key, without the rate limit or the field filter, wherever that key may create companies.
  (PWP-1134)
- CMS rich text uses the same allowlist as propeller-next: `del`, `ins`, image `srcset`, table `align` and
  `language-*` classes on `code` are kept. (PWP-1128)

### Added

- `REGISTRATION_LIMIT_PER_IP` (default 5) and `REGISTRATION_LIMIT_TOTAL` (default 30): companies
  self-registration may create per hour, per IP and in total; `0` means no limit. Read per registration,
  so `.env` works too. Set the total to the shop's real sign-up volume: whoever reaches it blocks
  registration for everyone until the hour ends. (PWP-1134)

## [1.24.1] - 2026-11-20

Follow-up to the 2026-11 security review (PWP-1120).

### Security

- **Logged-in buyers could work out the merchant's cost price** from a bulk-price tier: on a
  `COST_PRICE_PLUS` tier, `discount.value` is the markup on cost. Discount records now keep only their ids,
  dates, `quantityFrom` and type, for every viewer, in the proxy and in SSR; cart and order discounts
  (numbers) are unchanged. `bulkCostPrices` is removed from every answer. (PWP-1124)
- The proxy refuses, for every viewer, an alias on `discount`, on any field inside a discount record or a
  discount fragment, and on `bulkCostPrices`. (PWP-1124)
- `/api/mollie/payment-status` answers only the order's owner (the browser that placed it or its account);
  anyone else gets the same answer as an unknown payment. (PWP-1127)
- Both payment-status routes return a generic error and log the provider's message instead of sending it
  to the browser. (PWP-1127)
- create-payment passes the viewer's user id to the PSP only when that viewer placed the order. (PWP-1127)
- **`contactRegister` runs only as an authorization manager's elevated call, or as a guest's
  self-registration into the company its browser just created** (signed registration cookie), once.
  Before, a guest could create a contact inside any existing company: the storefront key accepts any
  `parentId`. Everything else is refused in the proxy, also when `contactRegister` is aliased or sent
  next to other fields. (PWP-1145)

### Fixed

- The machines query of vue-ui (`machine_<n>: machine(...)`) is no longer refused as a foreign alias when
  prices are hidden. (PWP-1124)
- The proxy's viewer lookup gives up after 10 seconds instead of holding the request open. (PWP-1124)

### Tests

- The hand-written GraphQL queries (viewer, payment order, token refresh) are validated against a snapshot
  of the Propeller schema (`frontend/src/server/__fixtures__/propeller-schema.graphql`, descriptions
  stripped). Refresh it with `node scripts/update-propeller-schema.mjs <path-to-sdl>` from `frontend/`.

## [1.24.0] - 2026-11-19

Security release: covers the 2026-11 security review (PWP-1120).

### Dependencies

- `propeller-sdk-v2` ^0.19.2: never elevates `passwordResetLink` by default.
- `propeller-v2-mollie` ^0.2.5: the webhook acts only on a payment of the order total and never moves a placed order back.
- `propeller-v2-msp` ^0.1.4: the same for MultiSafepay, plus signed notifications that reject stale and future timestamps.
- `propeller-v2-punchout` ^0.1.1: the auto-post form accepts only https return URLs (http for loopback hosts only).
- `propeller-v2-vue-ui` ^0.33.6: SearchBar, ProductBundles, ProductBulkPrices and GridToolbar hide prices from guests in semi-closed and closed portals; `magicLogin` fails without a session; core-ui 0.13.2 (closed portals, JSON-LD escaping).

### Security

- **`passwordResetLink` never runs with the order-editor key** (#1). It
  returns the reset link to the caller, so anyone could take over an account
  by its email address. Removed from the proxy's elevated set and from the
  Mollie, MultiSafepay and PunchOut client lists. Nothing in the shop calls
  it: forgot-password sends the mail through
  `triggerPasswordSendResetEmailEvent`.
- **Checkout mutations get the order-editor key only for the order this
  browser just placed** (#2). `orderSetStatus`, `triggerQuoteSendRequest` and
  `triggerOrderSendConfirm` used to run with the order-editor key on any order
  id. They are now elevated only when `input.orderId` is the order in the
  signed `propeller_last_order` cookie (set on `cartProcess`, guests and
  logged-in shoppers alike), each at most once per order (flags signed into
  the cookie plus a server-side record), and `orderSetStatus` only with the
  checkout's own values (NEW, REQUEST or UNFINISHED; payment OPEN or absent).
  An elevated mutation (these three, quote acceptance and `contactRegister`)
  runs only as the SDK's own document, pinned by hash: the caller no longer
  chooses what the order-editor key selects on the returned order or contact
  (e.g. the company's contacts); any other document for them is refused
  (403), never sent on the storefront key instead. A document with one of the
  three checkout mutations anywhere that isn't elevated (another order, a step
  already run, hidden next to another field) is refused the same way instead
  of going upstream on the storefront key.
  Accepting a quote (`orderSetStatus` NEW on a quotation) is elevated only
  for the verified shopper who placed that quotation (see "Orders are read
  only by their owner").
- **New env var `COOKIE_SIGNING_SECRET`** signs the last-order cookie (and
  the registration cookie below) with a purpose label and an expiry. Unset,
  a key derived from `SSR_ORDER_EDITOR_API_KEY` is used and a warning logged;
  the API key itself is no longer the HMAC key. Last-order cookies issued
  before this release no longer verify (they lived an hour).
- **`contactRegister` with the order-editor key only for a manager**
  (open question 1). The authorization-settings "add contact" call is
  elevated only when the upstream-verified viewer is an authorization manager
  of `input.parentId`'s company; a token that merely looks like a JWT no
  longer counts as a session.
- **The GraphQL proxy forwards only `query`, `variables` and
  `operationName`** (#3). Persisted-query hashes (`extensions`) and other keys
  are dropped; a body that isn't JSON, has no string `query` or doesn't parse
  is refused with 400. The anonymous cache key hashes the forwarded body.
- **Schema introspection is refused** (#13): `__schema` / `__type` answer 403
  (`__typename` is fine). Every proxy refusal is a JSON GraphQL error with
  `extensions.code: FORBIDDEN`.
- **The proxy parses each document once** (#17) and answers errors
  generically, logging only the error name in production (#15).
- **Semi-closed and closed shops no longer leak prices through
  `/api/graphql`** (#4). With `VITE_PORTAL_MODE` `semi-closed` or `closed`,
  every proxy response is stripped unless the Bearer belongs to a Contact or
  Customer that upstream verified (looked up once per token, cached for a few
  minutes, fails closed); a made-up `access_token` cookie no longer counts.
  `hidePrices` now also clears cart, order, search (`effectivePrice`),
  discount, margin, cost, tax-level and payment amounts, checked by a test
  against every SDK type. For those visitors, aliased price fields
  (`p: price`), inline price filters and `PRICE` sorts are refused, and price
  filters and sorts in the variables are removed, so the shop's own listings
  keep working. Anonymous responses are stripped before they are cached.
  `open` shops are unaffected and pay no lookup.
- **SSR hides prices in `closed` shops too**, and only a signed-in Contact or
  Customer counts as logged in (core-ui's `isContentHidden` covers
  semi-closed only). The anonymous SSR cache is now keyed on whether the
  render carries a token, not on whether its viewer lookup succeeded, so a
  failed lookup with a valid token can't store a contact-priced object for
  everyone.
- **Self-registration keeps working with a storefront key limited to its
  role** (#12). The package `RegisterForm` runs `companyCreate` and
  `companyAddressCreate` from the browser. The proxy now sends exactly the
  SDK's own two documents (checked by a sha256 of the printed document; a test
  fails when an SDK upgrade changes them) with the order-editor key and
  without the Bearer: `companyCreate` only for anonymous visitors, 5 per IP
  and 30 in total per hour, `input` reduced to name, VAT, CoC, email and
  phone; `companyAddressCreate` only for the company this browser just created
  (signed httpOnly `propeller_registration` cookie, 15 minutes), once per
  address type.
- **The session token is an httpOnly cookie** (V1). Browser code no longer
  stores or reads a token: no `accessToken` / `refreshToken` in
  localStorage, no JavaScript-written `access_token` cookie, and the token is
  no longer serialised into the page's `__INITIAL_STATE__` (the auth store
  holds a `hasSession` flag instead). Logins hand their tokens to
  `POST /api/auth/session`, which sets `access_token` (8 h) and
  `refresh_token` (30 days) as httpOnly, SameSite=Lax cookies, Secure in
  production; `DELETE /api/auth/session` logs out. The SDK client never sends
  an Authorization header; the proxy takes the Bearer from the cookie. The
  package's login, magic-login and registration flows keep working unchanged:
  the app's client turns their `setAccessToken` into the session call and
  holds the next request until the cookie is set. An access token that is
  missing or about to expire is renewed server-side from the refresh cookie
  (proxy, SSR and every other route; one exchange per refresh token), so a
  session now lasts up to 30 days instead of dying after the token's hour.
  Tokens an older build left in localStorage are deleted on the first page
  load; a session from before this release lasts until its token expires.
- **Login CSRF closed** (#8): the session routes accept only same-origin
  requests (an `Origin`, when sent, must be the request's own host,
  `x-forwarded-host` or `VITE_SITE_URL`); `POST` also requires
  `application/json`, which a cross-site form can't send. Logout has the same
  origin check (#16).
- **Rate limits key on the real client address** (#6). The first
  `X-Forwarded-For` entry is whatever the client sent, so a random header per
  request gave a fresh bucket each time. The proxy limit, the form limits
  (contact, price request), registration and reCAPTCHA's `remoteip` now use
  the entry the reverse proxy added: new env var `TRUSTED_PROXY_HOPS`
  (default 1 = nginx; 2 with a CDN in front; 0 = no proxy, socket address).
  `X-Real-IP` is no longer read. Only the reverse proxy may reach the app
  port.
- **Price-request confirmations are capped per address** (#10): at most 3
  a day to one address, whatever IP asks. Past the cap the shop still gets
  the request; only the shopper's copy is skipped, so nobody can block
  someone else's requests.
- **Login redirects stay on the site** (#14): `?redirect=` on `/login` and
  `/magic-login` is followed only when it is a local path (no scheme, `//`,
  `/\` or control characters).
- **Preview redirects stay on the site** (#14, final review). `/api/preview/exit`
  (no secret, live whenever Prepr or the Strapi preview is on) turned
  `?redirect=\evil.test` into `Location: /\evil.test`, which a browser opens as
  https://evil.test/. The slug of `/api/preview` had the same gap. Both now add
  the leading slash first and then refuse `//` and `/\` (exit falls back to `/`,
  preview answers 400).
- **No error text from mail or the tracker database in logs or responses**
  (#15): contact and price-request mail failures log only the error name and
  SMTP codes (SMTP messages quote addresses); `/api/tracker` answers generic
  errors and logs codes only.
- **Smaller hardening** (#16): `/api/revalidate` and `/api/cms-revalidate`
  compare the secret in constant time; `/api/track` is rate limited (120 per
  minute per IP) and takes the contact, company and user mode from the
  verified session instead of the request body (a contact may only name a
  company it belongs to); the preview redirect strips tabs and newlines
  before its off-site check, so `\t//evil.test` no longer passes; Express no
  longer sends `X-Powered-By`. The Prepr visitor IP uses the same trusted
  client address as the rate limits.
- **Security headers on every response** (#9). One Express middleware, ahead
  of all routes, sets a Content-Security-Policy mirroring the Next
  boilerplate's production policy (scripts from self plus inline, Prepr,
  Google Tag Manager and reCAPTCHA only when those features are on;
  `connect-src 'self' https:`; YouTube/Vimeo frames; `base-uri` and
  `form-action 'self'`), `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`, a `Permissions-Policy`
  and, in production, HSTS. SSR pages used to get only the framing headers
  and API answers none. Framing is unchanged (`frame-ancestors 'none'` +
  `X-Frame-Options: DENY`, or the active CMS editor). The PunchOut transfer
  page, which auto-posts the cart to the buyer's system, has no `form-action`
  limit. Development keeps `'unsafe-eval'` and websockets for Vite.
- **PSP payments charge the order's own total, for its owner only** (#19).
  `/api/mollie/create-payment` and `/api/msp/create-payment` took `orderId`,
  `amount`, `currency` and `redirectUrl` from the browser and ran with the
  order-editor key: anyone could pay one cent for any unfinished order and
  have the webhook mark it paid, or point the PSP's return at another site.
  Now the order must be the one this browser just placed (signed
  `propeller_last_order` cookie) or one the verified shopper placed;
  it must be UNFINISHED; amount and currency come from the order as upstream
  has it (`total.net`, incl. VAT, rounded half-up to cents); the return URL
  is the thank-you page on `VITE_SITE_URL` (in production create-payment
  answers 503 without it; only development falls back to the request's own
  origin, which comes from the client's Host header); the user id is the
  verified viewer's; same-origin JSON only.
  `/api/msp/payment-status` answers only the order's owner. The MultiSafepay
  webhook verifies the `Auth` signature on POST notifications with the site
  API key (`MSP_TEST_KEY` / `MSP_LIVE_KEY` per `MSP_TEST_MODE`) and refuses
  a POST that doesn't verify; GET notifications, which carry no signature,
  only make the provider re-fetch the transaction from MultiSafepay.
- **MultiSafepay GET notifications run order processing only while the order
  awaits payment** (final review #1). An unsigned MSP GET (what propeller-v2-msp 0.1.3 orders
  send) could name any order id, and the provider re-applies NEW/PAID, the
  confirmation mail, PDF and cart delete for every paid status: walking order
  ids re-mailed customers and reset back-office statuses. GET notifications are
  now limited to 30 per minute per client IP and 10 per hour per order (429,
  MSP retries) and run the provider only while the order, read with the
  order-editor key, is still `UNFINISHED`; otherwise they are acknowledged and
  do nothing. A signed POST is processed only when its signed body's
  `order_id` is the query's `transactionid` (403 otherwise); signed POSTs,
  refunds included, are still processed whatever the order status. Behaviour
  change: refund and chargeback notifications for orders created before the
  propeller-v2-msp bump (notified by unsigned GET) are no longer applied
  automatically; record those in the back office. Mollie notifications are
  unchanged (unguessable payment ids, order id from Mollie's own metadata).
- **Logout clears what the session left in the browser** (final review #2).
  `DELETE /api/auth/session` now also clears `propeller_last_order`,
  `propeller_registration` and the pending punchout cookie, so the next person
  on a shared browser can't open or pay for the previous user's last order.
  Only the magic-login page's own call right before its token exchange
  (`?keep=punchout-pending`) keeps the pending punchout entry that exchange
  activates; the page now awaits that call before the exchange starts.
- **A checkout mutation runs once per order, also under parallel requests**
  (final review #4). The proxy recorded the spend only after the upstream call
  succeeded, so N parallel `triggerOrderSendConfirm` requests with the same
  last-order cookie could all get the order-editor key. The spend is now
  checked and recorded in one step right before the upstream call (the others
  get 403) and released when the call fails.
- **Checkout sent the ex-VAT total to the PSP.** It posted `totalGross`,
  which Propeller uses for the total excluding VAT; it now sends `totalNet`
  (incl. VAT). The server's own amount wins either way.
- **A PunchOut session starts only with its own magic-token login** (#20).
  `/api/punchout/enter` used to activate a punchout session for anyone who
  opened a link with any `mtoken` and a `HOOK_URL` of their choice; one click
  on the cart's transfer button then posted the cart, with negotiated prices,
  to that URL and emptied it. Now `enter` stores only a signed, 10-minute
  pending session bound to sha256(mtoken); the GraphQL proxy promotes it to
  the signed `punchout` cookie when upstream accepts `magicTokenLogin` for
  that same token. A failed magic login, a password login and logout clear
  the punchout cookies. The return URL must be https and, when the new env
  var `PUNCHOUT_HOOK_HOSTS` (comma-separated hostnames) is set, one of those
  hosts; it is checked at entry and again before the transfer reads or
  deletes the cart, so a refused URL keeps the cart. cXML's BrowserFormPost
  URL and buyer details now travel from the shared-secret-authenticated setup
  signed and bound to the token instead of as query parameters. The transfer
  route is same-origin only and 404s with PunchOut disabled.
- **The price gate refuses aliases the SDK doesn't use** (#4, follow-up).
  `hidePrices` works on response keys, so an alias could move a price under a
  key it keeps: `priceData { per: list }`, or a whole catalogue page as
  `priceData: products(...) { per: items { ... price } }`. For a visitor the
  gate applies to (semi-closed or closed, no verified Contact or Customer)
  every alias except the SDK's own (`urlId: categoryId`, checked by a test
  against every SDK document) is refused with a FORBIDDEN error, before the
  anonymous cache. Inside `priceData`, `hidePrices` now keeps the display
  enums only as strings and `per` only as a scalar. A blank `access_token`
  cookie or Bearer (`%09`) counts as no token: no viewer lookup, SSR renders
  as a guest.
- **CMS rich text is sanitised** (#21). `RichTextBlock` renders the body with
  `v-html` on the shop's own origin, and neither Strapi markdown (`marked`
  passes raw HTML through) nor Prepr's `Text.html` was cleaned, so a CMS
  editor could run script as any visitor. The providers now pass rich text
  through an allowlist (`sanitize-html`, new dependency): prose tags and
  images only, links and images over http(s) (links also mailto/tel), no
  scripts, styles, frames, forms, event handlers or `javascript:` URLs;
  new-tab links get `rel="noopener noreferrer"`.
- **Prepr drafts need the signed preview cookie** (V2). A hand-set
  `prepr_preview=1` cookie unlocked draft content, and without
  `PREPR_PREVIEW_SECRET` the preview route accepted the public default
  `prepr-preview`. The cookie is now HMAC-signed (`COOKIE_SIGNING_SECRET`,
  own purpose label, 12 hours) and httpOnly; the preview route and the cookie
  work only while `PREPR_PREVIEW_SECRET` is set (404 otherwise), and the
  example value is empty. **Prepr shops that relied on the default secret
  must set `PREPR_PREVIEW_SECRET` and update the preview URL in Prepr.**
- **`xlsx` 0.20.3 from the SheetJS CDN** (#18). 0.18.5, the last npm
  release, has a prototype-pollution and a ReDoS advisory. The quick-order
  upload now uses the SheetJS build
  (`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`, same API, no
  dependencies); the build server must be able to reach cdn.sheetjs.com.
- **Orders are read only by their owner.** The GraphQL proxy forwarded
  `order`, `orders`, `orderGetPDF` and `quoteGetPDF` on the storefront key,
  which on some tenants answers any order id: anyone could open another
  customer's order (name, address, e-mail, phone), and the anonymous proxy
  cache kept such answers for 24 hours. A query that reads an order (at any
  depth, aliased or in a fragment) now runs only as the SDK's own `order`,
  `orderGetPDF`, `quoteGetPDF` or `orders` document, unchanged (pinned by
  hash, so nobody chooses what the order-editor key selects, e.g. the
  company's contacts; update the hashes after an SDK upgrade that changes
  them, a test fails until then), and only for the signed-in
  shopper (verified upstream) who placed it (`order.userId`, looked up with
  the order-editor key), their own `orders` search (`userId` their own id,
  `companyIds` only their own companies), or a guest's `order` of the order
  this browser just placed (signed last-order cookie, no PDF). Those reads go
  upstream on the order-editor key without the session token and are never
  cached; anything else gets a 403 `FORBIDDEN` error, which the order pages
  show as the access-error view. `orderRevision(s)`, `tender`,
  `orderAddress(es)`, `addressesByOrderId`, `shipment(s)`,
  `shipmentItem(s)` and `payment(s)` are refused for everyone (the storefront
  key answers them for any order; the shop never sends them). An order read
  served with the order-editor key loses every `costPrice` key before it is
  returned (see "No merchant cost prices anywhere"). The payment routes and quote acceptance
  decide ownership the same way instead of by what the session's token can
  read. **Order pages now need `SSR_ORDER_EDITOR_API_KEY`** (without it every
  order read is refused); reads by `orderUUID` are refused. Because the
  order-editor key skips Propeller's visibility rules, drafts
  (`DRAFT_ORDER`, `DRAFT_QUOTATION`, any `DRAFT…` status) are refused to
  their owner too, and an `orders` search must name its statuses, only those
  the account pages list: NEW, CONFIRMED, VALIDATED, ORDER, QUOTATION,
  REQUEST.
- **Log-safe PSP and PunchOut errors** (#15, follow-up). The Mollie and
  MultiSafepay payment-status routes, the Mollie webhook and the PunchOut
  token mint and cart load logged the raw error message, which can carry
  upstream URLs and details; they now log only the error's name and code.
- **README: API keys and roles.** What the storefront key and the
  order-editor key may do, that the account order pages need the order-editor
  key, and that an SDK upgrade changing a pinned document needs the hash lists
  updated.
- **No merchant cost prices anywhere.** The storefront key returns
  `priceData.costPrices` and `inventory.balance.costPrice` to any visitor, and
  the SDK's product, listing, cart and order documents select them, so every
  shopper could read the merchant's purchase prices (the price gate only
  cleared them for gated guests). Every `/api/graphql` answer and every SSR
  catalog result now loses all `costPrice` / `costPrices` keys, for every
  viewer in every portal mode, before it is cached (`forVisitor` in
  `src/server/hidePrices.js`, shared by the proxy and `src/lib/server.ts`); an
  alias on either field is refused (403). Nothing in the shop displays them.
  `price.cost` / `bulkPrices[].cost` (ProductPrice.cost) carry the same number
  and go the same way.
- **SSR listings ignore a guest's price range and price sort in restricted
  shops** (#4, follow-up). The category and search pages passed
  `minPrice` / `maxPrice` and `sortField=PRICE` from the URL upstream for
  everyone; the response strip keeps `itemsFound`, so a semi-closed or
  closed guest could narrow a product down to its exact price in a few dozen
  requests. The SSR fetchers now drop both for viewers who may not see
  prices, before the query and its cache key are built, and accept a sort
  field and order only from their enums. The sort dropdown no longer offers
  PRICE to those visitors in `closed` shops either (the package already hid
  it in `semi-closed`). Open shops and signed-in contacts are unaffected.

## [1.23.8] - 2026-11-19

### Fixed

- **Product and other responsive grids keep their columns** (PWP-976). Pins
  `@propeller-commerce/propeller-v2-vue-ui` `^0.33.5`, whose stylesheet
  restates the grid breakpoints so a Tailwind sheet loaded after it can't
  flatten them.

## [1.23.7] - 2026-11-12

### Fixed

- **English breadcrumbs link to a working page.** A category with no English
  slug was linked as `/en/category/1714` and answered 404. Pins
  `@propeller-commerce/propeller-sdk-v2` `^0.19.1`, whose category path now
  carries every language's slug, so the link falls back to the first one.
  The category heading of a category with no name in the active language
  falls back to the URL slug instead of rendering empty, as on Nuxt.
- **Forgot password no longer reveals which addresses have an account.** Pins
  `@propeller-commerce/propeller-v2-vue-ui` `^0.33.4`: every request shows
  the same confirmation.
- **The product URL follows the language.** After a language switch, or on a
  stale slug, the product page swaps in the product's slug for the active
  language, as Next does.
- **Authorization settings and requests are manager-only.** A contact without
  the authorization-manager role who typed the URL got the manager component;
  the pages now render nothing for them, as the menu already hid the links.

## [1.23.6] - 2026-11-12

### Fixed

- **Password reset, registration, the specifications tab, English
  breadcrumbs and the cart's quote button now work** (PWP-971). Pins
  `@propeller-commerce/propeller-v2-vue-ui` `^0.33.3`, whose `ForgotPassword`,
  `RegisterForm`, `ProductTabs`, `Breadcrumbs` and `CartSummary` take the
  GraphQL client, language, configuration and user from the provider when a
  page leaves the prop out, as this app does.

### Changed

- **Every develop deploy now runs the storefront tests** (PWP-971). After
  `deploy:dev` answers, the pipeline starts this app's suite in
  `qa/storefront-testing` and goes red when it does.

## [1.23.5] - 2026-11-12

### Fixed

- **A magic link no longer ends on the login page while the contact is
  logged in** (PWP-1066). Logging in sets the company, which remounts the
  page, so `MagicLoginView` sent its one-time token a second time; the API
  refused it as already used, and depending on timing the shop went to
  `/login?magic_expired=1`. The sign-in now runs once per token, and a
  remounted view waits for that result.
- **The order subtotal no longer includes the shipping costs** (PWP-1070).
  Pins `@propeller-commerce/propeller-v2-vue-ui` `^0.33.2`, whose
  `OrderTotals` takes the shipping and transaction costs out of the subtotal.

## [1.23.4] - 2026-11-12

### Fixed

- **VAT lines show the exact rate (PWP-1065).** Pin `propeller-sdk-v2`
  0.19.0 and `propeller-v2-vue-ui` 0.33.1. The API's VAT rate was a rounded
  whole number, so the cart, checkout, order and authorization-request
  totals showed the Swiss 8.1% as "8%", and dropped the VAT line of a rate
  under 1%. They now show the exact rate in the shop's number format
  ("8,1%" in Dutch). Whole rates such as 21% and 9% look the same as before.
- **Authorization-request prices follow the shop language.** The request
  detail on the authorization-requests page always formatted amounts in
  Dutch with "€"; it now uses the storefront language and currency, like
  the cart.

## [1.23.3] - 2026-11-10

### Security

- **A semi-closed shop no longer sends prices to visitors who are not logged
  in** (PWP-1051). The prices were hidden on screen but still in the page
  source. The server-side product, category, search and cluster fetches now clear `price`, `bulkPrices`, `surcharges`, bundle
  prices, the amounts in `priceData` and the listing's `minPrice` /
  `maxPrice` when the portal mode is `semi-closed` and nobody is logged in.
  Logged-in visitors get the full data as before.

### Fixed

- **The guest thank-you page loads the order** (PWP-1078). It showed "Geen
  toegang" because the proxy never let a guest read the order just placed. As
  in the Next and Nuxt boilerplates, the proxy now sets a signed httpOnly
  `propeller_last_order` cookie when `cartProcess` returns an order id, and an
  anonymous `order` query for exactly that id uses the order-editor key. That
  response is never cached.
- **The search error is translated** (PWP-1074). The `SearchBar`
  dictionaries gain `searchError`, so a failed search reads "Zoeken is nu niet
  beschikbaar. Probeer het opnieuw." on Dutch shops instead of the English
  fallback.

## [1.23.2] - 2026-11-04

### Changed

- **Pin `propeller-v2-vue-ui` 0.33.0.** `RegisterForm` can now register
  without a password (`:show-password="false"`, which also skips the automatic
  login) and without the welcome email (`:send-welcome-email="false"`), for
  shops that approve each account in the backoffice and send a set-password
  link. The register page keeps today's behaviour; both props default to `true`.

## [1.23.1] - 2026-11-04

### Changed

- **Pin `propeller-sdk-v2` 0.18.1.** A query that loses its connection to the
  API is now sent once more before the error is thrown, so a server-rendered
  page no longer answers 500 on a single dropped connection where a reload
  worked (PWP-1062). Mutations are never resent. Also refreshes
  `propeller-v2-msp` 0.1.3, `propeller-v2-cms-vue` 0.1.6 and
  `propeller-v2-core-ui` 0.13.1 (CI and docs only, no code change).

## [1.23.0] - 2026-10-30

### Upgrade

- **Rename the API-key variables.** `VITE_API_KEY` → `SSR_API_KEY` and
  `VITE_ORDER_EDITOR_API_KEY` → `SSR_ORDER_EDITOR_API_KEY`. The server no longer
  reads the `VITE_*` names, so an unrenamed `.env` runs with no key. **Rotate
  both keys** if they were ever set as `VITE_*` at build time: they were
  inlined into the published browser JavaScript.
- Set `TRACKER_ACCESS_SECRET` to keep using `/tracker`; without it the
  dashboard and its API answer 404.
- Set `CONTACT_TO_EMAIL` for the CMS contact-form block to deliver mail.

### Security

- **The storefront can no longer be framed by other sites.** Pages now send
  `frame-ancestors 'none'` and `X-Frame-Options: DENY` (clickjacking), as the
  Next boilerplate does. A Prepr shop allows `https://*.prepr.io` and a Strapi
  shop with preview on allows the Strapi origin, through CSP only.
- **The tracker dashboard and its data API were open to anyone** (PWP-1077).
  `/tracker` (every sub-path and language prefix) and every `/api/tracker*`
  route now require HTTP Basic auth: any username, the password is
  `TRACKER_ACCESS_SECRET`, compared in constant time. Unset → 404.
- **The GraphQL proxy chose the order-editor key from the client-sent
  `operationName`** (PWP-1078), so any query named like an order-editor
  mutation ran with the privileged key. The proxy now parses the document and
  elevates only a single operation whose single top-level field is on the
  allowlist; `contactRegister` additionally needs the order-editor client id
  and a signed-in session. The unused `/api/order-editor` pass-through, which
  added the order-editor key to every request, is removed.
- **The build inlined API keys into the browser bundle** (PWP-1079). The
  browser client no longer reads `VITE_API_KEY` / `VITE_ORDER_EDITOR_API_KEY`
  (the SDK runs in proxy mode and ignored them), and the tracking config no
  longer reads `import.meta.env` as a whole object, which made Vite inline every
  `VITE_*` setting into the bundle.

### Added

- **Abuse protection on `/api/contact` and `/api/price-request`.** A per-IP
  rate limit (5 contact and 10 price requests per 10 minutes, per server
  instance) answers 429 `rate_limited` with `Retry-After`. A filled-in
  `website` honeypot answers as a success but sends nothing; the contact form
  carries the hidden field.
- The price-request page forwards the `website` honeypot from `PriceRequestList`
  (vue-ui 0.32.0) in its POST body, sending an empty string when the installed
  package does not supply it yet.
- **Optional reCAPTCHA v3** on both endpoints, on only when
  `RECAPTCHA_SECRET_KEY` and `VITE_RECAPTCHA_SITE_KEY` are both set
  (`RECAPTCHA_MIN_SCORE`, default `0.5`). The script loads lazily on the
  contact form and the price-request page only. A missing, invalid or
  low-scoring token answers 400 `captcha_failed`; an unreachable Google answers
  503 `captcha_unavailable`.
- Translated `rateLimited` and `captchaFailed` errors (`en`, `nl`) on the
  contact form and the price-request page.
- **Strapi side-by-side preview.** With `CMS_PROVIDER=strapi` and
  `STRAPI_PREVIEW_SECRET` set (equal to the Strapi app's `PREVIEW_SECRET`),
  `/api/preview` turns preview on for `status=draft` and off for
  `status=published`, then redirects to the page in the edited locale. Pages,
  the CMS catch-all and the blog then read Strapi drafts (`status=draft`)
  without any cache. The preview cookie carries a value derived from the
  secret, so a hand-set cookie does not unlock drafts.
- While Strapi preview is enabled, HTML responses send
  `Content-Security-Policy: frame-ancestors 'self' <Strapi origin>` so the
  Strapi admin can frame the storefront. Preview responses are `no-store`.
- `/api/preview` rejects protocol-relative and absolute slugs (`//host`,
  `https://…`) instead of redirecting off-site, for Prepr too.

### Fixed

- **The CMS contact-form block showed success but sent nothing** (PWP-1085). It
  now posts to the new `POST /api/contact`, which mails `CONTACT_TO_EMAIL` with
  the visitor as reply-to, and shows a translated error unless the send
  succeeded. The block's labels gain `en` / `nl` dictionaries.

### Changed

- `server.js` takes its client-IP helper from `src/server/rateLimit.js`.
- `graphql` `^16.14.2` added as a direct dependency.
- `npm run test:server` runs the server unit tests.
- Pins vue-ui 0.32.0 (MachineGrid skeletons and props, the search error state,
  the price-request honeypot).

## [1.22.1] - 2026-10-18

### Fixed

- **A semi-closed shop still showed prices and add-to-cart to an anonymous
  visitor outside the product page's own gate.** `App.vue` passed
  `portal-mode="open"` to `PropellerProvider`, so the PDP price, related
  products and category cards ignored `VITE_PORTAL_MODE` (PWP-1051). The
  provider now receives the configured mode.
- **The cluster page offered stock and add-to-cart to an anonymous visitor in a
  semi-closed shop.** It now shows the log-in button instead, as the product
  page does, on both the SSR and the CSR cluster view.
- The log-in button read "Log in to order" on a Dutch shop: the `AddToCart`
  dictionaries had no `loginToOrder` key (PWP-1051).

## [1.22.0] - 2026-10-14

### Fixed

- **A semi-closed shop still offered add-to-cart to an anonymous visitor.** The
  product page hid the price but kept the quantity field and the button, so a
  click put the product in the cart at a price the page refused to show
  (PWP-1051). The page now shows a log-in button, as the category cards already
  did. Reported against nuxt; this app had the same gap.
- **The login, register and forgot-password pages had no `h1`** — the only
  heading was the component's own `h2` (PWP-1054).
- **A product outside the visitor's assortment answered 200 and printed the
  resolver's message**, naming a product they may not see (PWP-1015).
- **The mobile menu button had no accessible name** (PWP-1056).
- The middle-name field is labelled "Middle name" in English (PWP-1053).

### Changed

- Pagination below a listing renders links rather than buttons, at all five
  call sites, so a page can be opened in a new tab and its URL copied
  (PWP-1060). The href preserves the current filters, price range,
  availability, offset and sort.
- vue-ui `^0.30.0` → `^0.31.0` (core-ui 0.13.0 transitively).

## [1.21.1] - 2026-10-13

### Fixed

- **A product page for a record outside the visitor's assortment answered
  HTTP 200 and printed the resolver's message.** The client fetch surfaced
  `e.message` directly, so the page rendered "GraphQL operation failed
  (product): Product with ID … not found" — naming a product the visitor is
  not allowed to see. A missing or out-of-assortment product now renders the
  translated not-found state, and only genuine failures show an error.
- **SSR rendered 200 for those URLs.** `prefetchProduct` seeded nothing and let
  the route fall through with a matched status, so a direct link returned 200
  with an empty page. It now sets a 404, as the CMS loader already did.
  `prefetchCluster` had the same gap.

## [1.21.0] - 2026-10-13

### Fixed

- **The checkout review showed the raw payment code instead of the method
  name.** `CartOverview` was never given `paymethodLabels`, so it had no
  dictionary to resolve the code against — step 3 looked correct only because
  `CartPaymethods` receives the labels separately.
- **Bank transfer showed a raw payment code.** The payment-name dictionary had
  no `bank_transfer` entry; added under every spelling the lower-cased code can
  arrive in.
- **The authorization-request detail now shows a breakdown that adds up**
  (via vue-ui 0.30.0) — subtotal, discount, transaction costs, shipping and the
  per-level VAT rows. Adds the `subtotal`, `discount`, `transactionCosts`,
  `shippingCosts` and `vat` label keys.
- **Cart quantity steppers no longer move the wrong way** (via vue-ui 0.30.0)
  for a quantity that is off the `min + n*step` grid.

### Changed

- vue-ui `^0.29.0` → `^0.30.0` (core-ui 0.12.0 transitively).

## [1.20.0] - 2026-10-06

### Fixed

- **The product page shows the quote label instead of an amount for
  price-on-request products.** `ProductPrice` has a `priceOnRequest` prop and
  the page already resolved the flag for the request button, but never passed
  it — so a quoted product rendered whatever sat in `price.gross`/`price.net`,
  almost always € 0,00, beside a working "Prijs aanvragen" button.
- **The cart line's delete button is named in the page language.** The button
  carries an `aria-label`, but `deleteLabel` was missing from both
  dictionaries, so assistive technology announced the English fallback on a
  Dutch shop.
- **Quick order names a price-on-request SKU in the page language.** The
  `priceOnRequest` notice had no key in either dictionary.
- **The checkout review maps `INVOICE_NET` to a readable name.** The payment
  dictionary covered the `on_account` spellings only, so other codes fell
  through to the raw enum.

### Changed

- **Pin `propeller-v2-vue-ui` 0.29.0.** The product heading now follows the
  page language instead of falling back to Dutch, `OrderItemCard`'s
  development warnings fire once per process rather than once per line, and
  `SearchBar` resolves its placeholder from `labels`.

## [1.19.0] - 2026-10-05

### Fixed

- **The product page prices for the selected company and respects the
  assortment.** The client-side `loadProduct()` sent no
  `priceCalculateProductInput`, no `userId` and no `companyId`, while the SSR
  fetch sent all three. The browser request therefore asked a
  differently-scoped question and won: a contact in two companies saw the
  server render the selected company's price and then be replaced by their
  default company's a moment later, and a product outside the company's
  orderlist rendered empty and then loaded in full with price and add to cart.
  The client fetch now mirrors the server's scoping, validating the selected
  company against the contact's own companies first — the selection lives in
  user-writable storage and the API rejects a company the contact is not a
  member of.
- **Switching company on the product page re-fetches it.** Prices and
  assortment are company-scoped but nothing watched the selection, so a switch
  left the previous company's product on screen.

### Changed

- **Pin `propeller-v2-vue-ui` 0.28.0** (core-ui 0.11.0). Client-side listings
  and `<ProductSlider>` stop ignoring the company's orderlist, cart quantity
  steppers keep the line on the order grid, and add to cart recovers when the
  remembered cart no longer exists.

## [1.18.0] - 2026-10-05

### Fixed

- **Anonymous visitors no longer send a stale `companyId`.** A
  `selected_company` left in localStorage by an earlier session was kept when
  the user was anonymous, and the backend rejects a company-scoped catalog
  read with no bearer token, so client-side catalog fetches failed. The
  selection is now kept only while a session exists and its profile is still
  loading, and it is cleared once auth settles on anonymous — the
  `userLoggedOut` event is missed on expiry, on logout in another tab and when
  cookies are cleared. The channel’s anonymous `userId` is still sent, so
  assortment rules are unchanged. (PWP-1001)

### Changed

- Pins vue-ui 0.27.0 (core-ui 0.10.0), which carries the image seam.

## [1.17.1] - 2026-09-24

### Fixed

- **The spare-parts list showed English stock, price and add-to-cart text in a
  translated shop.** The parts list inside `<MachineGrid>` is a `<ProductGrid>`,
  so it needs the same four dictionaries the category and cluster listings
  already pass — the machines page passed none of them, so the machine chrome
  translated while the cards kept saying "In stock", "incl. VAT" and "Add".
  Now wires `productCardLabels`, `addToCartLabels`, `stockLabels` and
  `priceLabels`. (PWP-995a)

### Changed

- `@propeller-commerce/propeller-v2-vue-ui` `^0.22.1` — a machine listed in another
  language now actually opens. The fallback added in the previous release could
  never run: the API reports a wrong-language slug as a partial response
  (`machine: null` plus an error) rather than as a thrown error, so the first
  candidate language was accepted as a hit and the rest were never tried.
  (PWP-993)

## [1.17.0] - 2026-09-24

Consumes vue-ui 0.22.0, and adds ESLint — this app had none.

### Added

- **ESLint.** `npm run lint` (and `lint:fix`). Flat config in
  `frontend/eslint.config.mjs`: `eslint-plugin-vue` + `@vue/eslint-config-typescript`,
  scoped to the rules that catch what the compiler cannot. `vue-tsc` never looks
  inside a template, so an undefined component, a missing `:key` or a mutated
  prop built green and failed at runtime.

  The first run reports a backlog rather than a regression: **0 errors, 339
  warnings** (223 `any`, 115 unused symbols). Warnings are deliberate — the
  backlog is real but it is not a reason to fail a build that was green
  yesterday. Two rules are off with the reason recorded in the config:
  stylistic template formatting (it would rewrite most templates and bury the
  real findings) and `vue/no-deprecated-filter`, which reads the `|` in a
  TypeScript union assertion as a Vue 2 filter pipe and so is false positives
  only.

- `Machines` dictionary keys `quantityInMachine`, `searchParts` and
  `machineNotFound` (en + nl).

### Fixed

- **"Qty in machine" and "Search parts…" showed in English on a Dutch shop.**
  The package read them from `toolbarLabels`, so they belonged to no dictionary
  anyone would think to translate. vue-ui 0.22.0 moves them to
  `machineCardLabels`, which this app already passes. (PWP-995a)
- **A machine listed in one language now opens.** `MachinesView` passes the new
  `machineLanguages`, built from the generated locale registry, so a slug
  authored only in NL resolves even though the tree language is EN. (PWP-993)
- **Prices follow the VAT setting again.** Carried in from vue-ui 0.22.0: an
  absent boolean prop read as `false` rather than "not given", so
  `<PropellerProvider includeTax>` was ignored and every price rendered excl.
  VAT. Also restores the machine grid's stock/price/add-to-cart defaults and
  orderlist scoping.

## [1.16.0] - 2026-09-23

Consumes SDK 0.17.0 and vue-ui 0.20.0 — spare-parts machines with no slug in
the tree language no longer disappear from the list, and the parts grid takes
label overrides.

### Fixed

- **Server-rendered listings returned nothing for ENUM-backed facets.**
  Attribute filters are typed and the backend silently matches NOTHING when the
  type is wrong — no error, just zero results. The URL carries filter names and
  values but no types, so the SSR path guessed `TEXT` for everything and any
  ENUM facet (season, colour, EU labels) server-rendered an empty grid on a
  refreshed, pasted or shared filtered URL. The client path never hit it: it
  resolves each type from the facet list it already holds. `retypeTextFilters`
  — which propeller-next has carried since the same bug was fixed there — is
  now ported into `lib/listingParams.ts` and wired into `fetchCategory` and
  `fetchSearch`: one corrected retry, and only when a type actually differed,
  so nothing extra is paid when the guess was right. (PWP-992)
- **A locale with no dictionary rendered blank strings instead of falling back
  to English.** The registry wrote `{}` placeholders for missing namespaces and
  at runtime those were used as-is, so a shop whose default locale ships no
  translations came up with empty labels everywhere — page shell and tenant
  data visible, everything label-driven invisible, no warning, all 200s. The
  registry now emits the canonical dictionary in place of `{}`, and
  `createFileProvider` falls back to `CANONICAL_LOCALE` for a locale absent
  from the registry entirely. (PWP-978)
- **`src/locales/en/` was required but could be pruned, producing an app that
  could not start.** `build-locales-registry.mjs` exited 1 when `en` was
  missing, while the CLI trims it whenever it is not in `--locales`. The
  canonical namespace set is now `en` when present, else whichever locale
  defines the most namespaces. (PWP-977)

### Changed

- `src/locales/_registry.ts` now also exports `CANONICAL_LOCALE`.

## [1.15.3] - 2026-09-23

### Changed

- Consumes `propeller-v2-vue-ui` `^0.19.0`, which prices favorite lists and
  cross-upsells for the company chosen in the switcher rather than the
  contact's default, and re-fetches both when that company changes — a
  multi-company contact was shown one company's prices while the cart charged
  another's. `CartItem` now passes `companyId` into `useCart`, which had also
  left the PAC authorization-limit check skipped.

### Fixed

- The closed cart drawer widened the document by its own content width, giving
  signed-in users a stray horizontal scrollbar. (PWP-1002)
- Product and category descriptions rendered bullet lists as bare lines: the
  package emitted Tailwind Typography `prose` classes but the plugin is
  installed neither there nor here, so they compiled to nothing while the
  package's own Preflight stripped the markers. (PWP-1000)
- Stock counts rendered as `(120pcs)` with no separator. (PWP-1005a)
- Order-list filter labels were title-cased by Tailwind's `capitalize`, which
  mangled translations ("Terme De Recherche"). (PWP-1005b)
- The account menu hardcoded a dark-header scheme that rendered white-on-light,
  and highlighted the active sidebar link with the wrong colour ramp.
  (PWP-1005c)

## [1.15.2] - 2026-08-27

### Fixed

- Consumes `propeller-v2-vue-ui` `^0.18.2`, which resolves the money locale and
  currency from `<PropellerProvider>` on the price, order-total and checkout
  surfaces that previously read them straight off their props — and so
  formatted at the Dutch default unless the host threaded the prop.

## [1.15.1] - 2026-08-26

### Changed

- Consumes `propeller-v2-vue-ui` `^0.18.1`, which fixes order and quote lines whose
  product is gone from the catalog. A hidden, withdrawn or deleted product
  still appears on every order and quote it was sold on, but the API returns
  no product record for it; the line's total had been dropping out of the row.

## [1.15.0] - 2026-08-26

### Changed

- Consumes `propeller-v2-vue-ui` `^0.18.0`, which carries the Vue half of the
  storefront-integration batch: prices formatted in the storefront's language
  rather than always Dutch, a currency that reaches the price-range inputs and
  the active filter chip, the volume-pricing heading honouring an explicit blank,
  the mini-cart qualifying its excl-VAT total, `CartSummary`'s card treatment,
  a `SearchBar` input that survives a light header, order-item links that keep
  the locale prefix, skeleton rows while the order list reloads, `addItems()`,
  and bonus items shown in the add-to-cart modal.

## [1.14.0] - 2026-08-26

### Fixed

- **`/en` rendered the shell around an empty `<main>`.** The localized-home
  record was registered twice with the same name, and `createRouter` adds routes
  one at a time: adding a named route removes the earlier record carrying that
  name, which took the FIRST record's `home-localized` child away and left its
  parent behind with no children. `/en` then matched that childless parent, so
  the header and footer rendered around an empty `<router-view>` while `/` and
  every deeper route (`/en/cart`) were fine. Registered once now.
- **`SUPPORTED_LANGUAGES` was hardcoded `['NL','EN']`,** so a shop scaffolded
  with other locales still prefixed exactly those two — a locale it shipped got
  no prefix, and one it didn't got one. Derived from `VITE_LOCALES`, which the
  scaffolder writes from `--locales`.

## [1.13.0] - 2026-08-21

### Added

- **The last five reachable taxonomy events are wired — 46 of 47.**
  Needs `propeller-v2-vue-ui` 0.17.0, whose after-hooks now report what
  changed. `propeller.favorite_added` had never been emitted by any of the
  three storefronts: the toggle callback fired identically for an add and a
  removal, so GA4 `add_to_wishlist` and the dashboard's favourites panel read
  zero while counting only the removals the list-detail view emits.
  `propeller.favorite_list_created` / `_updated` / `_deleted` and
  `propeller.quick_order_template_downloaded` were unwired for the same
  reason. Only `propeller.quote_rejected` is left, and no reject UI exists to
  hook.

### Fixed

- **The set-default address event was thrown away.**
  `AddressesView.handleSetDefault` emitted `propeller.address_default_changed`,
  a name the taxonomy does not contain, and the ingest discards unrecognised
  names without an error — so the metric read zero since tracking shipped. The
  correct name is `propeller.address_set_default`, which propeller-next emits.
- **Unknown event names now fail to compile.** `src/lib/tracking/bus.ts` took
  `name: string`, which erased the taxonomy check for every call site behind
  the facade — that is why the typo above survived review and `vue-tsc`. It
  takes `EventName` now. The shared `tracker.ts` core keeps `string`: it is
  byte-identical across the three storefronts, so the facade is the right seam.

## [1.12.0] - 2026-08-21

### Added

- **Behaviour tracking, GA4/GTM and a `/tracker` dashboard.** The
  storefront emits its own event vocabulary on a subscribe-based bus
  (`src/lib/tracking/`); two subscribers read that one stream — a batching POST
  to `/api/track` that writes MySQL, and a GA4 mapper. A tenant who wants Segment
  or Snowplow instead writes a third mapper and nothing else changes. This ports
  propeller-next 1.14.0 event-for-event, so reports are comparable across all
  three storefronts: 41 of the 47 taxonomy names are wired, covering identity,
  auth, navigation, catalog, cart, checkout, purchase, the B2B surfaces and the
  account long tail.

  The core (`types`, `taxonomy`, `tracker`, `batch`, `items`) is framework-free
  and copied verbatim from propeller-next so future syncs stay a plain diff;
  `bus.ts` is the only file that knows about the framework, and it is where the
  SSR guard lives — `tracker.ts` buffers events until a context lands, which on
  the server would be an array that is never drained.

- **`npm run tracking:init` — the analytics schema installer.** Nothing is
  created automatically, not at install and not at first boot: DDL at boot races
  across instances and needs privileges the app account usually does not have.
  One command detects the engine and emits matching DDL for **MariaDB 10+,
  MySQL 5.6+, MySQL 8 and Cloud SQL**; `--dry-run` reports without writing and
  `--print-sql` emits the whole schema for a DBA to run by hand. Because MySQL
  DDL cannot roll back it is resumable rather than transactional: every statement
  is `IF NOT EXISTS` and each completed migration is recorded in a
  `schema_migrations` ledger, so a hand-run script is *adopted* by a later
  `tracking:init` rather than repeated.

- **`/tracker` — nine dashboard sections** over a 13-metric API, with no charting
  dependency: only the trend line is a real chart and it is a hand-rolled
  `<polyline>`, because Recharts has no Vue port and any alternative would land
  in two repos permanently. `/api/tracker` classifies driver errors into
  `not_configured` / `unreachable` / `schema_missing` / `access_denied` / `tls`
  and answers **503 with the fix attached**, so an unconfigured shop says which
  of the three setup problems it is instead of showing nine empty panels.

  **It is ungated by request — gate it before deploying anywhere shared.** It
  exposes every account's behaviour and revenue to anyone with the URL.

### Fixed

- **Header logins emitted no `login` event.** `<LoginForm>` authenticates itself
  and hands the user back through an `afterLogin` callback, so every surface that
  renders one runs its own post-login sequence, and `AppHeader.handleAfterLogin`
  is a full duplicate of `useAfterLogin` that never calls it. Attaching the event
  to the composable covered `/login` and `/magic-login` and silently missed the
  header — the most common way to sign in. There is now one `trackLogin()` in
  `src/lib/tracking/bootstrap.ts` that every sink calls.

- **`setSelectedCompany` reported a company switch on every B2B login** and
  stamped the *previous* company on everything that followed it: it republished
  the tracking context before assigning the new company, and its guard was
  missing the `previousId != null` half. Both now match propeller-next.

- **`src/router/index.ts` referenced an undeclared `targetLang`** in the auth
  guard — a latent `ReferenceError` on the first guarded route.

## [1.11.12] - 2026-08-20

### Added

- **The channel's anonymous user is handed to the client.**
  `resolveAnonymousUserId()` resolves it server-side, `entry-server.ts` seeds it
  alongside the catalog root, and `app.ts` exposes it on the package
  `configuration`. Anonymous SSR and the client refetch now scope catalog
  queries identically; previously the client asked an unscoped question and
  quietly replaced a correctly-scoped product list with a different one.

### Fixed

- **A bad endpoint or api key was reported as a channel-config problem, and
  memoised.** `getChannelDefaults` swallowed every failure into
  `{}`, so a DNS failure, a 401 and "this channel has no catalogRootId" were
  indistinguishable downstream — and the empty result was cached for the full
  TTL. It now throws with context, and the memo is never written on the failure
  path, so the next render retries.
- **`npm run clean` was Windows-only** — now a small Node script, so it works
  on macOS and Linux.

## [1.11.11] - 2026-08-12

### Fixed

- **Product, cluster and autosuggest links used default-language slugs
.** vue-ui 0.15.0 resolves the slugs behind `OrderItemCard`'s item
  link and `SearchBar`'s result links by the active language. Names were
  already correct; the slugs were not, so every non-default locale emitted
  wrong-language URLs.
- **"Request authorization" in the cart sidebar did nothing.** `useCart` unwrapped the caller's cart id once at setup, so the
  header sidebar — created before the cart resolves — held an empty id for the
  life of the page and the request never left the browser.

### Changed

- The favorites list's add-product button now reads "Add product to favorite
  list" / "Voeg product toe aan favorietenlijst".

## [1.11.10] - 2026-08-11

### Fixed

- **Checkout step 3 opened with nothing selected on a fresh cart.**
  The payment-method and carrier grids only restored a value the cart already
  stored, so a first-time cart rendered both blank and Continue rejected the
  step until the user clicked. vue-ui 0.14.10 preselects the stored option when
  there is one and otherwise the first one offered. It also fixes "on account"
  never being hidden from guests, which would have won that preselection.

## [1.11.9] - 2026-08-11

### Fixed

- **"Bonus items" stayed English in the cart sidebar.** The heading read
  "Bonus items" on a Dutch page while the same block on the cart and checkout
  pages read "Bonusartikelen". `CartIconAndSidebar` renders `CartBonusItems`
  itself and passed it no `labels`, so it always fell back to the English
  defaults — the `CartBonusItems` translations existed and were simply
  unreachable from the host. Fixed in vue-ui 0.14.9, which adds a
  `cartBonusItemsLabels` prop; `AppHeader` now passes the same map the cart page
  already used.

### Changed

- `@propeller-commerce/propeller-v2-vue-ui` → `^0.14.9`.

## [1.11.8] - 2026-08-11

### Fixed

- **The search dropdown and the quick-order typeahead found nothing on a
  channel-driven shop.** The plugin handed `lib/config` to the package as
  `configuration`, and `configuration.baseCategoryId` is the env override —
  `undefined` whenever `VITE_BASE_CATEGORY_ID` is unset and the channel decides
  the catalog root, which is the intended default. Package
  consumers that read it (`useProductSearch` for the autosuggest and the
  term-search grid, `useQuickOrder` for the typeahead and XLSX upload, and
  `Breadcrumbs`) each degrade to category `0` and return an empty result set
  with no error and no spinner. The server already resolves the real root into
  `useMenuStore().baseCategoryId`; the plugin's `configuration` now exposes
  `baseCategoryId` as a getter reading that store, so the client half matches
  the server half. `QuickOrderView` passes the same value explicitly; that is
  now redundant but harmless. Mirrors the propeller-next 1.11.14 fix.

  Not reproducible on this tenant, which sets `VITE_BASE_CATEGORY_ID=17`.
  Verified by rebuilding without the override: the SSR response seeds
  `baseCategoryId: 17` from the channel, and the getter resolves to it where
  the previous build resolved to `0`.

## [1.11.7] - 2026-08-11

### Fixed

- **Quick order could add products from outside the shop's catalogue.** Both the
  row typeahead and the XLSX upload resolved codes through the flat `products`
  resolver, which ignores catalog and orderlist scoping server-side — so quick
  order surfaced products the category grid and the search preview correctly
  hid. Fixed in vue-ui 0.14.8, which routes the search through
  `category.getCategory` over a base category with `userId` / `companyId` /
  `applyOrderlists`, the same path `ProductGrid` and `SearchBar` use.
  `QuickOrderView` now passes `baseCategoryId`, preferring the menu store's
  value over the env override so it is right on a channel-driven shop. Codes
  outside the catalogue are reported as missing instead of being added.

### Changed

- `@propeller-commerce/propeller-v2-vue-ui` → `^0.14.8`.

## [1.11.6] - 2026-08-11

### Fixed

- **A free bonus item showed its list price on the order confirmation.** It
  read € 0,00 in the cart and at checkout, then reappeared at its list price on
  the confirmation page and in order details. The API models a bonus as two
  order lines — the product line at its list price, plus a sibling `incentive`
  line carrying the negative delta and pointing back via `parentOrderItemId` —
  and `OrderBonusItems` rendered only the product line. Fixed in vue-ui 0.14.7
  (via `getNettedBonusItems()` in core-ui 0.6.2), which nets each bonus against
  its incentive siblings; partial discounts keep their remainder. Order totals
  were already correct — this was display-only. Consumed here by pinning
  vue-ui `^0.14.7`.

## [1.11.5] - 2026-08-10

### Fixed

- **The last package strings that stayed English on a Dutch page.** vue-ui
  0.14.6 makes them overridable; this supplies the keys so they follow the
  language switcher.

  - `CategoryDescription` — the Read more / Read less toggle, in a new
    namespace.
  - `ProductTabs` — the same two keys, which the package forwards to
    `ProductDescription`.
  - `Machines` — the loading and empty states.
  - `RegisterForm` — the account-type validation message.
  - `AccountIconAndMenu` — the greeting, via a `{name}` placeholder so the
    translation controls word order.
  - Both authorization components — the modal close button's accessible name.

### Changed

- `@propeller-commerce/propeller-v2-vue-ui` → `^0.14.6`.
- The two dashboard card titles are capitalised.

### Known issues

- `CategoryDescription` does not truncate during SSR — `data-truncatable`
  renders `false` even for a description well over the 200-character limit, so
  the Read more toggle only appears after hydration. Pre-existing (reproduced
  on 1.11.4 without these changes) and not caused by the label wiring; the
  React boilerplates truncate correctly server-side.

## [1.11.4] - 2026-08-10

### Fixed

- **The language choice did not survive navigation.** Selecting EN re-rendered
  the current page, but any navigation reverted to Dutch. The preference lived
  in localStorage only, which the SSR render cannot read, and the router guard
  reset the store to the default on every unprefixed path. The choice is now
  mirrored into a `preferred_language` cookie, seeded server-side alongside the
  price store, and the guard syncs only from a prefixed URL — an unprefixed
  path is that request's default, not a preference.

- `routeLanguage()` in `ssrPrefetch` is the single resolver for an SSR fetch's
  language — URL prefix, else the cookie, else the default — so no call site
  restates the precedence. The menu prefetch reads the store rather than
  re-deriving from the URL.

- **Auth-flow strings stayed English on a Dutch page.** The login failure
  message needed the `invalidCredentials` label the app never supplied. The
  submit buttons on login, register and forgot-password, plus that page's
  title and success message, are package *props* rather than label keys, so
  passing `labels` alone left them English. Adds the `accountMenuTitle` key
  the package reads.

- The PunchOut cart notice and transfer button were hardcoded English; the
  machines page title and card CTA had no labels (new `Machines` namespace).

## [1.11.3] - 2026-08-10

### Fixed

- **Switching to a language with partial translations emptied the category
  menu**. `fetchMenu` filtered the localized fields server-side, so a
  category with no entry for that language came back with empty `names` /
  `slugs` and the mapper's fallback had nothing to fall back to — the row
  rendered with a blank label and an empty slug. Both fields are now fetched
  unfiltered and the mapper falls back to whichever translation exists.
- **The catalog root is now channel-driven on the client too**.
  `config.baseCategoryId` defaulted to a hardcoded `17` — correct on one tenant,
  wrong on every other. It is now the env override only (`undefined` when
  unset), `resolveBaseCategoryId()` throws rather than guessing when neither the
  env nor the channel yields a root, and `entry-server.ts` seeds the resolved id
  into `useMenuStore` so the refetch that follows a language switch uses the
  same root the server did.
- **Filter headings and the category menu stayed Dutch after switching to
  EN**, while the heading, description and product grid translated correctly.
  Three causes: the four listing views passed `labels` to `GridFilters` but
  not `language`, so it fell back to `descriptions[0]` (whichever language the
  API returned first); the SSR menu prefetch called `getAnonymousInfra()` with
  no argument, so the tree was always fetched in the default language; and the
  switcher navigates client-side, so the SSR-seeded tree survived it and
  `<Menu>` kept rendering the old language. The prefetch now takes the
  language off the request URL, and the switcher clears the tree so `<Menu>`
  falls back to its own language-aware fetch.

- `getCategoryUrl` compared slug languages with `===`, so a lowercase code
  silently fell through to the first slug. Now case-insensitive.

### Known issues

- After a language switch the URL keeps the previous language's slug (e.g.
  `/en/category/1845/vrachtwagenbanden`). The localized slug only arrives with
  the re-fetch that follows the switch. Cosmetic — the category id resolves the
  route and the page renders in the right language.

### Changed

- `@propeller-commerce/propeller-v2-vue-ui` -> `^0.14.5`.


## [1.11.2] - 2026-08-10

### Fixed

- **Cart and checkout showed the same lines on different tax bases.** With the
  header toggle on "Incl. BTW", the cart printed a line incl. VAT that checkout
  printed excl. VAT, neither labelled. `ItemsOverview` ignored
  `includeTax` while `CartItem` on the cart page followed it. Fixed in
  `propeller-v2-vue-ui` 0.14.4; both components now read the same
  `totalSum` / `totalSumNet` fields. No host change needed — `App.vue` already
  binds `:include-tax` on the provider.

### Changed

- `@propeller-commerce/propeller-v2-vue-ui` → `^0.14.4`.

## [1.11.1] - 2026-08-10

### Fixed

- **The order summary's total did not match its own lines, and ignored the
  payment method.** Two defects, both visible on the cart page and in the
  checkout sidebar:
  - The payment method's transaction costs are part of `total.totalGross` but
    had no line of their own, so a €7.25 order with €49.00 shipping printed a
    "Total excl. VAT" of €56.60. Fixed in `propeller-v2-vue-ui` 0.14.3, which
    renders a **Transaction costs** row; `src/locales/{en,nl}/CartSummary.json`
    gain the matching `transactionCosts` label.
  - Selecting a payment method at step 3 only set a local ref, so the totals
    kept showing the *previously stored* method's costs and then jumped when
    step 4 loaded. `CheckoutView.vue` now persists the method on select
    (skipping the no-op when the cart already carries it).

### Changed

- `@propeller-commerce/propeller-v2-vue-ui` → `^0.14.3`.

## [1.11.0] - 2026-08-07

### Fixed

- **The language switcher works.** Picking EN from the header changed only the
  button label: the URL it pushed, `/en`, did not match the home route. The
  route group is `/:lang(en)?` and vue-router ranks its empty home child BELOW
  the `:slug+` CMS catch-all, so `/en` resolved to cms-page with `slug=['en']`
  and no `lang` param — the navigation guard then reset the language to the
  default, the page 404'd, and content stayed Dutch. Every deeper path
  (`/en/cart`, `/en/product/...`) was always fine; only the bare prefix lost.
  The localized home now has its own route record with a required `:lang`
  param, which outranks the catch-all and preserves the param the guard reads.
  This also fixes the dropdown reporting EN as `aria-selected` while the button
  and content said NL — both derive from the route, which was the thing lying.


- **`/api/graphql` and `/api/order-editor` are rate limited.** Both proxies
  inject an API key server-side and accepted unlimited unauthenticated
  requests — 1200 in 9.4s, all 200, no `Retry-After`, making the site an open
  relay to the upstream API. Both now enforce a per-IP rolling window
  (150/min anonymous, 300/min authenticated) and answer 429 with `Retry-After`.
  The authenticated tier is gated on a structurally valid, non-expired JWT, not
  raw cookie presence, so `access_token=x` cannot buy the higher ceiling — the
  refinement requested on the Next side, applied here from the start.
  The GraphQL handler also caps request bodies at 100 KB (it buffers them in
  memory to build the cache key). Query-depth limiting is NOT ported; add it if
  the upstream starts seeing pathological nesting.

- **Every page served the same `<title>`.** `index.html` carried a static
  `<title>propeller-vue</title>` ahead of the SSR head slot, and HTML uses the
  first title in a document — so unhead's real title was rendered but ignored,
  and crawlers saw one identical title for the whole catalog. The placeholder
  is gone and the default now comes from `useHead()` in `App.vue`, with a
  `%s | <site>` template. Home, terms, blog index, blog post and CMS pages set
  their own title and description; they previously set none. Configurable via
  `VITE_SITE_NAME` / `VITE_SITE_DESCRIPTION`. robots.txt and sitemap.xml remain
  unimplemented and out of scope.

- **Checkout country and terms copy are localized.** The review step passed no
  `countries` list to `<CartOverview>`, so it fell back to the package's
  English names — one order showed "Netherlands" on review and "Nederland" on
  the thank-you page. `/terms-conditions` rendered a hardcoded English body
  under a translated heading; the copy moved into the `StaticPages` namespace
  in both locales.

### Changed

- `@propeller-commerce/propeller-v2-vue-ui` **0.13.0 → 0.14.0** — keyboard and
  screen-reader operable checkout selectors and language-aware
  product names, which is what put German names on a Dutch checkout review and
  thank-you page. Carries core-ui 0.6.1.

- New localized keys: `carriersLabel`, `methodsLabel`, `deliveryDateLabel`
  (accessible names for the three checkout radio groups) and the terms body
  copy, in both `en` and `nl`.


## [1.10.0] - 2026-08-04

### Added
- Anonymous user id is now derived from the channel at runtime instead of a
  hardcoded config value. `src/lib/server.ts` reads `channel(channelId)` once
  (cached) and uses its `anonymousUserId` for anonymous catalog/search price
  queries — so guest pricing follows the channel's configured account rather
  than the backend apikey default — and its `catalogRootId` as the base-category
  fallback when `VITE_BASE_CATEGORY_ID` is unset. `VITE_ANONYMOUS_USER_ID` is no
  longer read.

### Fixed
- Cluster configurator now renders options for ENUM-spanned clusters (an empty
  option list previously blocked variant selection). Arrives via the
  `propeller-v2-vue-ui` / `propeller-v2-core-ui` update.

## [1.9.0] - 2026-07-30

### Added
- OCI + cXML PunchOut (B2B e-procurement), built on magic-token login and the
  `@propeller-commerce/propeller-v2-punchout` package. Express `/api/punchout/*`
  routes handle the cXML `PunchOutSetupRequest`, the OCI/cXML session entry, and
  the cart transfer back to the ERP. Field mappings are config-driven; the cXML
  shared secret is validated against the buyer contact's `CXML_SHARED_SECRET`
  track attribute.

## [1.8.0] - 2026-07-29

### Added
- Magic-token (passwordless) login: `/magic-login?mtoken=` exchanges a
  backend/ERP-issued token for a session. Bumps `propeller-v2-vue-ui` to 0.8.0.

## [1.7.0] - 2026-07-29

### Changed
- Aligned with propeller-sdk-v2 0.14.0 (deprecated-surface removal). Bumps
  `propeller-v2-vue-ui` to 0.7.0.

## [1.6.0] - 2026-07-29

### Added
- Quick-order page + header nav entry.
- Blank optional address fields; semi-closed portal gating (prices hidden until
  login). Bumps `propeller-v2-vue-ui` to 0.6.1.

## [1.5.0] - 2026-07-24

### Added
- CMS integration (Strapi / Prepr) with a Prepr runtime provider, mirroring the
  Next boilerplate's provider model.

## [1.4.0] - 2026-07-23

### Added
- Spare-parts machines section: a contact-only browser over the company's
  installed machines. Bumps `propeller-v2-vue-ui` to 0.4.0.

## [1.3.0] - 2026-07-20

### Added
- i18n coverage across account, checkout, layout, blog and static pages; enum
  labels, pluralisation and placeholder translations (Dutch).

### Fixed
- CMS catch-all returns a branded 404 for unmatched paths.
- Listing pages ignore tracking / unknown query params.

## [1.2.0] - 2026-07-08

### Changed
- Bumped propeller-sdk-v2 to 0.12.0 and `propeller-v2-vue-ui` / mollie to match.

## [1.1.0] - 2026-06-30

### Added
- Mollie PSP payments (`@propeller-commerce/propeller-v2-mollie`): hosted
  payment page, webhook + return handling, order status resolved from the
  authoritative backend order.

### Fixed
- Gate Mollie on the cart's persisted payment method (not the local ref).

## [1.0.0] - 2026-06-10

First public release of the Vue 3 + Vite boilerplate.

### Added
- Vue 3 + Vite shop (app code in `frontend/`).
- Consumes the published Propeller Vue UI package and SDK.
- Public GitHub mirror with CI-driven releases.
