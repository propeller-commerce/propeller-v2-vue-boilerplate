import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  COMPANY_ADDRESS_CREATE,
  COMPANY_CONTACTS,
  COMPANY_CREATE,
  COMPANY_DELETE,
  CONTACT_DELETE,
  CONTACT_DELETE_ACCOUNT,
  CONTACT_REGISTER,
  CONTACT_WELCOME,
  CUSTOMER_ADDRESS_CREATE,
  CUSTOMER_DELETE,
  CUSTOMER_DELETE_ACCOUNT,
  CUSTOMER_REGISTER,
  CUSTOMER_WELCOME,
  LOGIN,
  register,
  registrationLimited,
  registrationLimits,
  hourlyLimit,
} from './register.js'
import { createRateLimiter } from './rateLimit.js'

const SESSION = { accessToken: 'REG-AT', refreshToken: 'REG-RT' }
const LOGIN_SESSION = { accessToken: 'LOGIN-AT', refreshToken: 'LOGIN-RT' }

const DEFAULTS = {
  [COMPANY_CREATE]: { data: { companyCreate: { companyId: 11 } } },
  [CONTACT_REGISTER]: { data: { contactRegister: { contact: { contactId: 21 }, session: SESSION } } },
  [CUSTOMER_REGISTER]: { data: { customerRegister: { customer: { customerId: 31 }, session: SESSION } } },
  [COMPANY_ADDRESS_CREATE]: { data: { companyAddressCreate: { id: 1 } } },
  [CUSTOMER_ADDRESS_CREATE]: { data: { customerAddressCreate: { id: 2 } } },
  [LOGIN]: { data: { login: { session: LOGIN_SESSION } } },
  [CONTACT_WELCOME]: { data: { triggerContactSendWelcomeEmailEvent: true } },
  [CUSTOMER_WELCOME]: { data: { triggerCustomerSendWelcomeEmailEvent: true } },
  [COMPANY_DELETE]: { data: { companyDelete: true } },
  [CONTACT_DELETE]: { data: { contactDelete: true } },
  [CONTACT_DELETE_ACCOUNT]: { data: { contactDeleteAccount: true } },
  [CUSTOMER_DELETE]: { data: { customerDelete: true } },
  [CUSTOMER_DELETE_ACCOUNT]: { data: { customerDeleteAccount: true } },
}

function setup(answers = {}) {
  const calls = []
  const warnings = []
  const call =
    (key) =>
    async (query, variables) => {
      calls.push({ key, query, variables })
      const answer = answers[query] ?? DEFAULTS[query]
      if (answer instanceof Error) throw answer
      return answer ?? { data: null }
    }
  const deps = {
    editor: call('editor'),
    storefront: (bearer) => call(bearer ? `storefront+${bearer}` : 'storefront'),
    languages: ['en', 'nl'],
    warn: (m) => warnings.push(m),
  }
  const steps = () => calls.map((c) => [c.key, c.query])
  return { calls, warnings, deps, steps }
}

const PERSON = { email: 'new@example.com', firstName: 'New', lastName: 'User', password: 'secret-pw' }
const ADDRESS = { street: 'Main', number: '1', postalCode: '1000AA', city: 'Amsterdam', country: 'nl' }
const contactBody = (input = {}, extra = {}) => ({
  userType: 'Contact',
  input: { ...PERSON, companyName: 'Acme', ...input },
  preferredLanguage: 'EN',
  ...extra,
})

test('a contact: company, contact and addresses with the order-editor key, then mail and sign-in', async () => {
  const s = setup()
  const res = await register(contactBody({ ...ADDRESS, sameDeliveryAsBilling: true }), s.deps)

  assert.deepEqual(res, { status: 200, body: { ok: true, signedIn: true }, session: LOGIN_SESSION })
  assert.deepEqual(s.steps(), [
    ['editor', COMPANY_CREATE],
    ['editor', CONTACT_REGISTER],
    ['editor', COMPANY_ADDRESS_CREATE],
    ['editor', COMPANY_ADDRESS_CREATE],
    ['storefront+REG-AT', CONTACT_WELCOME],
    ['storefront', LOGIN],
  ])
  const contact = s.calls[1].variables.input
  assert.equal(contact.parentId, 11)
  assert.equal(contact.primaryLanguage, 'EN')
  const [invoice, delivery] = [s.calls[2], s.calls[3]].map((c) => c.variables.input)
  assert.equal(invoice.type, 'invoice')
  assert.equal(invoice.country, 'NL')
  assert.equal(invoice.companyId, 11)
  assert.deepEqual({ ...delivery, type: 'invoice' }, invoice)
})

test('only the allowlisted fields reach the company: nothing ties it to an existing one', async () => {
  const s = setup()
  await register(contactBody({ debtorId: 'D1', parentId: 5, vatNumber: 'NL1', notes: 'x' }), s.deps)
  assert.deepEqual(s.calls[0].variables.input, { name: 'Acme', taxNumber: 'NL1', email: 'new@example.com' })
  assert.equal((s.calls[1].variables.input).parentId, 11)
})

