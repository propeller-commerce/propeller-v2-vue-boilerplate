import test from 'node:test'
import assert from 'node:assert/strict'
import { MAX_STOCK_THRESHOLD, parseAvailability, queryForLanguageSwitch } from './listingParams.ts'

// Run with:  npm run test:listing

test('a stock quantity in range is kept', () => {
  assert.deepEqual(parseAvailability('in-stock:5'), { availability: 'in-stock', minStock: 5 })
  assert.deepEqual(parseAvailability('in-stock:99999'), { availability: 'in-stock', minStock: 99999 })
})

// The API's stock filter is a GraphQL Int: past 2147483647 the whole product query fails.
test('a stock quantity past the cap is clamped', () => {
  for (const raw of ['in-stock:100000', 'in-stock:2147483648', 'in-stock:99999999999999999999']) {
    assert.deepEqual(parseAvailability(raw), { availability: 'in-stock', minStock: MAX_STOCK_THRESHOLD }, raw)
  }
})

// Attribute values are per language: "Op wand" (NL) matches nothing in EN.
test('a language switch drops the attribute filters and the page', () => {
  const query = {
    PWP_LANG_TEST_MOUNTING: '["Op wand"]',
    page: '2',
    minPrice: '5',
    sortField: 'PRICE',
    availability: 'in-stock',
    utm_source: 'mail',
  }
  assert.deepEqual(queryForLanguageSwitch(query), {
    minPrice: '5',
    sortField: 'PRICE',
    availability: 'in-stock',
    utm_source: 'mail',
  })
  assert.equal(query.page, '2')
})

test('a language switch without attribute filters keeps the query', () => {
  const query = { page: '3', term: 'boor', sort: 'DATE', dir: 'ASC' }
  assert.equal(queryForLanguageSwitch(query), query)
  assert.deepEqual(queryForLanguageSwitch({ BRAND: ['["acme"]'], page: '2' }), {})
})
