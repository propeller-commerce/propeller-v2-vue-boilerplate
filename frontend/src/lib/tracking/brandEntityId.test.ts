import test from 'node:test'
import assert from 'node:assert/strict'
import { brandEntityId } from './brandEntityId.ts'

test('a brand name maps to the same positive id every time', () => {
  assert.equal(brandEntityId('Nassau fine art'), brandEntityId('Nassau fine art'))
  // FNV-1a 32-bit reference value; the three apps must agree on it.
  assert.equal(brandEntityId('a'), 0xe40c292c)
  assert.ok(brandEntityId('') > 0)
})

test('different brands get different ids, so their views are counted apart', () => {
  const ids = new Set(['Nassau fine art', 'Bosch', 'Makita', 'Café'].map(brandEntityId))
  assert.equal(ids.size, 4)
})

test('case does not split a brand, as the manufacturers filter ignores it', () => {
  assert.equal(brandEntityId('Bosch'), brandEntityId('bosch'))
  assert.equal(brandEntityId('A'), 0xe40c292c)
})
