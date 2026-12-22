import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parse } from 'graphql'
import {
  cartOverLimit,
  cartProcessAlone,
  createHeldOrders,
  createSpentLog,
  heldLastOrder,
  heldForLimit,
  holdPlacedOrder,
  LIMIT_REFUSALS,
  OVER_LIMIT_FLAG,
  purchaseLimitCheck,
  recheckPlacedOrder,
  refusedOrderMutation,
  signLastOrder,
  singleField,
  UNCHECKED_FLAG,
  verifyLastOrder,
} from './orderEditorRouting.js'

process.env.COOKIE_SIGNING_SECRET = 'purchase-limit-test'

// The installed SDK's own documents: what the shop sends through /api/graphql.
const OPS = new URL('../../node_modules/@propeller-commerce/propeller-sdk-v2/dist/esm/generated/operations/', import.meta.url)
const sdkDocument = async (name) => (await import(new URL(`${name}.js`, OPS).href)).document

const purchaser = { type: 'Contact', userId: 73, companyId: 11, companyIds: [11, 12], purchaserLimits: [{ companyId: 11, limit: 500 }] }
const cart = (totalNet, extra = {}) => ({ contactId: 73, companyId: 11, purchaseAuthorizationRequired: true, total: { totalNet }, ...extra })
const quote = (net) => ({ status: 'QUOTATION', userId: 73, companyId: 11, total: { net } })

function limitCtx({ viewer = purchaser, ...extra } = {}) {
  const reads = []
  return {
    lastOrder: null,
    readCart: async () => {
      reads.push('cart')
      return cart(600)
    },
    readOrder: async () => {
      reads.push('order')
      return quote(600)
    },
    readCartAsEditor: async () => {
      reads.push('cart as editor')
      return cart(600)
    },
    sdkCartProcess: true,
    reads,
    ...extra,
    viewer: typeof viewer === 'function' ? viewer : async () => viewer,
  }
}
const lookupDown = async () => {
  throw new Error('viewer lookup 502')
}

const check = (doc, variables, ctx) => purchaseLimitCheck(singleField(parse(doc)), variables, ctx)

// The checkout's orderSetStatus input (vue-ui / react-ui placeOrder).
const placeInput = (orderId, status) => ({
  input: { orderId, status, payStatus: 'OPEN', sendOrderConfirmationEmail: true, addPDFAttachment: true, triggerOrderSendConfirmEvent: true, deleteCart: true },
})
const NEW = { id: 'c1', input: { orderStatus: 'NEW' } }

test('cartProcess to an order above the limit is refused; a quote request is marked', async () => {
  const doc = await sdkDocument('cartProcess')
  for (const orderStatus of ['NEW', 'UNFINISHED']) {
    assert.equal(await check(doc, { id: 'c1', input: { orderStatus } }, limitCtx()), 'refuse-order', orderStatus)
  }
  assert.equal(await check(doc, { id: 'c1', input: { orderStatus: 'REQUEST' } }, limitCtx()), 'mark')
})

test('an unreadable cart is refused for a contact; for anyone else it goes on only when it belongs to nobody', async () => {
  const doc = await sdkDocument('cartProcess')
  const readCart = async () => null
  assert.equal(await check(doc, NEW, limitCtx({ readCart })), 'refuse-unchecked')
  assert.equal(await check(doc, NEW, limitCtx({ readCart, viewer: { type: 'Contact', userId: 74, companyId: 11 } })), 'refuse-unchecked')
  // Whose it is, asked with the order-editor key: a guest's or customer's cart goes on.
  const guestCart = async () => cart(9999, { contactId: null, companyId: null })
  for (const viewer of [{ type: 'Customer', userId: 9 }, null]) {
    assert.equal(await check(doc, NEW, limitCtx({ readCart, viewer, readCartAsEditor: guestCart })), 'ok')
    // A contact's or a company's cart, or one the order-editor key can't read either: refused.
    assert.equal(await check(doc, NEW, limitCtx({ readCart, viewer })), 'refuse-unchecked')
    assert.equal(await check(doc, NEW, limitCtx({ readCart, viewer, readCartAsEditor: async () => cart(1, { contactId: null }) })), 'refuse-unchecked')
    assert.equal(await check(doc, NEW, limitCtx({ readCart, viewer, readCartAsEditor: async () => null })), 'refuse-unchecked')
  }
})

