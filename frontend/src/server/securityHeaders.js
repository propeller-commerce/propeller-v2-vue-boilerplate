import { randomBytes } from 'node:crypto'
import { cmsProvider, frameHeaders } from './preview.js'

/**
 * Response headers for every SSR page and API answer (#9), set by one Express
 * middleware ahead of the routes. Framing (`frame-ancestors`, `X-Frame-Options`)
 * is exactly `frameHeaders()`: the active CMS editor may frame the shop, otherwise nobody.
 *
 * Scripts run only with the response's nonce (PWP-1153, mirrors the Next boilerplate):
 * server.js puts it on the template's scripts, the SSR state script and the app's own head
 * scripts (the Prepr snippet), never on rendered page content, and 'strict-dynamic' trusts
 * what those load (gtag, GTM, reCAPTCHA). `https:` and 'unsafe-inline' are fallbacks that
 * nonce-capable browsers ignore. `CSP_MODE=report-only` keeps the previous policy enforced
 * and only reports the nonce one. Violations go to /api/csp-report.
 */

export const CSP_REPORT_PATH = '/api/csp-report'
const CSP_REPORT_GROUP = 'csp'

/** 128 random bits, base64: a fresh one per response. */
export const newNonce = () => randomBytes(16).toString('base64')

export const cspMode = (env = process.env) =>
  (env.CSP_MODE || '').trim().toLowerCase() === 'report-only' ? 'report-only' : 'enforce'

const VIDEO_FRAMES = 'https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com'

/**
 * The page policy: with `nonce` the nonce policy (with its report directives), without it the
 * previous `'unsafe-inline'` one (report-only mode, the punchout transfer page).
 */
export function contentSecurityPolicy(env = process.env, isProd = env.NODE_ENV === 'production', nonce = '') {
  const recaptcha = !!(env.RECAPTCHA_SECRET_KEY && env.VITE_RECAPTCHA_SITE_KEY)
  const scripts = [
    cmsProvider(env) === 'prepr' && 'https://cdn.tracking.prepr.io',
    (env.VITE_USE_GA4 || '').trim().toLowerCase() === 'true' && 'https://www.googletagmanager.com',
    recaptcha && 'https://www.google.com https://www.gstatic.com',
  ].filter(Boolean)
  return [
    "default-src 'self'",
    `img-src 'self' data: https:${isProd ? '' : ' http:'}`,
    // Product videos (`<video><source>`) from a media host.
    "media-src 'self' https:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    // Vite's dev server needs eval and its HMR websocket; production needs neither.
    [
      nonce ? `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https: 'unsafe-inline'` : "script-src 'self' 'unsafe-inline'",
      !isProd && "'unsafe-eval'",
      ...scripts,
    ]
      .filter(Boolean)
      .join(' '),
    `connect-src 'self' https:${isProd ? '' : ' ws: wss: http:'}`,
    `frame-src 'self' ${VIDEO_FRAMES}${recaptcha ? ' https://www.google.com' : ''}`,
    frameHeaders(env)['Content-Security-Policy'],
    "base-uri 'self'",
    "form-action 'self'",
    ...(nonce ? ["object-src 'none'", `report-uri ${CSP_REPORT_PATH}`, `report-to ${CSP_REPORT_GROUP}`] : []),
  ].join('; ')
}

/** The CSP headers for a response with this nonce: enforced, or reported next to the previous policy. */
export function cspHeaders(nonce, mode = cspMode(), env = process.env, isProd = env.NODE_ENV === 'production') {
  const policy = contentSecurityPolicy(env, isProd, nonce)
  return {
    ...(mode === 'enforce'
      ? { 'Content-Security-Policy': policy }
      : { 'Content-Security-Policy': contentSecurityPolicy(env, isProd), 'Content-Security-Policy-Report-Only': policy }),
    'Reporting-Endpoints': `${CSP_REPORT_GROUP}="${CSP_REPORT_PATH}"`,
  }
}

/**
 * Puts `nonce` on every executable `<script>` and module preload in trusted markup (the
 * template, the app's head tags). Data blocks (JSON-LD) stay as they are. Never call it on
 * rendered page content: a nonce there would let injected HTML run. A tag that already has a
 * `nonce` attribute is left alone; `data-nonce=` or `?nonce=` in a src is not one.
 */
export function withNonce(html, nonce) {
  return html
    .replace(/<script\b(?![^>]*\snonce\s*=)([^>]*)>/gi, (tag, attrs) =>
      /\btype\s*=\s*["']?application\/(ld\+)?json/i.test(attrs) ? tag : `<script nonce="${nonce}"${attrs}>`,
    )
    .replace(/<link\b(?![^>]*\snonce\s*=)([^>]*\brel\s*=\s*["']?modulepreload[^>]*)>/gi, `<link nonce="${nonce}"$1>`)
}

/** Everything but the CSP, which carries the per-response nonce (cspHeaders). */
export function securityHeaders(env = process.env, isProd = env.NODE_ENV === 'production') {
  const frame = frameHeaders(env)
  return {
    ...(frame['X-Frame-Options'] ? { 'X-Frame-Options': frame['X-Frame-Options'] } : {}),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    // Browsers ignore HSTS over plain http, so a local production build is unaffected.
    ...(isProd ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
  }
}

/**
 * The CSP for the punchout transfer page, which auto-posts the cart to the
 * buyer's procurement system: the previous policy without `form-action`, so the
 * hand-back (and any redirect the ERP answers with) isn't blocked. It keeps
 * 'unsafe-inline': the page submits from `<body onload>`, which a nonce can't
 * cover, and it is built server-side with every field escaped. The return
 * URL itself is validated before the page is built.
 */
export function transferPolicy(env = process.env, isProd = env.NODE_ENV === 'production') {
  return contentSecurityPolicy(env, isProd)
    .split('; ')
    .filter((d) => !d.startsWith('form-action'))
    .join('; ')
}
