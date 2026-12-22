import test from 'node:test'
import assert from 'node:assert/strict'
import { CONTACT_QUERY, CREATE_MUTATION, DELETE_MUTATION, MAIL_MUTATION, contactLogin } from './contactLogin.js'

// Run with:  npm run test:server

const manager = { type: 'Contact', userId: 1, contactId: 1, companyId: 37, companyIds: [37], managerOf: [37] }
const target = (over = {}) => ({
  contactId: 5,
  email: 'five@shop.test',
  login: null,
  company: { companyId: 37 },
  companies: { items: [{ companyId: 37 }] },
  ...over,
})

/**
 * `contact`: what the contact read answers (null: upstream's CONTACT_NOT_FOUND_ERROR), or
 * `{ reads: [...] }` for one answer per read, where an `{ errors }` entry is a whole upstream
 * response and null is `{ data: { contact: null } }` with no errors.
 */
function setup(contact = target(), answers = {}) {
  const calls = []
  const reads = contact && Array.isArray(contact.reads) ? [...contact.reads] : null
  const answer = (name, fallback) => (name in answers ? answers[name] : fallback)
  const call = (key) => async (query, variables) => {
    calls.push({ key, query, variables })
    if (query === CONTACT_QUERY) {
      if (!reads && contact === null) {
        // How upstream answers a missing contact.
        return { data: null, errors: [{ message: 'not found', extensions: { code: 'CONTACT_NOT_FOUND_ERROR' } }] }
      }
      const next = reads ? reads.shift() : contact
      return next && next.errors ? next : { data: { contact: next } }
    }
    if (query === CREATE_MUTATION && answers.createThrows) throw new Error('timeout')
    if (query === CREATE_MUTATION)
      return { data: { contactCreateAccount: answer('create', { contact: { contactId: variables.id } }) } }
    if (query === DELETE_MUTATION) return { data: { contactDeleteAccount: answer('delete', true) } }
    if (query === MAIL_MUTATION) return { data: { triggerPasswordSendResetEmailEvent: answer('mail', true) } }
    throw new Error('unexpected query')
  }
  const warnings = []
  const deps = {
    viewer: manager,
    editor: call('editor'),
    storefront: call('storefront'),
    languages: ['nl', 'en'],
    password: () => 'secret',
    warn: (m) => warnings.push(m),
  }
  return { calls, deps, warnings }
}

test('a manager creates a login for a contact of their company; the contact gets the set-password mail', async () => {
  const { calls, deps } = setup()
  const res = await contactLogin('create', { companyId: 37, contactId: 5, language: 'EN' }, deps)
  assert.deepEqual(res, { status: 200, body: { ok: true, mailSent: true } })
  assert.deepEqual(
    calls.map((c) => [c.key, c.query]),
    [
      ['editor', CONTACT_QUERY],
      ['editor', CREATE_MUTATION],
      ['storefront', MAIL_MUTATION],
    ],
  )
  assert.deepEqual(calls[1].variables, { id: 5, input: { password: 'secret' } })
  assert.deepEqual(calls[2].variables, { input: { email: 'five@shop.test', language: 'en' } })
})

test('the create response selects only the contact id, never the session', () => {
  assert.doesNotMatch(CREATE_MUTATION, /session|accessToken|refreshToken/)
})

test('a manager removes another contact login', async () => {
  const { calls, deps } = setup(target({ login: 'five@shop.test' }))
  assert.deepEqual(await contactLogin('delete', { companyId: 37, contactId: 5 }, deps), { status: 200, body: { ok: true } })
  assert.deepEqual(calls.map((c) => c.query), [CONTACT_QUERY, DELETE_MUTATION])
})

test('nobody but the active company manager reaches the elevated key', async () => {
  for (const viewer of [
    null,
    { type: 'Customer', userId: 9, customerId: 9 },
    { ...manager, managerOf: [] },
    { ...manager, managerOf: [38] },
  ]) {
    const { calls, deps } = setup()
    const res = await contactLogin('create', { companyId: 37, contactId: 5 }, { ...deps, viewer })
    assert.equal(res.status, viewer ? 403 : 401)
    assert.equal(calls.length, 0)
  }
})

test('a manager cannot create or remove their own login', async () => {
  for (const action of ['create', 'delete']) {
    const { calls, deps } = setup(target({ contactId: 1 }))
    assert.equal((await contactLogin(action, { companyId: 37, contactId: 1 }, deps)).status, 403)
    assert.equal(calls.length, 0)
  }
})

test('a contact of another company is not found, and nothing is changed', async () => {
  const other = target({ company: { companyId: 99 }, companies: { items: [{ companyId: 99 }] } })
  for (const contact of [other, null]) {
    const { calls, deps } = setup(contact)
    assert.equal((await contactLogin('delete', { companyId: 37, contactId: 5 }, deps)).status, 404)
    assert.deepEqual(calls.map((c) => c.query), [CONTACT_QUERY])
  }
  // A contact in the company through its companies list, not its default company, is found
  // (and needs a manager of both: a login opens every company of the contact).
  const { deps } = setup(target({ company: { companyId: 99 }, companies: { items: [{ companyId: 37 }] } }))
  const viewer = { ...manager, managerOf: [37, 99] }
  assert.equal((await contactLogin('create', { companyId: 37, contactId: 5 }, { ...deps, viewer })).status, 200)
})