test("every purchaser's cartProcess that passes is rechecked after processing, an exempted cart too", async () => {
  const doc = await sdkDocument('cartProcess')
  assert.equal(await check(doc, NEW, limitCtx({ readCart: async () => cart(500) })), 'recheck')
  // The flag follows the total on the API: below the limit it is false, and the cart can still grow.
  assert.equal(await check(doc, NEW, limitCtx({ readCart: async () => cart(400, { purchaseAuthorizationRequired: false }) })), 'recheck')
  // Above the limit with the flag false (approved): passes, but may not grow either.
  assert.equal(await check(doc, NEW, limitCtx({ readCart: async () => cart(600, { purchaseAuthorizationRequired: false }) })), 'recheck')
  // Another company's cart has no limit now, but may be switched to one before processing.
  assert.equal(await check(doc, NEW, limitCtx({ readCart: async () => cart(600, { companyId: 12 }) })), 'recheck')
  // A quote request within the limit too: its order could otherwise be set to NEW afterwards.
  assert.equal(await check(doc, { id: 'c1', input: { orderStatus: 'REQUEST' } }, limitCtx({ readCart: async () => cart(500) })), 'recheck')
})

test('the recheck reads the order back by the cartOrderId of its answer, so only the SDK document gets one', async () => {
  const doc = await sdkDocument('cartProcess')
  assert.equal(await check(doc, NEW, limitCtx({ readCart: async () => cart(500) })), 'recheck')
  assert.equal(await check(doc, NEW, limitCtx({ readCart: async () => cart(500), sdkCartProcess: false })), 'refuse-unchecked')
  // Above the limit a quote request needs no recheck: it is held as it is.
  assert.equal(await check(doc, { id: 'c1', input: { orderStatus: 'REQUEST' } }, limitCtx({ sdkCartProcess: false })), 'mark')
})

test('a non-purchaser, a customer and a guest pass on their own carts', async () => {
  const doc = await sdkDocument('cartProcess')
  const setStatus = await sdkDocument('orderSetStatus')
  const cases = [
    [{ type: 'Contact', userId: 74, companyId: 11, companyIds: [11] }, 74, 11],
    [{ type: 'Customer', userId: 9 }, null, null],
    [null, null, null],
  ]
  for (const [viewer, contactId, companyId] of cases) {
    const ctx = limitCtx({ viewer, readCart: async () => cart(9999, { contactId, companyId }) })
    assert.equal(await check(doc, NEW, ctx), 'ok')
    assert.equal(await check(setStatus, placeInput(9, 'NEW'), { ...ctx, lastOrder: { orderId: 9, used: '' } }), 'ok')
  }
})

test("a contact's or a company's cart is processed only with that contact's session, in that company", async () => {
  const doc = await sdkDocument('cartProcess')
  for (const viewer of [null, { type: 'Customer', userId: 73 }, { type: 'Contact', userId: 74, companyId: 11, companyIds: [11] }]) {
    const ctx = limitCtx({ viewer, readCart: async () => cart(1) })
    assert.equal(await check(doc, { id: 'c1', input: { orderStatus: 'REQUEST' } }, ctx), 'refuse-unchecked', JSON.stringify(viewer))
  }
  // A company's cart without a contact: not without a session, nor for a contact outside the company.
  const companyCart = async () => cart(1, { contactId: null, companyId: 11 })
  for (const viewer of [null, { type: 'Customer', userId: 9 }, { type: 'Contact', userId: 80, companyId: 40, companyIds: [40] }]) {
    assert.equal(await check(doc, NEW, limitCtx({ viewer, readCart: companyCart })), 'refuse-unchecked', JSON.stringify(viewer))
  }
  assert.equal(await check(doc, NEW, limitCtx({ readCart: companyCart })), 'recheck')
  assert.equal(await check(doc, NEW, limitCtx({ viewer: { type: 'Contact', userId: 80, companyId: 40, companyIds: [40, 11] }, readCart: companyCart })), 'ok')
  // ... or a manager of it.
  assert.equal(await check(doc, NEW, limitCtx({ viewer: { type: 'Contact', userId: 80, companyId: 40, companyIds: [40], managerOf: [11] }, readCart: companyCart })), 'ok')
  // The contact's own cart in a company its (short) list lacks: upstream scopes the cart, so it goes on.
  const ownCart = async () => cart(1, { contactId: 73, companyId: 55 })
  assert.equal(await check(doc, NEW, limitCtx({ viewer: { ...purchaser, companyIds: [11] }, readCart: ownCart })), 'recheck')
})

