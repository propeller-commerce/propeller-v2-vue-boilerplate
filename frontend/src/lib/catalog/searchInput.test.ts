import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSearchProductInput } from './searchInput.ts'

const parts = {
  language: 'NL',
  page: 2,
  offset: 12,
  statuses: ['A', 'T'],
  term: 'drill',
  searchFields: [{ fieldNames: ['NAME'], boost: 5 }],
  sortInputs: [{ field: 'RELEVANCE', order: 'DESC' }],
  filters: { price: { from: 0, to: 50 } },
  userId: 7,
  companyId: 9,
}

test('a search body without manufacturers is byte-identical to the pre-brand body', () => {
  // Frozen from the inline literal fetchSearch built before brand pages; the data cache hashes these bytes.
  const before =
    '{"language":"NL","page":2,"offset":12,"statuses":["A","T"],"hidden":false,"term":"drill",' +
    '"searchFields":[{"fieldNames":["NAME"],"boost":5}],"sortInputs":[{"field":"RELEVANCE","order":"DESC"}],' +
    '"price":{"from":0,"to":50},"userId":7,"companyId":9}'
  assert.equal(JSON.stringify(buildSearchProductInput(parts)), before)
  assert.equal(JSON.stringify(buildSearchProductInput({ ...parts, manufacturers: [] })), before)

  const anonymous =
    '{"language":"NL","page":1,"offset":12,"statuses":["A","T"],"hidden":false,"term":"drill",' +
    '"searchFields":[{"fieldNames":["NAME"],"boost":5}],"sortInputs":[{"field":"RELEVANCE","order":"DESC"}]}'
  const { userId: _u, companyId: _c, ...anon } = parts
  assert.equal(
    JSON.stringify(buildSearchProductInput({ ...anon, page: 1, filters: {} })),
    anonymous
  )
})

test('a brand listing sends manufacturers after the term slice, before the sort', () => {
  const body = buildSearchProductInput({
    ...parts,
    term: '',
    manufacturers: ['Nassau fine art'],
    filters: {},
  })
  assert.equal(
    JSON.stringify(body),
    '{"language":"NL","page":2,"offset":12,"statuses":["A","T"],"hidden":false,' +
      '"manufacturers":["Nassau fine art"],"sortInputs":[{"field":"RELEVANCE","order":"DESC"}],"userId":7,"companyId":9}'
  )
})