test('ids must be positive integers', async () => {
  for (const body of [null, {}, { companyId: '37', contactId: 5 }, { companyId: 37, contactId: 0 }, { companyId: 37, contactId: 1.5 }]) {
    const { calls, deps } = setup()
    assert.equal((await contactLogin('create', body, deps)).status, 400)
    assert.equal(calls.length, 0)
  }
})

test('create needs a contact without a login and with an email; delete needs a login', async () => {
  let s = setup(target({ login: 'five@shop.test' }))
  assert.equal((await contactLogin('create', { companyId: 37, contactId: 5 }, s.deps)).status, 409)
  s = setup(target({ email: '  ' }))
  assert.equal((await contactLogin('create', { companyId: 37, contactId: 5 }, s.deps)).status, 422)
  s = setup(target())
  assert.equal((await contactLogin('delete', { companyId: 37, contactId: 5 }, s.deps)).status, 409)
  assert.deepEqual(s.calls.map((c) => c.query), [CONTACT_QUERY])
})

test('a failed mutation is an upstream error; a failed mail keeps the login and is logged without the address', async () => {
  let s = setup(target(), { create: null })
  assert.equal((await contactLogin('create', { companyId: 37, contactId: 5 }, s.deps)).status, 502)
  s = setup(target({ login: 'x' }), { delete: false })
  assert.equal((await contactLogin('delete', { companyId: 37, contactId: 5 }, s.deps)).status, 502)

  s = setup(target(), { mail: false })
  const res = await contactLogin('create', { companyId: 37, contactId: 5, language: 'xx' }, s.deps)
  assert.deepEqual(res, { status: 200, body: { ok: true, mailSent: false } })
  // An unknown language is left to the backend default.
  assert.deepEqual(s.calls[2].variables, { input: { email: 'five@shop.test' } })
  assert.equal(s.warnings.length, 1)
  assert.doesNotMatch(s.warnings[0], /@/)
})

test('a contact who is also in a company the manager does not manage is refused, both ways', async () => {
  const shared = target({ login: 'five@shop.test', companies: { items: [{ companyId: 37 }, { companyId: 38 }] } })
  for (const [action, contact] of [['delete', shared], ['create', { ...shared, login: null }]]) {
    const { calls, deps } = setup(contact)
    const res = await contactLogin(action, { companyId: 37, contactId: 5 }, deps)
    assert.equal(res.status, 403)
    assert.deepEqual(calls.map((c) => c.query), [CONTACT_QUERY])
  }
  // A manager of both companies may.
  const { deps } = setup(shared)
  const both = { ...manager, managerOf: [37, 38] }
  assert.equal((await contactLogin('delete', { companyId: 37, contactId: 5 }, { ...deps, viewer: both })).status, 200)
})

test('a contact read that fails is a 502 with a log line, not "not found"', async () => {
  const notFound = { errors: [{ message: 'Contact not found', extensions: { code: 'CONTACT_NOT_FOUND_ERROR' } }] }
  let s = setup({ reads: [notFound] })
  assert.equal((await contactLogin('create', { companyId: 37, contactId: 5 }, s.deps)).status, 404)
  assert.equal(s.warnings.length, 0)
  for (const failed of [{ errors: [{ message: 'Forbidden resource', extensions: { code: 'FORBIDDEN' } }] }, null]) {
    s = setup({ reads: [failed] })
    assert.equal((await contactLogin('create', { companyId: 37, contactId: 5 }, s.deps)).status, 502)
    assert.equal(s.warnings.length, 1)
    assert.doesNotMatch(s.warnings[0], /@/)
  }
})

test('a lost create answer is checked again: a login that exists still gets the mail', async () => {
  let s = setup({ reads: [target(), target({ login: 'five@shop.test' })] }, { createThrows: true })
  assert.deepEqual(await contactLogin('create', { companyId: 37, contactId: 5 }, s.deps), {
    status: 200,
    body: { ok: true, mailSent: true },
  })
  assert.deepEqual(s.calls.map((c) => c.query), [CONTACT_QUERY, CREATE_MUTATION, CONTACT_QUERY, MAIL_MUTATION])
  // No login after all: the create failed.
  s = setup({ reads: [target(), target()] }, { create: { contact: null } })
  assert.equal((await contactLogin('create', { companyId: 37, contactId: 5 }, s.deps)).status, 502)
  assert.deepEqual(s.calls.map((c) => c.query), [CONTACT_QUERY, CREATE_MUTATION, CONTACT_QUERY])
})

test("the mail goes out in the contact's own language when the shop has it, else the manager's", async () => {
  let s = setup(target({ primaryLanguage: 'NL' }))
  await contactLogin('create', { companyId: 37, contactId: 5, language: 'en' }, s.deps)
  assert.equal(s.calls[2].variables.input.language, 'nl')
  s = setup(target({ primaryLanguage: 'DE' }))
  await contactLogin('create', { companyId: 37, contactId: 5, language: 'EN' }, s.deps)
  assert.equal(s.calls[2].variables.input.language, 'en')
})

test('an upstream that throws is a 502, not a crash', async () => {
  const { deps } = setup()
  const res = await contactLogin('create', { companyId: 37, contactId: 5 }, {
    ...deps,
    editor: async () => {
      throw new Error('down')
    },
  })
  assert.equal(res.status, 502)
})
