import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contentSecurityPolicy, cspHeaders, cspMode, newNonce, securityHeaders, transferPolicy, withNonce } from './securityHeaders.js'
import { frameHeaders } from './preview.js'

const directives = (csp) => Object.fromEntries(csp.split('; ').map((d) => [d.split(' ')[0], d]))

test('the previous policy (report-only mode, punchout transfer) mirrors the Next one', () => {
  const d = directives(contentSecurityPolicy({}, true))
  assert.equal(d['default-src'], "default-src 'self'")
  assert.equal(d['script-src'], "script-src 'self' 'unsafe-inline'")
  assert.equal(d['connect-src'], "connect-src 'self' https:")
  assert.equal(d['img-src'], "img-src 'self' data: https:")
  assert.equal(d['media-src'], "media-src 'self' https:")
  assert.equal(d['base-uri'], "base-uri 'self'")
  assert.equal(d['form-action'], "form-action 'self'")
  assert.match(d['frame-src'], /youtube\.com .*player\.vimeo\.com/)
  assert.ok(!contentSecurityPolicy({}, true).includes('unsafe-eval'))
})

test('framing is exactly frameHeaders(): DENY by default, the CMS editor when enabled', () => {
  for (const env of [{}, { CMS_PROVIDER: 'prepr' }, { CMS_PROVIDER: 'strapi', STRAPI_PREVIEW_SECRET: 'x' }]) {
    const h = securityHeaders(env, true)
    const frame = frameHeaders(env)
    const csp = cspHeaders('n', 'enforce', env, true)['Content-Security-Policy']
    assert.equal(directives(csp)['frame-ancestors'], frame['Content-Security-Policy'])
    assert.equal(h['X-Frame-Options'], frame['X-Frame-Options'])
  }
  assert.equal(securityHeaders({}, true)['X-Frame-Options'], 'DENY')
})

test('third-party scripts only when their feature is on', () => {
  const on = contentSecurityPolicy(
    { CMS_PROVIDER: 'prepr', VITE_USE_GA4: 'true', RECAPTCHA_SECRET_KEY: 's', VITE_RECAPTCHA_SITE_KEY: 'k' },
    true,
  )
  const d = directives(on)
  for (const host of ['https://cdn.tracking.prepr.io', 'https://www.googletagmanager.com', 'https://www.gstatic.com']) {
    assert.ok(d['script-src'].includes(host), host)
  }
  assert.ok(d['frame-src'].includes('https://www.google.com'))
  assert.ok(!directives(contentSecurityPolicy({ RECAPTCHA_SECRET_KEY: 's' }, true))['script-src'].includes('google'))
})

test('dev allows Vite (eval, HMR websocket); HSTS only in production', () => {
  const d = directives(contentSecurityPolicy({}, false))
  assert.ok(d['script-src'].includes("'unsafe-eval'"))
  assert.ok(d['connect-src'].includes('ws:'))
  assert.equal(securityHeaders({}, false)['Strict-Transport-Security'], undefined)
  assert.match(securityHeaders({}, true)['Strict-Transport-Security'], /max-age=31536000/)
  assert.equal(securityHeaders({}, true)['X-Content-Type-Options'], 'nosniff')
  assert.equal(securityHeaders({}, true)['Referrer-Policy'], 'strict-origin-when-cross-origin')
})

test('the punchout transfer page drops form-action only', () => {
  const full = directives(contentSecurityPolicy({}, true))
  const transfer = directives(transferPolicy({}, true))
  assert.equal(transfer['form-action'], undefined)
  delete full['form-action']
  assert.deepEqual(transfer, full)
})

test('scripts run only with the nonce; the policy reports to /api/csp-report', () => {
  const d = directives(contentSecurityPolicy({}, true, 'abc'))
  assert.equal(d['script-src'], "script-src 'self' 'nonce-abc' 'strict-dynamic' https: 'unsafe-inline'")
  assert.equal(d['object-src'], "object-src 'none'")
  assert.equal(d['media-src'], "media-src 'self' https:")
  assert.equal(d['report-uri'], 'report-uri /api/csp-report')
  assert.ok(!contentSecurityPolicy({}, true, 'abc').includes('unsafe-eval'))
})

test('enforce sends the nonce policy; report-only keeps the previous one enforced and reports the new one', () => {
  const enforce = cspHeaders('n1', 'enforce', {}, true)
  assert.equal(enforce['Content-Security-Policy'], contentSecurityPolicy({}, true, 'n1'))
  assert.equal(enforce['Content-Security-Policy-Report-Only'], undefined)
  assert.equal(enforce['Reporting-Endpoints'], 'csp="/api/csp-report"')
  const report = cspHeaders('n1', 'report-only', {}, true)
  assert.equal(report['Content-Security-Policy'], contentSecurityPolicy({}, true))
  assert.equal(report['Content-Security-Policy-Report-Only'], contentSecurityPolicy({}, true, 'n1'))
  assert.equal(cspMode({}), 'enforce')
  assert.equal(cspMode({ CSP_MODE: ' Report-Only ' }), 'report-only')
})

test('a fresh 128-bit nonce per response', () => {
  const nonces = new Set(Array.from({ length: 200 }, newNonce))
  assert.equal(nonces.size, 200)
  for (const n of nonces) assert.equal(Buffer.from(n, 'base64').length, 16)
})

test('withNonce marks executable scripts and module preloads, not data blocks or nonced scripts', () => {
  const html = withNonce(
    '<script type="module" crossorigin src="/a.js"></script><link rel="modulepreload" href="/b.js">' +
      '<script type="application/ld+json">{}</script><script>x()</script><script nonce="k">y()</script><link rel="stylesheet" href="/c.css">',
    'N',
  )
  assert.equal(
    html,
    '<script nonce="N" type="module" crossorigin src="/a.js"></script><link nonce="N" rel="modulepreload" href="/b.js">' +
      '<script type="application/ld+json">{}</script><script nonce="N">x()</script><script nonce="k">y()</script><link rel="stylesheet" href="/c.css">',
  )
})

test('withNonce: data-nonce= or ?nonce= in a src is not a nonce attribute', () => {
  assert.equal(
    withNonce('<script data-nonce="x" src="/a.js?nonce=1"></script><link rel="modulepreload" href="/b.js?nonce=2">', 'N'),
    '<script nonce="N" data-nonce="x" src="/a.js?nonce=1"></script><link nonce="N" rel="modulepreload" href="/b.js?nonce=2">',
  )
  assert.equal(withNonce('<script\nnonce = "k">y()</script>', 'N'), '<script\nnonce = "k">y()</script>')
})