test('a customer registers with the storefront key and adds the addresses as the new customer', async () => {
  const s = setup()
  const res = await register(
    { userType: 'Customer', input: { ...PERSON, ...ADDRESS, deliveryStreet: 'Side', deliveryPostalCode: '2000BB', deliveryCity: 'Utrecht' } },
    s.deps,
  )
  assert.deepEqual(res.body, { ok: true, signedIn: true })
  assert.deepEqual(s.steps(), [
    ['storefront', CUSTOMER_REGISTER],
    ['storefront+REG-AT', CUSTOMER_ADDRESS_CREATE],
    ['storefront+REG-AT', CUSTOMER_ADDRESS_CREATE],
    ['storefront+REG-AT', CUSTOMER_WELCOME],
    ['storefront', LOGIN],
  ])
  const delivery = s.calls[2].variables.input
  assert.equal(delivery.street, 'Side')
  assert.equal(delivery.country, 'NL')
  assert.equal(delivery.customerId, 31)
})

test('a failed address undoes the contact and the company, so a retry can use the same email', async () => {
  const s = setup({ [COMPANY_ADDRESS_CREATE]: { data: null, errors: [{ message: 'Forbidden resource' }] } })
  const res = await register(contactBody(ADDRESS), s.deps)

  assert.deepEqual(res, { status: 502, body: { error: 'Registration failed' } })
  // The login first: deleting only the contact leaves the email taken.
  assert.deepEqual(s.steps().slice(-3), [
    ['editor', CONTACT_DELETE_ACCOUNT],
    ['editor', CONTACT_DELETE],
    ['editor', COMPANY_DELETE],
  ])
  assert.deepEqual(s.calls.slice(-3).map((c) => c.variables), [{ id: 21 }, { id: 21 }, { id: 11 }])
  assert.ok(!s.steps().some(([, q]) => q === LOGIN || q === CONTACT_WELCOME || q === COMPANY_CONTACTS))
})

test('a contact created without its id reaching us is found in the new company and undone', async () => {
  for (const answer of [new Error('timeout'), { data: { contactRegister: null }, errors: [{ message: 'x' }] }]) {
    const s = setup({
      [CONTACT_REGISTER]: answer,
      [COMPANY_CONTACTS]: { data: { company: { contacts: { items: [{ contactId: 22 }] } } } },
    })
    await register(contactBody(), s.deps)
    assert.deepEqual(s.steps().slice(2), [
      ['editor', COMPANY_CONTACTS],
      ['editor', CONTACT_DELETE_ACCOUNT],
      ['editor', CONTACT_DELETE],
      ['editor', COMPANY_DELETE],
    ])
    assert.deepEqual(s.calls.slice(2).map((c) => c.variables), [{ id: 11 }, { id: 22 }, { id: 22 }, { id: 11 }])
  }
})

test("a failed customer address deletes the customer's login and the customer", async () => {
  const s = setup({ [CUSTOMER_ADDRESS_CREATE]: new Error('upstream 500') })
  await register({ userType: 'Customer', input: { ...PERSON, ...ADDRESS } }, s.deps)
  assert.deepEqual(s.steps().slice(-2), [
    ['editor', CUSTOMER_DELETE_ACCOUNT],
    ['editor', CUSTOMER_DELETE],
  ])
  assert.deepEqual(s.calls.at(-1).variables, { id: 31 })
  assert.deepEqual(s.warnings, ['register: customer registration failed at invoice address'])
})

test('without the order-editor key a customer registers and a contact is refused', async () => {
  const customer = setup()
  delete customer.deps.editor
  const res = await register({ userType: 'Customer', input: PERSON }, customer.deps)
  assert.deepEqual(res.body, { ok: true, signedIn: true })

  const failing = setup({ [CUSTOMER_ADDRESS_CREATE]: new Error('upstream 500') })
  delete failing.deps.editor
  await register({ userType: 'Customer', input: { ...PERSON, ...ADDRESS } }, failing.deps)
  assert.ok(failing.warnings.includes('register: could not undo customer account 31'))
  assert.ok(failing.warnings.includes('register: could not undo customer 31'))

  const contact = setup()
  delete contact.deps.editor
  assert.deepEqual(await register(contactBody(), contact.deps), { status: 503, body: { error: 'Registration is not available' } })
  assert.equal(contact.calls.length, 0)
})

test('only a registration that can go ahead counts against the limits', async () => {
  let hits = 0
  const limited = (wait) => () => (hits++, wait)
  const s = setup()
  assert.equal((await register(contactBody({ email: 'junk' }), { ...s.deps, limited: limited(0) })).status, 400)
  assert.equal((await register(contactBody(), { ...s.deps, editor: undefined, limited: limited(0) })).status, 503)
  assert.equal(hits, 0)

  const res = await register(contactBody(), { ...s.deps, limited: limited(60) })
  assert.deepEqual(res, { status: 429, body: { error: 'Too many registrations, try again later' }, retryAfter: 60 })
  assert.equal(hits, 1)
  assert.equal(s.calls.length, 0)
})