test('a failed viewer lookup refuses instead of skipping the check', async () => {
  assert.equal(await check(await sdkDocument('cartProcess'), NEW, limitCtx({ viewer: lookupDown })), 'refuse-unchecked')
  assert.equal(await check(await sdkDocument('orderSetStatus'), { input: { orderId: 42, status: 'NEW' } }, limitCtx({ viewer: lookupDown })), 'refuse-unchecked')
})

test('a cart id left to a declared default, or missing, is refused unread', async () => {
  const ctx = limitCtx()
  const withDefault = 'mutation p($id: String = "c1", $input: CartProcessInput!) { cartProcess(id: $id, input: $input) { cartOrderId } }'
  assert.equal(await check(withDefault, { input: { orderStatus: 'NEW' } }, ctx), 'refuse-unchecked')
  assert.equal(await check(await sdkDocument('cartProcess'), { input: { orderStatus: 'NEW' } }, ctx), 'refuse-unchecked')
  assert.deepEqual(ctx.reads, [])
  // A status left to its default is no quote request.
  const statusDefault = 'mutation p($id: String!, $s: String = "REQUEST") { cartProcess(id: $id, input: { orderStatus: $s }) { cartOrderId } }'
  assert.equal(await check(statusDefault, { id: 'c1' }, limitCtx()), 'refuse-order')
})

test('a held order can only be set to REQUEST, by anyone', async () => {
  const doc = await sdkDocument('orderSetStatus')
  for (const [flag, refusal] of [[OVER_LIMIT_FLAG, 'refuse-order'], [UNCHECKED_FLAG, 'refuse-unchecked']]) {
    const lastOrder = { orderId: 9, used: flag }
    for (const viewer of [purchaser, null, { type: 'Customer', userId: 9 }]) {
      for (const status of ['NEW', 'UNFINISHED']) {
        assert.equal(await check(doc, placeInput(9, status), limitCtx({ viewer, lastOrder })), refusal, `${flag} ${status}`)
      }
      assert.equal(await check(doc, { input: { orderId: 9, status: 'NEW' } }, limitCtx({ viewer, lastOrder })), refusal)
      assert.equal(await check(doc, placeInput(9, 'REQUEST'), limitCtx({ viewer, lastOrder })), 'ok')
    }
  }
  assert.equal(await check(doc, placeInput(9, 'NEW'), limitCtx({ lastOrder: { orderId: 9, used: '' } })), 'ok')
})

test('quote acceptance compares the quote total incl. VAT', async () => {
  const doc = await sdkDocument('orderSetStatus')
  const accept = { input: { orderId: 42, status: 'NEW' } }
  const over = limitCtx()
  assert.equal(await check(doc, accept, over), 'refuse-quote')
  assert.deepEqual(over.reads, ['order'])
  assert.equal(await check(doc, accept, limitCtx({ readOrder: async () => quote(500) })), 'ok')
  assert.equal(await check(doc, accept, limitCtx({ readOrder: async () => null })), 'refuse-unchecked')
})

test('every refusal has its own message', () => {
  const messages = ['refuse-order', 'refuse-quote', 'refuse-unchecked'].map((r) => LIMIT_REFUSALS[r])
  assert.equal(new Set(messages).size, 3)
  assert.ok(messages.every((m) => typeof m === 'string' && m.length > 0))
  for (const r of ['ok', 'mark', 'recheck']) assert.equal(LIMIT_REFUSALS[r], undefined)
})

test('cartOverLimit falls back to the viewer company and treats a missing total as over', () => {
  assert.equal(cartOverLimit(cart(600, { companyId: null }), purchaser), true)
  assert.equal(cartOverLimit({ companyId: 11, total: null }, purchaser), true)
  assert.equal(cartOverLimit({ companyId: 11, total: { totalNet: null } }, purchaser), true)
  assert.equal(cartOverLimit(null, purchaser), true)
  assert.equal(cartOverLimit(cart(1), { ...purchaser, purchaserLimits: [{ companyId: 11, limit: 0 }] }), true)
})

