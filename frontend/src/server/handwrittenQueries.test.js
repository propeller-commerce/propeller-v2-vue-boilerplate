import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildSchema, parse, validate } from 'graphql'
import { ORDER_ATTACHMENTS_QUERY } from './orderAttachments.js'
import { PAYMENT_ORDER_QUERY } from './payments.js'
import { REFRESH_MUTATION } from './session.js'
import { VIEWER_QUERY } from './viewer.js'
import { CART_LIMIT_QUERY, ORDER_REQUEST_MUTATION, REFUSED_ORDER_MUTATIONS } from './orderEditorRouting.js'
import * as REGISTER from './register.js'

// Refresh with scripts/update-propeller-schema.mjs when the API schema changes.
const schema = buildSchema(readFileSync(new URL('./__fixtures__/propeller-schema.graphql', import.meta.url), 'utf8'))
const errors = (query) => validate(schema, parse(query)).map((e) => e.message)

test('hand-written queries are valid against the Propeller schema', () => {
  for (const [name, query] of Object.entries({ VIEWER_QUERY, PAYMENT_ORDER_QUERY, REFRESH_MUTATION, CART_LIMIT_QUERY, ORDER_REQUEST_MUTATION, ORDER_ATTACHMENTS_QUERY })) {
    assert.deepEqual(errors(query), [], name)
  }
})

test("the proxy refuses every order and tender mutation but the checkout's orderSetStatus", () => {
  const orderMutations = Object.keys(schema.getMutationType().getFields()).filter((f) => /^(order(?!list)|tender)/.test(f))
  assert.deepEqual(orderMutations.filter((f) => f !== 'orderSetStatus').sort(), [...REFUSED_ORDER_MUTATIONS].sort())
})

test('the registration documents are valid against the Propeller schema', () => {
  const documents = Object.entries(REGISTER).filter(([, v]) => typeof v === 'string')
  assert.equal(documents.length, 14)
  for (const [name, query] of documents) assert.deepEqual(errors(query), [], name)
})

test('the schema check catches a field the API does not have', () => {
  assert.notDeepEqual(errors('query q($orderId: Int) { order(orderId: $orderId) { orderId } }'), [])
})
