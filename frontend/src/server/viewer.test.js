import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createViewerLookup, fetchViewerFrom, freshViewerLookup, toViewer } from './viewer.js'

const contact = {
  __typename: 'Contact',
  contactId: 73,
  company: { companyId: 37 },
  companies: { items: [{ companyId: 36 }, { companyId: 37 }] },
  purchaseAuthorizationConfigs: {
    items: [
      { purchaseRole: 'AUTHORIZATION_MANAGER', company: { companyId: 37 } },
      { purchaseRole: 'PURCHASER', company: { companyId: 36 } },
    ],
  },
}

test('toViewer keeps signed-in contacts and customers, nothing else', () => {
  assert.deepEqual(toViewer(contact), {
    type: 'Contact',
    userId: 73,
    contactId: 73,
    companyId: 37,
    companyIds: [37, 36],
    managerOf: [37],
    purchaserLimits: [{ companyId: 36, limit: 0 }],
  })
  assert.deepEqual(toViewer({ __typename: 'Customer', customerId: 5 }), { type: 'Customer', userId: 5, customerId: 5 })
  assert.equal(toViewer({ __typename: 'User' }), null)
  assert.equal(toViewer({ __typename: 'Contact' }), null)
  assert.equal(toViewer(null), null)
})

test('no token is anonymous and costs no lookup', async () => {
  let calls = 0
  const lookup = createViewerLookup(async () => (calls++, contact))
  assert.equal(await lookup(undefined), null)
  assert.equal(await lookup(''), null)
  // A blank token (`access_token=%09`) is no token either (#4).
  assert.equal(await lookup('\t'), null)
  assert.equal(await lookup('  \n'), null)
  assert.equal(calls, 0)
})

test('the answer is cached per token until the ttl passes', async () => {
  let t = 0
  let calls = 0
  const lookup = createViewerLookup(async () => (calls++, contact), { ttlMs: 1000, now: () => t })
  assert.equal((await lookup('tok')).contactId, 73)
  await lookup('tok')
  assert.equal(calls, 1)
  await lookup('other')
  assert.equal(calls, 2)
  t = 1001
  await lookup('tok')
  assert.equal(calls, 3)
})

test('the cache never outlives the token exp claim', async () => {
  let t = 0
  let calls = 0
  const exp = Buffer.from(JSON.stringify({ exp: 10 })).toString('base64url')
  const token = `h.${exp}.s`
  const lookup = createViewerLookup(async () => (calls++, contact), { ttlMs: 60_000, now: () => t })
  await lookup(token)
  t = 9_000
  await lookup(token)
  assert.equal(calls, 1)
  t = 10_000
  await lookup(token)
  assert.equal(calls, 2)
})

test('a failed lookup is anonymous and not cached (fail closed)', async () => {
  let fail = true
  let calls = 0
  const lookup = createViewerLookup(async () => {
    calls++
    if (fail) throw new Error('upstream down')
    return contact
  })
  assert.equal(await lookup('tok'), null)
  fail = false
  assert.equal((await lookup('tok')).type, 'Contact')
  assert.equal(calls, 2)
})

test('an anonymous viewer (expired token) is cached as null', async () => {
  let calls = 0
  const lookup = createViewerLookup(async () => (calls++, { __typename: 'User' }))
  assert.equal(await lookup('tok'), null)
  assert.equal(await lookup('tok'), null)
  assert.equal(calls, 1)
})

test('parallel requests for one token share a single lookup', async () => {
  let calls = 0
  let release = () => {}
  const lookup = createViewerLookup(() => {
    calls++
    return new Promise((resolve) => {
      release = () => resolve(contact)
    })
  })
  const pending = Array.from({ length: 8 }, () => lookup('tok'))
  release()
  const results = await Promise.all(pending)
  assert.equal(calls, 1)
  assert.ok(results.every((v) => v?.contactId === 73))
})

test('the cache stays bounded', async () => {
  const lookup = createViewerLookup(async () => contact, { maxEntries: 2 })
  await lookup('a')
  await lookup('b')
  await lookup('c')
  assert.equal(lookup.size(), 2)
})