test('the recheck holds an order above the limit, or above an exempted cart it grew from, or unreadable', async () => {
  const demoted = []
  const setRequest = async (orderId) => {
    demoted.push(orderId)
  }
  const order = (net, companyId = 11) => async () => ({ companyId, total: { net } })
  const recheck = (id, read, checked = cart(400)) => recheckPlacedOrder(id, purchaser, checked, read, setRequest)
  assert.equal(await recheck(77, order(500)), '')
  // Another company with no limit; the order of an exempted 600 cart at 600.
  assert.equal(await recheck(77, order(900, 12)), '')
  assert.equal(await recheck(77, order(600), cart(600, { purchaseAuthorizationRequired: false })), '')
  // An approved cart's order may round a few cents above its total; any other order not above the limit.
  assert.equal(await recheck(77, order(600.04), cart(600, { purchaseAuthorizationRequired: false })), '')
  assert.equal(await recheck(77, order(500), cart(499.95)), '')
  assert.deepEqual(demoted, [])
  assert.equal(await recheck(74, order(500.9), cart(499.95)), OVER_LIMIT_FLAG)
  assert.equal(await recheck(75, order(500.01), cart(400, { purchaseAuthorizationRequired: false })), OVER_LIMIT_FLAG)
  assert.equal(await recheck(73, order(600.1), cart(600, { purchaseAuthorizationRequired: false })), OVER_LIMIT_FLAG)
  assert.equal(await recheck(70, order(501)), OVER_LIMIT_FLAG)
  // Grown past the exempted cart; switched from a company without a limit into one.
  assert.equal(await recheck(71, order(650), cart(600, { purchaseAuthorizationRequired: false })), OVER_LIMIT_FLAG)
  assert.equal(await recheck(72, order(600), cart(600, { companyId: 12 })), OVER_LIMIT_FLAG)
  // No company on the order: the contact's default company. No total: over.
  assert.equal(await recheck(78, order(501, null)), OVER_LIMIT_FLAG)
  assert.equal(await recheck(79, order(undefined)), OVER_LIMIT_FLAG)
  // Read twice before giving up; unreadable both times: held as unchecked.
  let reads = 0
  const flaky = async () => (++reads === 1 ? null : { companyId: 11, total: { net: 100 } })
  assert.equal(await recheck(81, flaky), '')
  assert.equal(reads, 2)
  assert.equal(await recheck(80, async () => null), UNCHECKED_FLAG)
  assert.deepEqual(demoted, [74, 75, 73, 70, 71, 72, 78, 79, 80])
})

test('a placed order is held provisionally from the moment its id is known until the recheck says', async () => {
  const held = createSpentLog()
  let seen = ''
  // While the recheck runs (reads, REQUEST calls), the order is already held as unchecked.
  assert.equal(await holdPlacedOrder(held, 1, 'recheck', async () => ((seen = held.flags(1)), '')), '')
  assert.equal(seen, UNCHECKED_FLAG)
  assert.equal(held.flags(1), '')
  assert.equal(await holdPlacedOrder(held, 2, 'recheck', async () => OVER_LIMIT_FLAG), OVER_LIMIT_FLAG)
  assert.equal(held.flags(2), OVER_LIMIT_FLAG)
  assert.equal(await holdPlacedOrder(held, 3, 'recheck', async () => UNCHECKED_FLAG), UNCHECKED_FLAG)
  assert.equal(held.flags(3), UNCHECKED_FLAG)
  assert.equal(await holdPlacedOrder(held, 4, 'mark', async () => assert.fail('no recheck for a quote request')), OVER_LIMIT_FLAG)
  assert.equal(held.flags(4), OVER_LIMIT_FLAG)
  assert.equal(await holdPlacedOrder(held, 5, 'ok', async () => assert.fail('no recheck')), '')
  assert.equal(held.flags(5), '')
})

