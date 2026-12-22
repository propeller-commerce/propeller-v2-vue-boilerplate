import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The dev shops' API key has product rights, so nothing else notices this: with a storefront key the
// API answers `product` and `cluster` with FORBIDDEN when a guest names the channel's guest account
// (PWP-1162). Listings do send it, see `listingUserId`.
const source = readFileSync(new URL('../server.ts', import.meta.url), 'utf8')

for (const name of ['fetchProduct', 'fetchCluster']) {
  test(`${name} sends no user id for a guest`, () => {
    const start = source.indexOf(`export async function ${name}(`)
    assert.notEqual(start, -1)
    const body = source.slice(start, source.indexOf('\nexport ', start + 1))
    assert.match(body, /const userId = resolveUserId\(infra\.user\)/)
    assert.doesNotMatch(body, /listingUserId\(/)
  })
}

test('the product page sends no user id for a guest either', () => {
  const view = readFileSync(new URL('../../views/ProductDetailView.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(view, /anonymousUserId/)
})
