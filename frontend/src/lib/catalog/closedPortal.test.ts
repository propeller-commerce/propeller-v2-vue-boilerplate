import test from 'node:test'
import assert from 'node:assert/strict'
import { closedPortalBlocks, isPublicPath, menuInfraFor, parsePublicPaths, signedInUser, viewerLookupFailed } from './closedPortal.ts'

// Run with:  npm run test:catalog

test('the login, registration and password pages stay public', () => {
  for (const p of ['/login', '/register', '/forgot-password', '/reset-password', '/magic-login']) {
    assert.equal(isPublicPath(p, []), true, p)
  }
  for (const p of ['/', '/product/1/x', '/account', '/loginx', '/category/1/x']) {
    assert.equal(isPublicPath(p, []), false, p)
  }
})

test('extra public paths match exactly or as a folder', () => {
  const extra = parsePublicPaths(' /terms-conditions, /blog/ ,nope, ')
  assert.deepEqual(extra, ['/terms-conditions', '/blog'])
  assert.equal(isPublicPath('/terms-conditions', extra), true)
  assert.equal(isPublicPath('/blog/post-1', extra), true)
  assert.equal(isPublicPath('/blogroll', extra), false)
})

test('a public path written with non-ASCII text matches its percent-encoded route path', () => {
  const extra = parsePublicPaths('/über-uns')
  assert.equal(isPublicPath('/%C3%BCber-uns', extra), true)
  assert.equal(closedPortalBlocks('/en/%C3%BCber-uns/team', 'EN', false, extra), false)
  // A malformed escape is compared as is, never thrown.
  assert.equal(isPublicPath('/%E0%A4%A', extra), false)
})

test('only a Contact or Customer is a signed-in user; the bare User of a forged token is a guest', () => {
  assert.deepEqual(signedInUser({ contactId: 7 }), { contactId: 7 })
  assert.deepEqual(signedInUser({ customerId: 9 }), { customerId: 9 })
  assert.equal(signedInUser({ userId: 0 }), null)
  assert.equal(signedInUser(null), null)
})

test('the router sends a visitor who is not signed in to login, except on public pages', () => {
  const blocks = (path: string, lang?: string, signedIn = false) => closedPortalBlocks(path, lang, signedIn, ['/blog'])
  assert.equal(blocks('/product/42/x'), true)
  assert.equal(blocks('/'), true)
  assert.equal(blocks('/en', 'EN'), true)
  assert.equal(blocks('/en/category/1/x', 'EN'), true)
  for (const [p, lang] of [['/login'], ['/en/login', 'EN'], ['/en/register', 'EN'], ['/blog/post-1'], ['/en/blog', 'EN']]) {
    assert.equal(blocks(p, lang), false, p)
  }
  assert.equal(blocks('/product/42/x', undefined, true), false)
  assert.equal(blocks('/en/account', 'EN', true), false)
})

test('a signed-in viewer of a closed shop gets the SSR menu, a visitor none', () => {
  type Infra = { user: unknown; kind: string }
  const anon: Infra = { user: null, kind: 'anonymous' }
  const contact: Infra = { user: { contactId: 7 }, kind: 'viewer' }
  const guest: Infra = { user: { userId: 0 }, kind: 'viewer' }
  assert.equal(menuInfraFor('closed', contact, () => anon), contact)
  assert.equal(menuInfraFor<Infra>('closed', { user: { customerId: 9 }, kind: 'viewer' }, () => anon)?.kind, 'viewer')
  assert.equal(menuInfraFor('closed', guest, () => anon), null)
  assert.equal(menuInfraFor('closed', null, () => anon), null)
  assert.equal(menuInfraFor('open', contact, () => anon), anon)
})

test('a refused token is a guest; an unreachable upstream leaves the viewer unknown', () => {
  assert.equal(viewerLookupFailed(new Error('GraphQL request failed: HTTP 401 Unauthorized: {}')), false)
  assert.equal(viewerLookupFailed(new Error('HTTP 401 Unauthorized')), false)
  assert.equal(viewerLookupFailed(new Error('GraphQL request failed: HTTP 4010 x')), true)
  const unauthenticated = Object.assign(new Error('GraphQL operation failed'), { errors: [{ extensions: { code: 'UNAUTHENTICATED' } }] })
  assert.equal(viewerLookupFailed(unauthenticated), false)
  assert.equal(viewerLookupFailed(new Error('HTTP 502 Bad Gateway')), true)
  assert.equal(viewerLookupFailed(new Error('GraphQL request timeout after 30000ms')), true)
  assert.equal(viewerLookupFailed(Object.assign(new Error('x'), { errors: [{ extensions: { code: 'INTERNAL' } }] })), true)
  assert.equal(viewerLookupFailed(null), true)
})