test('a held order is never paid, with or without its last-order cookie', () => {
  const held = createSpentLog()
  assert.equal(heldForLimit(4711, signLastOrder(4711, OVER_LIMIT_FLAG), held), true)
  assert.equal(heldForLimit(4711, signLastOrder(4711, `s${UNCHECKED_FLAG}`), held), true)
  assert.equal(heldForLimit(4711, signLastOrder(4711, 's'), held), false)
  // Another order's cookie says nothing about this one; the process's own record does.
  assert.equal(heldForLimit(4711, signLastOrder(4712, OVER_LIMIT_FLAG), held), false)
  held.add(4711, OVER_LIMIT_FLAG)
  assert.equal(heldForLimit(4711, undefined, held), true)
})

test('a hold outlives its last-order cookie: kept 30 days, size-capped, and the record decides', async () => {
  let t = 0
  const held = createHeldOrders({ now: () => t, maxEntries: 2 })
  held.add(4711, OVER_LIMIT_FLAG)
  t += 2 * 60 * 60 * 1000
  // Past the cookie's hour, and with the next order's cookie in the browser: still held.
  assert.equal(heldForLimit(4711, signLastOrder(4712, ''), held), true)
  // A cookie for the order without the flag (or with it stripped) still meets the hold.
  const lastOrder = heldLastOrder({ orderId: 4711, used: '' }, held)
  assert.equal(await check(await sdkDocument('orderSetStatus'), placeInput(4711, 'NEW'), limitCtx({ lastOrder })), 'refuse-order')
  assert.equal(heldLastOrder(null, held), null)
  t += 31 * 24 * 60 * 60 * 1000
  assert.equal(heldForLimit(4711, undefined, held), false)
  held.add(1, OVER_LIMIT_FLAG)
  held.add(2, OVER_LIMIT_FLAG)
  held.add(3, UNCHECKED_FLAG)
  assert.equal(held.flags(1), '')
  assert.equal(held.flags(3), UNCHECKED_FLAG)
})

test('cartProcess runs only as the one mutation field, so the limit check always sees it', async () => {
  const alone = (doc) => cartProcessAlone(parse(doc), singleField(parse(doc)))
  assert.equal(alone(await sdkDocument('cartProcess')), true)
  assert.equal(alone('mutation { a: cartProcess(id: "c1", input: { orderStatus: "NEW" }) { cartOrderId } b: cartProcess(id: "c2", input: { orderStatus: "NEW" }) { cartOrderId } }'), false)
  assert.equal(alone('mutation { ...F } fragment F on Mutation { cartProcess(id: "c1", input: { orderStatus: "NEW" }) { cartOrderId } }'), false)
  assert.equal(alone('query { viewer { __typename } }'), true)
})

test('cartValidateAndProcess, which places an order past the check, is never forwarded', () => {
  const alone = (doc) => cartProcessAlone(parse(doc), singleField(parse(doc)))
  assert.equal(alone('mutation m($id: String!, $input: CartProcessInput!) { cartValidateAndProcess(id: $id, input: $input) { __typename } }'), false)
  assert.equal(alone('mutation { x: cartValidateAndProcess(id: "c1", input: { orderStatus: "NEW" }) { __typename } }'), false)
})

test('the order and tender mutations the shop never sends are refused, aliased or in a fragment; orderSetStatus is not', async () => {
  assert.equal(refusedOrderMutation(parse('mutation { tenderProcess(id: "t1") { orderId } }')), 'tenderProcess')
  assert.equal(refusedOrderMutation(parse('mutation { orderUpdate(orderId: 1, order: { status: "NEW" }) { id } }')), 'orderUpdate')
  assert.equal(refusedOrderMutation(parse('mutation { x: orderCreate(order: { userId: 1, status: "NEW" }) { id } }')), 'orderCreate')
  assert.equal(refusedOrderMutation(parse('mutation { ...F } fragment F on Mutation { orderItemCreate(orderId: 1, orderItem: {}) { id } }')), 'orderItemCreate')
  assert.equal(refusedOrderMutation(parse(await sdkDocument('orderSetStatus'))), null)
  assert.equal(refusedOrderMutation(parse('query { order(orderId: 1) { id orderStatus { code } } }')), null)
})

test('the last-order cookie carries the hold flags', () => {
  assert.deepEqual(verifyLastOrder(signLastOrder(4711, OVER_LIMIT_FLAG)), { orderId: 4711, used: 'l' })
  assert.deepEqual(verifyLastOrder(signLastOrder(4711, 'lsqcu')), { orderId: 4711, used: 'lsqcu' })
})
