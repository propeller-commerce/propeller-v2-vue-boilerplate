import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parse } from 'graphql'
import { catalogGated, refusedToVisitor, rootFields } from './closedPortal.js'

const OPS = new URL('../../node_modules/@propeller-commerce/propeller-sdk-v2/dist/esm/generated/operations/', import.meta.url)
const sdkDocument = async (name) => (await import(new URL(`${name}.js`, OPS).href)).document

test('only the closed portal gates the catalog', () => {
  assert.equal(catalogGated('closed'), true)
  assert.equal(catalogGated(' CLOSED '), true)
  for (const mode of ['open', 'semi-closed', '', undefined]) assert.equal(catalogGated(mode), false, String(mode))
})

test('sign-in, registration and password reset documents pass', async () => {
  for (const name of [
    'login', 'viewer', 'channel', 'exchangeRefreshToken', 'magicTokenLogin', 'triggerPasswordSendResetEmailEvent',
    'companyCreate', 'companyAddressCreate', 'contactRegister', 'customerRegister', 'customerAddressCreate',
    'triggerContactSendWelcomeEmailEvent', 'triggerCustomerSendWelcomeEmailEvent',
  ]) {
    assert.equal(refusedToVisitor(parse(await sdkDocument(name))), false, name)
  }
})

test('catalog, cart, price and list documents are refused', async () => {
  for (const name of [
    'product', 'products', 'category', 'cluster', 'bundles', 'crossupsells', 'media', 'priceDefault', 'priceExplain',
    'pricesheets', 'discounts', 'attributeDescriptions', 'orderlists', 'favoriteLists', 'cart', 'carts', 'cartStart',
    'cartAddItem', 'passwordResetLink',
  ]) {
    assert.equal(refusedToVisitor(parse(await sdkDocument(name))), true, name)
  }
})

test('a mutation selecting products is refused', () => {
  const doc = parse('mutation { cartAddItem(id: "x", input: { productId: 1 }) { items { product { sku } } } }')
  assert.equal(refusedToVisitor(doc), true)
})

test('fragments, inline fragments and aliases at the root are followed', () => {
  assert.equal(refusedToVisitor(parse('query Q { ...F } fragment F on Query { products { items { sku } } }')), true)
  assert.equal(refusedToVisitor(parse('query { ... on Query { category(categoryId: 1) { categoryId } } }')), true)
  assert.equal(refusedToVisitor(parse('query { viewer: products { itemsFound } }')), true)
  assert.equal(refusedToVisitor(parse('query Q { ...Missing }')), true)
  assert.equal(refusedToVisitor(parse('query Q { ...F } fragment F on Query { viewer { __typename } }')), false)
})

test('every operation in the document counts', () => {
  const doc = parse('query A { viewer { __typename } } mutation B { cartStart { cartId } }')
  assert.deepEqual([...(rootFields(doc) ?? [])].sort(), ['cartStart', 'viewer'])
  assert.equal(refusedToVisitor(doc), true)
})