test('a refused contact shows the API answer and removes the new company', async () => {
  const s = setup({ [CONTACT_REGISTER]: { data: null, errors: [{ message: 'Email already exists' }] } })
  const res = await register(contactBody(), s.deps)

  assert.deepEqual(res, { status: 422, body: { error: 'Email already exists' } })
  assert.deepEqual(s.steps().at(-1), ['editor', COMPANY_DELETE])
})

test('what cannot be undone is logged by id, never by address', async () => {
  const s = setup({
    [COMPANY_ADDRESS_CREATE]: new Error('upstream 500'),
    [COMPANY_DELETE]: { data: { companyDelete: false } },
  })
  await register(contactBody(ADDRESS), s.deps)
  assert.ok(s.warnings.includes('register: could not undo company 11'))
  assert.ok(s.warnings.every((w) => !w.includes('@')))
})

test('without a password or auto-login nobody is signed in', async () => {
  for (const body of [contactBody({ password: '' }), contactBody({}, { autoLogin: false })]) {
    const s = setup()
    const res = await register(body, s.deps)
    assert.deepEqual(res, { status: 200, body: { ok: true, signedIn: false } })
    assert.ok(!s.steps().some(([, q]) => q === LOGIN))
  }
})

test('an account the API will not sign in yet stays registered', async () => {
  const s = setup({ [LOGIN]: { data: null, errors: [{ message: 'Account not approved' }] } })
  const res = await register(contactBody(), s.deps)
  assert.deepEqual(res, { status: 200, body: { ok: true, signedIn: false } })
  assert.ok(!s.steps().some(([, q]) => q === COMPANY_DELETE))
})

test('the welcome mail is optional and its failure keeps the account', async () => {
  const off = setup()
  await register(contactBody({}, { sendWelcomeEmail: false }), off.deps)
  assert.ok(!off.steps().some(([, q]) => q === CONTACT_WELCOME))

  const failing = setup({ [CONTACT_WELCOME]: new Error('timeout') })
  const res = await register(contactBody(), failing.deps)
  assert.deepEqual(res.body, { ok: true, signedIn: true })
  assert.deepEqual(failing.warnings, ['register: welcome mail for contact 21 not sent'])
})

test('the language is a shop locale, else the first one', async () => {
  const s = setup()
  await register(contactBody({}, { preferredLanguage: 'xx' }), s.deps)
  assert.equal((s.calls[1].variables.input).primaryLanguage, 'EN')
})

test('bad input is refused before anything is created', async () => {
  const cases = [
    [null, 'userType must be Contact or Customer'],
    [{ userType: 'Admin', input: PERSON }, 'userType must be Contact or Customer'],
    [contactBody({ companyName: ' ' }), 'companyName is required'],
    [contactBody({ email: 'not-an-email' }), 'A valid email address is required'],
    [contactBody({ gender: 'X' }), 'gender is invalid'],
    [contactBody({ firstName: 'x'.repeat(256) }), 'firstName is too long'],
    [contactBody({ lastName: 42 }), 'lastName must be text'],
    [contactBody({ ...ADDRESS, country: 'Netherlands' }), 'country must be a country code'],
    [contactBody({ password: 'x'.repeat(129) }), 'password is invalid'],
  ]
  for (const [body, error] of cases) {
    const s = setup()
    assert.deepEqual(await register(body, s.deps), { status: 400, body: { error } }, error)
    assert.equal(s.calls.length, 0)
  }
})

test('registrations are limited per IP and in total', () => {
  const perIp = createRateLimiter()
  const total = createRateLimiter()
  for (let i = 0; i < 5; i++) assert.equal(registrationLimited('1.1.1.1', { perIp, total }), 0)
  assert.ok(registrationLimited('1.1.1.1', { perIp, total }) > 0)
  for (let i = 0; i < 25; i++) assert.equal(registrationLimited(`2.2.2.${i}`, { perIp, total }), 0)
  assert.ok(registrationLimited('3.3.3.3', { perIp, total }) > 0, 'total cap')
})

test('registration limits come from the environment: a whole number, 0 for none, else the default', () => {
  assert.deepEqual(hourlyLimit(undefined, 30), { limit: 30, windowMs: 3_600_000 })
  assert.equal(hourlyLimit(' 200 ', 30).limit, 200)
  assert.equal(hourlyLimit('0', 30).limit, Number.MAX_SAFE_INTEGER)
  for (const bad of ['-1', '1.5', 'many', '9999999']) assert.equal(hourlyLimit(bad, 30).limit, 30, bad)
  const limits = registrationLimits({ REGISTRATION_LIMIT_PER_IP: '2', REGISTRATION_LIMIT_TOTAL: '0' })
  const perIp = createRateLimiter()
  const total = createRateLimiter()
  assert.equal(registrationLimited('4.4.4.4', { perIp, total, limits }), 0)
  assert.equal(registrationLimited('4.4.4.4', { perIp, total, limits }), 0)
  assert.ok(registrationLimited('4.4.4.4', { perIp, total, limits }) > 0, 'per-IP limit from the environment')
})