test('a purchaser contact carries its limit per company', () => {
  const v = toViewer({
    __typename: 'Contact',
    contactId: 5,
    company: { companyId: 11 },
    purchaseAuthorizationConfigs: {
      items: [
        { purchaseRole: 'PURCHASER', authorizationLimit: 500, company: { companyId: 11 } },
        { purchaseRole: 'PURCHASER', company: { companyId: 12 } },
        { purchaseRole: 'AUTHORIZATION_MANAGER', authorizationLimit: 9, company: { companyId: 13 } },
      ],
    },
  })
  assert.deepEqual(v.purchaserLimits, [
    { companyId: 11, limit: 500 },
    { companyId: 12, limit: 0 },
  ])
  assert.equal('purchaserLimits' in toViewer({ __typename: 'Contact', contactId: 6 }), false)
})

test('the fresh lookup asks upstream every time and fails closed', async () => {
  let calls = 0
  let answer = { __typename: 'Contact', contactId: 73, purchaseAuthorizationConfigs: { items: [] } }
  const lookup = freshViewerLookup(async () => (calls++, answer))
  assert.equal((await lookup('t')).contactId, 73)
  answer = { __typename: 'Contact', contactId: 74 }
  assert.equal((await lookup('t')).contactId, 74)
  assert.equal(calls, 2)
  assert.equal(await lookup('  '), null)
  assert.equal(await lookup(undefined), null)
  assert.equal(calls, 2)
  assert.equal(await freshViewerLookup(async () => { throw new Error('down') })('t'), null)
})

test('identity lookups keep a viewer despite sub-field errors; only the strict (limit-check) fetcher refuses it', async () => {
  const real = globalThis.fetch
  const answer = (body, status = 200) => {
    globalThis.fetch = async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
  }
  const fetchViewer = fetchViewerFrom('https://upstream.invalid/graphql', 'k')
  const fetchStrict = fetchViewerFrom('https://upstream.invalid/graphql', 'k', { strict: true })
  const fresh = freshViewerLookup(fetchViewer)
  const freshOrThrow = freshViewerLookup(fetchViewer, { throwOnFailure: true })
  try {
    // An error on the default company or the purchase configs (UNAUTHENTICATED there too): who it is
    // is known, so identity lookups keep the viewer; the limit check refuses.
    const subFieldErrors = [
      { message: 'failed', path: ['viewer', 'purchaseAuthorizationConfigs'] },
      { message: 'failed', path: ['viewer', 'company'] },
      { message: 'failed' },
      { message: 'no', path: ['viewer', 'purchaseAuthorizationConfigs'], extensions: { code: 'UNAUTHENTICATED' } },
    ]
    for (const error of subFieldErrors) {
      answer({ data: { viewer: contact }, errors: [error] })
      assert.equal(toViewer(await fetchViewer('t')).userId, 73, JSON.stringify(error))
      assert.equal((await fresh('t')).userId, 73)
      assert.equal((await freshOrThrow('t')).userId, 73)
      await assert.rejects(fetchStrict('t'), JSON.stringify(error))
    }
    // The companies list can't hide a limit: the viewer stands for the strict fetcher too.
    answer({ data: { viewer: contact }, errors: [{ message: 'failed', path: ['viewer', 'companies', 'items'] }] })
    assert.equal(toViewer(await fetchStrict('t')).userId, 73)
    // No answer: the fetchers and the throwing fresh lookup reject, the plain fresh one answers null.
    for (const [body, status] of [[{ errors: [{ message: 'down' }] }, 502], [{ message: 'Invalid API key in request' }, 401], ['<html>gateway</html>', 200], [{ errors: [{ message: 'boom' }] }, 200]]) {
      answer(body, status)
      await assert.rejects(fetchViewer('t'), String(status))
      await assert.rejects(fetchStrict('t'), String(status))
      await assert.rejects(freshOrThrow('t'), String(status))
      assert.equal(await fresh('t'), null)
    }
    // A token upstream doesn't accept (401, or UNAUTHENTICATED only and no viewer): no viewer.
    for (const [body, status] of [[{ errors: [{ message: 'not a valid identity token' }] }, 401], [{ data: { viewer: null }, errors: [{ message: 'expired', extensions: { code: 'UNAUTHENTICATED' } }] }, 200]]) {
      answer(body, status)
      assert.equal(await fetchViewer('t'), null)
      assert.equal(await fetchStrict('t'), null)
      assert.equal(await freshOrThrow('t'), null)
    }
    assert.equal(await freshOrThrow(' '), null)
  } finally {
    globalThis.fetch = real
  }
})
