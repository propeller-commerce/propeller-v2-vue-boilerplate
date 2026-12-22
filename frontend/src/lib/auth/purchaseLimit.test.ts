import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inclVatCart } from './purchaseLimit.ts'

test('inclVatCart copies totalNet into totalGross and keeps the rest', () => {
  const cart = { cartId: 'c1', purchaseAuthorizationRequired: true, total: { totalNet: 545, totalGross: 450 } }
  assert.deepEqual(inclVatCart(cart), {
    cartId: 'c1',
    purchaseAuthorizationRequired: true,
    total: { totalNet: 545, totalGross: 545 },
  })
  assert.equal(cart.total.totalGross, 450)
})

test('inclVatCart passes a missing cart or total through', () => {
  assert.equal(inclVatCart(null), null)
  assert.deepEqual(inclVatCart({ cartId: 'c1' }), { cartId: 'c1' })
})
