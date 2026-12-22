# Vue 3 + TypeScript + Vite

This template should help get you started developing with Vue 3 and TypeScript in Vite. The template uses Vue 3 `<script setup>` SFCs, check out the [script setup docs](https://v3.vuejs.org/api/sfc-script-setup.html#sfc-script-setup) to learn more.

Learn more about the recommended Project Setup and IDE Support in the [Vue Docs TypeScript Guide](https://vuejs.org/guide/typescript/overview.html#project-setup).

## API keys and roles

`server.js` holds both Propeller API keys; neither ever reaches the browser
(never give them a `VITE_` prefix: Vite bundles `VITE_*` values into the client).

- **`SSR_API_KEY`, the storefront key: storefront role only.** The
  `/api/graphql` proxy forwards browser requests with it, so anything this key
  may do, any visitor can do. Never give it more than the storefront role.
- **`SSR_ORDER_EDITOR_API_KEY`, the order-editor key: role `user:owner`,
  server-only.** The proxy uses it only for what it has authorized itself:
  - the checkout steps (`orderSetStatus`, `triggerQuoteSendRequest`,
    `triggerOrderSendConfirm`) on the order this browser just placed (signed
    last-order cookie), once each, and a shopper accepting their own quotation;
  - a manager adding a contact (`contactRegister`);
  - order reads (`order`, `orders`, `orderGetPDF`, `quoteGetPDF`) for the order's
    verified owner or the browser that just placed it. **The account order,
    quote and thank-you pages need this key**: without it every order read is
    refused;
  - order attachment downloads (`GET /api/orders/:orderId/attachments/:attachmentId`):
    the order's attachment list, for the verified owner's own non-draft order.
    The file is fetched only from https URLs under `ORDER_ATTACHMENT_HOSTS`
    (comma-separated `host[/path-prefix]`; default Propeller's attachment buckets
    `firebasestorage.googleapis.com/v0/b/attachments.helice.cloud/` and
    `…/staging.attachments.helice.cloud/`) with the caller's own session token
    (Firebase Storage only) and streamed, at most 25 MB.

  The PSP routes and webhooks (Mollie, MultiSafepay) and PunchOut use it
  server-side as well, and so does `/api/account/contact-login` (a manager
  creating or removing a contact's login: the contact read, `contactCreateAccount`,
  `contactDeleteAccount`). That route first checks, with an uncached viewer
  lookup, that the caller manages the company and every other company the
  contact is in, and that the contact isn't the caller.

  Self-registration runs in `/api/register` (`src/server/register.js`): the form
  posts once, and the server creates the company, its contact and addresses from
  allowlisted fields, rate-limited per IP and in total (`REGISTRATION_LIMIT_PER_IP`,
  `REGISTRATION_LIMIT_TOTAL`). It signs the new account in and sets the session
  cookies itself, so no token reaches the browser, and a failed step deletes what
  the earlier ones created (logins included, so the email is free again). A
  customer registers on the storefront key: without the order-editor key only
  company accounts are refused. The proxy refuses `companyCreate` and
  `customerRegister` from anyone, and `contactRegister`, `companyAddressCreate`
  and `customerAddressCreate` from guests.

Every request the proxy elevates must be the SDK's own document, pinned by the
sha256 of its printed text (`SDK_DOCUMENT_HASHES` in
`src/server/orderEditorRouting.js`), so a caller can't choose what the
order-editor key selects. **An SDK upgrade that changes one of those documents
needs the hash list updated**: `npm run test:server` fails until they match, and
until then the affected pages are refused.

Two more server settings that protect the proxy:

- `COOKIE_SIGNING_SECRET`: HMAC secret for the signed cookies (last order,
  punchout, Prepr preview). Empty: derived from the order-editor
  key, with a warning. Set it in production.
- `TRUSTED_PROXY_HOPS`: reverse proxies that append to `X-Forwarded-For`
  (default 1 = nginx; 2 with a CDN or load balancer in front). Rate limits and
  reCAPTCHA key on that hop, so only the reverse proxy may reach the app port.

## Translations

UI strings emitted by `propeller-v2-vue-ui` components are resolved through `src/lib/i18n/`. The default provider reads from `src/locales/<lang>/<Component>.json` (one JSON file per component namespace).

### Editing translations

Edit `src/locales/<lang>/<Component>.json`. Vite HMR picks up changes during `npm run dev`.

### Adding a new language

1. Create `src/locales/<new-lang>/` (lowercase ISO 639-1 code).
2. Copy `src/locales/en/*.json` into it and translate.
3. Run `npm run locales:build` to regenerate `src/locales/_registry.ts`.

### Swapping the provider

Implement the `TranslationProvider` interface (re-exported from `propeller-v2-vue-ui` — defined in `propeller-v2-core-ui`), add a case to `src/lib/i18n/index.ts`. Activate via `VITE_TRANSLATIONS_PROVIDER=<name>` in `.env`.

A provider's `getNamespace(locale, namespace)` returns `Record<string, string>` synchronously. Async sources (CMS) cache internally and expose sync once warm.

### Reading translations at call sites

```ts
import { useTranslations } from '@/lib/i18n/composable';
const labels = useTranslations('OrderList'); // ComputedRef<Record<string, string>>
```

Then in template: `<OrderList :labels="labels" ... />`. Vue auto-unwraps the `ComputedRef` at the binding. Language switches trigger automatic re-evaluation via the Pinia language store.

For SSR: `useTranslations()` works in `entry-server.ts` because the router `beforeEach` guard sets the language before any view renders.

### Reviewing seeded NL translations

`src/locales/nl/_review.md` lists slugs translated best-effort during the initial seed.

### Package version requirements

- `propeller-v2-vue-ui@0.3.3+` — adds `labels?` to several components (`UserDetails`, `OrderItemCard`, `ProductGallery`, `GridFilters`, `ProductGrid`, `GridToolbar`, `PriceToggle`), plus forwarding props on `ProductGrid` / `ProductSlider` (`productCardLabels?`, `clusterCardLabels?`, `stockLabels?`, `addToCartLabels?`, `priceLabels?`) and `loginFormLabels?` on `AccountIconAndMenu`.
- `propeller-v2-core-ui@0.2.2+` — owns the `TranslationProvider` interface (transitive via the UI package).
- `propeller-v2-vue-ui@0.17.0+` — `onFavoriteChanged` / `onListChanged` report
  WHAT changed rather than merely that something did. Without it the favourite
  events cannot be emitted correctly: an add and a removal are indistinguishable,
  and guessing the direction is worse than not reporting at all.

<!-- chore: trigger a fresh CI build so the Mollie VITE_* build-time vars are baked into the bundle -->

## Behaviour tracking (`/tracker`) and GA4

The storefront emits its own event vocabulary on a tracking bus
(`src/lib/tracking/`). Two subscribers read that one stream: a batching
POST to `/api/track` (which writes MySQL) and a GA4 mapper. A tenant who wants
Segment or Snowplow instead writes a third mapper against the same events —
nothing else changes.

Mirrors propeller-next's implementation event-for-event, so reports are
comparable across all three storefronts.

| Piece | Where |
|---|---|
| Framework-free core (taxonomy, queue, GA4 item mapping) | `src/lib/tracking/{types,taxonomy,tracker,batch,items}.ts` |
| Browser facade + bootstrap | `src/lib/tracking/{bus,bootstrap,pageType}.ts` |
| Typed emit helpers | `src/lib/tracking/events.ts` |
| Ingest, metric queries, DDL | `src/server/tracking*.js` |
| Schema installer | `scripts/tracking-init.mjs` |
| Dashboard | `src/views/TrackerView.vue`, `src/components/tracker/` |

### The analytics database

**Optional.** With nothing configured the shop runs normally, `/api/track`
answers 202 and `/tracker` says which of the three setup problems it is instead
of showing empty charts.

Nothing is created automatically — not at install, not at first boot: DDL at boot
races across instances and needs production privileges the app account usually
does not have. Point the `TRACKING_DB_*` variables in `.env` at a database (see
`.env.example` for the URL / socket / TLS forms), then:

```bash
npm run tracking:init              # create the schema
npm run tracking:init -- --dry-run # report what it would do, change nothing
```

Safe to run repeatedly, so it belongs in a deploy pipeline. It detects the engine
and generates matching DDL — **MariaDB 10+, MySQL 5.6+, MySQL 8 and Cloud SQL**
all work from the one command. Where there is no native JSON type `props` becomes
`LONGTEXT`; where partitioning is disabled the table is created unpartitioned,
which costs only the `DROP PARTITION` retention shortcut.

MySQL DDL does not roll back, so the installer is **resumable** rather than
transactional: every statement is `IF NOT EXISTS` and each completed migration is
recorded in a `schema_migrations` ledger. Fix the problem, run it again, and it
continues from where it stopped. If it cannot finish — most often because the
account may not create databases, which is normal on Cloud SQL — it writes
`tracking-schema.sql` and prints the grants the account actually holds. You can
ask for that file up front from a machine with no route to the database at all:

```bash
npm run tracking:init -- --print-sql
mysql -h <host> -u <user> -p < tracking-schema.sql
```

It writes the same ledger rows the installer would, so a later `tracking:init`
**adopts** the result rather than repeating it.

### Two things worth knowing before reading a report

- **`value` is EX-VAT, with `tax` reported separately.** This SDK inverts the
  usual naming — `gross` excludes VAT and `net` includes it — so the ex-VAT
  figure is `total.gross` / `totalGross`. Matches the WordPress plugin.
- **Cart quantity edits report the delta**, not the resulting line quantity:
  raising a line 2 → 5 is `add_to_cart` with quantity 3.

### GA4 / Google Tag Manager

Off by default. With `VITE_USE_GA4=false` no script loads and no `dataLayer` is
created — and because the flag is resolved at build time, a GA4-off build
dead-code-eliminates the subscriber rather than shipping it dormant.

```ini
VITE_USE_GA4=false   # master switch
VITE_GA4_KEY=        # G-XXXXXXXXXX — required when VITE_USE_GA4=true
VITE_GTM_KEY=        # GTM-XXXXXXX — optional, and it CHANGES THE TRANSPORT
```

**The two transports are not interchangeable.** With `VITE_GTM_KEY` set we push
`{event, ecommerce}` objects, which is what a container understands; without one
we call `gtag('event', …)`, which is the only thing gtag.js understands. Sending
the wrong one fails silently.

**With a container, events only reach GA4 once a tag exists for them in GTM.**
The property will otherwise show just Google's own automatic events while the
storefront is pushing correctly. Build tags for the names in
`src/lib/tracking/taxonomy.ts` — the GA4 names are those, with `propeller.`
rewritten to `propeller_` (a dot is illegal in a GA4 event name).

Verify with `npm run test:tracking`.

### Access to `/tracker`

The dashboard and every `/api/tracker*` route sit behind HTTP Basic auth, set in
`server.js` before the SSR catch-all. Set `TRACKER_ACCESS_SECRET` in the server
environment: the browser prompts for credentials, any username works, and the
password is the secret. Without the variable both answer 404, so a deploy that
never configured it exposes nothing. It is not behind the router's
`requiresAuth` — that would let any logged-in *customer* read it.

A cron or script calling a tracker endpoint sends the same Basic credentials,
e.g. `curl -u tracker:"$TRACKER_ACCESS_SECRET" 'https://shop.example.com/api/tracker?metric=health'`.

### Changing the schema

`src/server/trackingSchema.js` is the single source of truth. Migrations are
append-only: an id that has shipped is frozen, because installs in the field have
recorded it. Change an existing table with a new entry, never by editing an old
one — the ledger stores a checksum per migration and warns when one was applied
from different SQL than is now shipped.

The server half is plain `.js` on purpose: `server.js` imports it statically and
those imports bypass Vite entirely, so TypeScript, `import.meta.env` and `@/`
aliases are all unavailable there. That is also why `src/server/trackingTaxonomy.js`
duplicates the event allowlist — and why `taxonomy.test.ts` asserts the two copies
are identical. Drift is silent in the worst direction: the ingest drops names it
does not recognise, so an event added to one list and not the other simply never
arrives.

## CMS contact form

The CMS `ContactForm` block posts to `POST /api/contact` in `server.js`, which
mails the message through the same mail layer as price requests (`MAIL_PROVIDER`,
`SMTP_*`). The recipient is `CONTACT_TO_EMAIL` only — never taken from the
request — with the visitor as reply-to. Without it the endpoint answers 503 and
the form shows an error instead of a false success.

## Form protection

`POST /api/contact` and `POST /api/price-request` always run a honeypot (a
hidden `website` field; filled in, the request answers as a success but sends
nothing) and an in-memory per-IP rate limit: 5 contact and 10 price requests per
10 minutes, then 429 with `Retry-After`. Counters live per server instance, so
several instances each allow the full budget.

reCAPTCHA v3 is opt-in: set both `RECAPTCHA_SECRET_KEY` and
`VITE_RECAPTCHA_SITE_KEY` (optionally `RECAPTCHA_MIN_SCORE`, default `0.5`).
The script loads only on pages with a protected form, and the server rejects a
missing or low-scoring token (400) and fails closed when Google is unreachable
(503). It sets Google cookies, so EU shops need cookie consent first.

## Content Security Policy

Every response carries a CSP with a fresh nonce (`src/server/securityHeaders.js`): a script runs
only with that response's nonce, so HTML injected into a page (CMS text, a description, a rendering
bug) can't run script or inline handlers (`onerror=…`). The server puts the nonce on the
template's scripts, the SSR state script and the app's own head scripts (`useHead`, e.g. the Prepr
snippet), never on rendered page content, and `'strict-dynamic'` trusts what those load (gtag, GTM,
reCAPTCHA). Inline styles stay allowed. The punchout transfer page keeps its own policy: it
submits from `<body onload>`, which a nonce can't cover.

Adding a script of your own:

- **A script file** (`src`), from app code (a component, a store, `useHead({ script: [{ src }] })`):
  code that runs with the nonce may load it (`'strict-dynamic'`).
- **Inline script content**: in `index.html` or a `useHead`; the server puts the nonce on both. A
  script the app's own code inserts at runtime (a `useHead` after client-side navigation, a created
  `<script>` element) runs under `'strict-dynamic'`; browsers without `'strict-dynamic'` would
  block it without the nonce. Script markup injected as HTML (`v-html`, `innerHTML`) never runs.
- No inline event handlers in markup (`onclick="…"`): they can't carry a nonce. Use Vue handlers.
- **GTM** (`VITE_GTM_KEY`): the loader gets the page nonce and GTM passes it on to Custom HTML tags.
  Custom JavaScript variables need `'unsafe-eval'`, which the production policy doesn't allow: use
  Custom Templates ([Google's CSP guide](https://developers.google.com/tag-platform/security/guides/csp)).

Violations are reported to `/api/csp-report` and logged once per kind an hour (`[csp] blocked …`),
with the page path only. `CSP_MODE=report-only` keeps the previous policy (`'unsafe-inline'`) enforced and only
reports the nonce policy: use it while you check a new third-party script, then remove it.

## Strapi preview

With `CMS_PROVIDER=strapi`, Strapi's side-by-side preview opens
`/api/preview?secret=…&slug=…&status=draft|published&locale=…` in an iframe. Set
`STRAPI_PREVIEW_SECRET` to the Strapi app's `PREVIEW_SECRET` and point its
`CLIENT_URL` at this storefront. The route sets an httpOnly preview cookie (or
clears it for the Published tab) and redirects to the page, which then reads
drafts from Strapi uncached. While the secret is set, HTML responses send
`Content-Security-Policy: frame-ancestors 'self' <Strapi origin>` (origin of
`STRAPI_API_URL`). Over HTTPS the cookie is `SameSite=None; Secure` so it works
inside the cross-site admin iframe; `/api/preview/exit` leaves preview.

## PunchOut (OCI + cXML)

B2B e-procurement PunchOut, built on magic-token login and powered by
[`@propeller-commerce/propeller-v2-punchout`](https://www.npmjs.com/package/@propeller-commerce/propeller-v2-punchout)
(the pure protocol logic). A buyer punches out from their ERP (SAP Ariba, Coupa,
SAP OCI), shops in a live session, and transfers the cart back as a requisition.

**Wiring (Express routes in `server.js` that call the package):**

| Concern | File |
|---|---|
| cXML `PunchOutSetupRequest` | `POST /api/punchout/cxml/setup` (`server.js`) |
| Entry → session cookie → magic-login | `GET /api/punchout/enter` (`server.js`) |
| Cart transfer | `POST /api/punchout/transfer` (`server.js`) |
| Server glue + **field-mapping overrides** | `src/server/punchout.js` |
| Cart-page transfer button | `src/views/CartView.vue` |

**How it works**

- **cXML**: the buyer's system POSTs a `PunchOutSetupRequest` to
  `/api/punchout/cxml/setup`. The route reads the candidate contacts from
  `CXML_CONTACT_ID`, compares each one's `CXML_SHARED_SECRET` contact track
  attribute to the request's shared secret, mints a **one-time, 1-hour** magic
  token with the order-editor key, and returns a `PunchOutSetupResponse` whose
  StartPage is `/api/punchout/enter`.
- **OCI**: no handshake — the ERP opens
  `/api/punchout/enter?mode=oci&mtoken=…&HOOK_URL=…` directly.
- The cXML BrowserFormPost URL and buyer details travel from the setup to
  `enter` signed and bound to the minted token, never as plain query parameters.
- `enter` only stores a signed, 10-minute *pending* session bound to the token
  and redirects to `/magic-login`. The session becomes active (signed httpOnly
  `punchout` cookie plus the readable `punchout_active` flag) only when the
  GraphQL proxy sees upstream accept the `magicTokenLogin` for that same token.
  A failed magic login, any other login and logout end it. The cart page then
  shows **Transfer cart to procurement** → `/api/punchout/transfer`, which
  builds the OCI `NEW_ITEM-*` set / cXML `PunchOutOrderMessage` and hands it
  back to the ERP.
- The return URL (OCI `HOOK_URL`, cXML BrowserFormPost) must be https, and one
  of `PUNCHOUT_HOOK_HOSTS` when that is set; it is checked at entry and again
  before the transfer reads or deletes the cart.

**Environment** — `PUNCHOUT_ENABLED=true`, `CXML_CONTACT_ID=<csv of buyer
contact ids>`, `PUNCHOUT_DEBUG=true|false`, optional `PUNCHOUT_CURRENCY` /
`PUNCHOUT_TRANSFER_TARGET`, optional `PUNCHOUT_HOOK_HOSTS=<csv of hostnames the
cart may be handed back to>` (recommended; unset = any https host). Output fields are overridable in
`PUNCHOUT_CONFIG.ociMapping` / `cxmlMapping` in `src/server/punchout.js` (deep-
merged over the package defaults; `null` drops a field) — see the package README
for the rule shape.

**Local testing** — with debug on, POST the setup request (`curl -X POST
http://localhost:4000/api/punchout/cxml/setup -H 'Content-Type: application/xml'
--data-binary @SetupRequest.xml`) and open the returned StartPage URL, or open
`/api/punchout/enter?mode=oci&mtoken=…&HOOK_URL=…` for OCI. Debug mode renders a
readable preview and keeps the cart re-runnable; the magic token is one-time, so
re-POST the setup for a fresh StartPage.

