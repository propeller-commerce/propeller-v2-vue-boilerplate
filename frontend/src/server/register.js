import { createRateLimiter, formLimiter } from './rateLimit.js'

/**
 * Self-registration on the server (PWP-1151): RegisterForm posts the form once to /api/register.
 * Same contract as the Next and Nuxt apps' equivalents - keep the three in step.
 *
 * A contact needs a company, its contact and its addresses: mutations a storefront key limited to
 * its role may not run, so they run here with the order-editor key, on input built from an
 * allowlist. The new account is signed in here too; the route keeps the tokens in httpOnly cookies
 * and none of them reaches the browser. A step that fails undoes the steps before it, so a retry
 * with the same email works and no half-registered company is left behind.
 *
 * deps: { editor?, storefront(bearer?), languages, limited?, warn? }. `editor` and `storefront(...)`
 * are GraphQL calls `(query, variables) => Promise<{ data, errors }>` that throw on a transport
 * failure; `editor` is absent without the order-editor key (a customer then still registers).
 * `limited()` hits the registration limits (registrationLimited) and returns the seconds to wait.
 */

export const COMPANY_CREATE = `mutation registerCompany($input: CreateCompanyInput!) {
  companyCreate(input: $input) { companyId }
}`
export const CONTACT_REGISTER = `mutation registerContact($input: RegisterContactInput!) {
  contactRegister(input: $input) { contact { ... on Contact { contactId } } session { accessToken refreshToken } }
}`
export const CUSTOMER_REGISTER = `mutation registerCustomer($input: RegisterCustomerInput!) {
  customerRegister(input: $input) { customer { ... on Customer { customerId } } session { accessToken refreshToken } }
}`
export const COMPANY_ADDRESS_CREATE = `mutation registerCompanyAddress($input: CompanyAddressCreateInput!) {
  companyAddressCreate(input: $input) { id }
}`
export const CUSTOMER_ADDRESS_CREATE = `mutation registerCustomerAddress($input: CustomerAddressCreateInput!) {
  customerAddressCreate(input: $input) { id }
}`
export const LOGIN = `mutation registerLogin($input: LoginInput!) {
  login(input: $input) { session { accessToken refreshToken } }
}`
export const CONTACT_WELCOME = `mutation registerContactWelcome($input: TriggerContactSendWelcomeEmailEventInput!) {
  triggerContactSendWelcomeEmailEvent(input: $input)
}`
export const CUSTOMER_WELCOME = `mutation registerCustomerWelcome($input: TriggerCustomerSendWelcomeEmailEventInput!) {
  triggerCustomerSendWelcomeEmailEvent(input: $input)
}`
export const COMPANY_DELETE = `mutation registerUndoCompany($id: Int!) { companyDelete(id: $id) }`
export const CONTACT_DELETE = `mutation registerUndoContact($id: Int!) { contactDelete(id: $id) }`
export const CUSTOMER_DELETE = `mutation registerUndoCustomer($id: Int!) { customerDelete(id: $id) }`
// Deleting only the record leaves the login in the auth system and the email taken: the account goes first.
export const CONTACT_DELETE_ACCOUNT = `mutation registerUndoContactAccount($id: Int!) { contactDeleteAccount(id: $id) }`
export const CUSTOMER_DELETE_ACCOUNT = `mutation registerUndoCustomerAccount($id: Int!) { customerDeleteAccount(id: $id) }`
export const COMPANY_CONTACTS = `query registerUndoContacts($id: Int!) { company(id: $id) { contacts { items { contactId } } } }`

// ── Rate limits ──────────────────────────────────────────────────────────────

/** An hourly limit from the environment: a whole number, 0 for none; anything else keeps `fallback`. */
export function hourlyLimit(value, fallback) {
  const raw = String(value ?? '').trim()
  const n = /^\d{1,6}$/.test(raw) ? Number(raw) : fallback
  return { limit: n === 0 ? Number.MAX_SAFE_INTEGER : n, windowMs: 60 * 60 * 1000 }
}

// Each registration creates an account (and a company) in Propeller: per IP and in total per hour
// (default 5 and 30). Read per call: server.js loads its .env files after the imports run.
export const registrationLimits = (env = process.env) => ({
  perIp: hourlyLimit(env.REGISTRATION_LIMIT_PER_IP, 5),
  total: hourlyLimit(env.REGISTRATION_LIMIT_TOTAL, 30),
})
// Kept apart from the per-IP buckets, so a flood of IPs can't push the total out.
const totalLimiter = createRateLimiter()

/** Seconds to wait when this IP, or registration as a whole, is over its limit; else 0. */
export function registrationLimited(ip, { perIp = formLimiter, total = totalLimiter, limits = registrationLimits() } = {}) {
  const own = perIp.hit(`register:${ip}`, limits.perIp.limit, limits.perIp.windowMs)
  if (!own.ok) return own.retryAfter
  const all = total.hit('register', limits.total.limit, limits.total.windowMs)
  return all.ok ? 0 : all.retryAfter
}

// ── Input ────────────────────────────────────────────────────────────────────

const MAX_TEXT = 255
const PERSON_FIELDS = ['firstName', 'middleName', 'lastName', 'phone']
const COMPANY_FIELDS = ['companyName', 'vatNumber', 'cocNumber']
const ADDRESS_FIELDS = ['street', 'number', 'numberExtension', 'postalCode', 'city']
const GENDERS = new Set(['M', 'F', 'U'])

class InputError extends Error {}

const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

function text(raw, field) {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'string') throw new InputError(`${field} must be text`)
  const value = raw.trim()
  if (value.length > MAX_TEXT) throw new InputError(`${field} is too long`)
  return value || undefined
}

function address(input, prefix) {
  const key = (f) => (prefix ? `${prefix}${f[0].toUpperCase()}${f.slice(1)}` : f)
  const fields = {}
  for (const f of ADDRESS_FIELDS) fields[f] = text(input[key(f)], key(f))
  const country = text(input[key('country')], key('country'))?.toUpperCase()
  if (country && !/^[A-Z]{2}$/.test(country)) throw new InputError(`${key('country')} must be a country code`)
  if (!fields.street) return undefined
  return { ...fields, country }
}

/** The registration from a request body; throws InputError with a message for the visitor. */
export function parseRegistration(body, languages) {
  const req = isRecord(body) ? body : {}
  const input = isRecord(req.input) ? req.input : {}
  const userType = req.userType
  if (userType !== 'Contact' && userType !== 'Customer') throw new InputError('userType must be Contact or Customer')

  const email = text(input.email, 'email')
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new InputError('A valid email address is required')
  }
  let password
  if (input.password !== undefined && input.password !== null && input.password !== '') {
    if (typeof input.password !== 'string' || input.password.length > 128) throw new InputError('password is invalid')
    password = input.password
  }
  const gender = text(input.gender, 'gender')
  if (gender && !GENDERS.has(gender)) throw new InputError('gender is invalid')

  const reg = {
    userType,
    email,
    password,
    gender,
    language: '',
    autoLogin: req.autoLogin !== false,
    sendWelcomeEmail: req.sendWelcomeEmail !== false,
  }
  for (const f of PERSON_FIELDS) reg[f] = text(input[f], f)
  if (userType === 'Contact') {
    for (const f of COMPANY_FIELDS) reg[f] = text(input[f], f)
    if (!reg.companyName) throw new InputError('companyName is required')
  }
  reg.invoice = address(input, '')
  if (reg.invoice) {
    reg.delivery = input.sameDeliveryAsBilling === true ? { ...reg.invoice } : address(input, 'delivery')
  }

  const lang = typeof req.preferredLanguage === 'string' ? req.preferredLanguage.toLowerCase() : ''
  reg.language = (languages.includes(lang) ? lang : (languages[0] ?? 'nl')).toUpperCase()
  return reg
}

// ── Steps ────────────────────────────────────────────────────────────────────

/** A step that failed upstream; `visitorMessage` is safe to show (the API's own answer to the input). */
class StepError extends Error {
  constructor(step, visitorMessage) {
    super(step)
    this.step = step
    this.visitorMessage = visitorMessage
  }
}

function firstErrorMessage(errors) {
  const message = errors?.[0]?.message
  return typeof message === 'string' && message ? message.slice(0, 200) : undefined
}

/** Runs one call; returns `pick(data)` or throws StepError (with the API's message when `showError`). */
async function run(step, call, query, variables, pick, showError = false) {
  let res
  try {
    res = await call(query, variables)
  } catch {
    throw new StepError(step)
  }
  const value = res?.data ? pick(res.data) : undefined
  if (value === undefined || value === null) throw new StepError(step, showError ? firstErrorMessage(res?.errors) : undefined)
  return value
}

const positiveId = (raw) => (Number.isSafeInteger(raw) && raw > 0 ? raw : undefined)

function addressInput(reg, fields, type) {
  return {
    firstName: reg.firstName,
    lastName: reg.lastName,
    ...(reg.gender && { gender: reg.gender }),
    street: fields.street,
    number: fields.number,
    numberExtension: fields.numberExtension,
    postalCode: fields.postalCode ?? '',
    city: fields.city ?? '',
    country: fields.country ?? 'NL',
    type,
    isDefault: 'Y',
  }
}

function person(reg) {
  return {
    email: reg.email,
    ...(reg.password && { password: reg.password }),
    firstName: reg.firstName,
    ...(reg.middleName && { middleName: reg.middleName }),
    lastName: reg.lastName,
    ...(reg.phone && { phone: reg.phone }),
    ...(reg.gender && { gender: reg.gender }),
    primaryLanguage: reg.language,
  }
}

function sessionOf(raw) {
  if (typeof raw?.accessToken !== 'string' || !raw.accessToken) return undefined
  return { accessToken: raw.accessToken, ...(typeof raw.refreshToken === 'string' && { refreshToken: raw.refreshToken }) }
}

const addressesOf = (reg) =>
  [
    [reg.invoice, 'invoice'],
    [reg.delivery, 'delivery'],
  ].filter(([fields]) => fields)

async function createContact(reg, deps, created) {
  created.companyId = await run(
    'company',
    deps.editor,
    COMPANY_CREATE,
    {
      input: {
        name: reg.companyName,
        ...(reg.vatNumber && { taxNumber: reg.vatNumber }),
        ...(reg.cocNumber && { cocNumber: reg.cocNumber }),
        email: reg.email,
        ...(reg.phone && { phone: reg.phone }),
      },
    },
    (d) => positiveId(d.companyCreate?.companyId),
    true,
  )
  const registered = await run(
    'contact',
    deps.editor,
    CONTACT_REGISTER,
    { input: { ...person(reg), parentId: created.companyId } },
    (d) => d.contactRegister,
    true,
  )
  created.contactId = positiveId(registered.contact?.contactId)
  if (!created.contactId) throw new StepError('contact')
  created.session = sessionOf(registered.session)

  for (const [fields, type] of addressesOf(reg)) {
    await run(
      `${type} address`,
      deps.editor,
      COMPANY_ADDRESS_CREATE,
      { input: { ...addressInput(reg, fields, type), companyId: created.companyId } },
      (d) => d.companyAddressCreate,
    )
  }
}

async function createCustomer(reg, deps, created) {
  const registered = await run(
    'customer',
    deps.storefront(),
    CUSTOMER_REGISTER,
    { input: person(reg) },
    (d) => d.customerRegister,
    true,
  )
  created.customerId = positiveId(registered.customer?.customerId)
  if (!created.customerId) throw new StepError('customer')
  created.session = sessionOf(registered.session)

  if (!reg.invoice) return
  // Customer addresses are the customer's own: created as the new customer.
  if (!created.session) throw new StepError('customer session')
  for (const [fields, type] of addressesOf(reg)) {
    await run(
      `${type} address`,
      deps.storefront(created.session.accessToken),
      CUSTOMER_ADDRESS_CREATE,
      { input: { ...addressInput(reg, fields, type), customerId: created.customerId } },
      (d) => d.customerAddressCreate,
    )
  }
}

/** The contacts of a company this request created; [] when they can't be read. */
async function companyContacts(companyId, deps) {
  try {
    const items = (await deps.editor(COMPANY_CONTACTS, { id: companyId }))?.data?.company?.contacts?.items
    return Array.isArray(items) ? items.map((c) => positiveId(c?.contactId)).filter(Boolean) : []
  } catch {
    return []
  }
}

/** Deletes what a failed registration created, newest first. Logs what it could not delete. */
async function undo(created, deps, warn) {
  // contactRegister can create the contact without its id reaching us (a timeout, or a null result
  // when a sub-field failed): then the contacts of the company this request created, and only those.
  const contactIds = created.contactId
    ? [created.contactId]
    : created.companyId
      ? await companyContacts(created.companyId, deps)
      : []
  const steps = []
  for (const id of contactIds) {
    steps.push(['contact account', CONTACT_DELETE_ACCOUNT, id, 'contactDeleteAccount'], ['contact', CONTACT_DELETE, id, 'contactDelete'])
  }
  if (created.customerId) {
    const id = created.customerId
    steps.push(['customer account', CUSTOMER_DELETE_ACCOUNT, id, 'customerDeleteAccount'], ['customer', CUSTOMER_DELETE, id, 'customerDelete'])
  }
  if (created.companyId) steps.push(['company', COMPANY_DELETE, created.companyId, 'companyDelete'])
  for (const [what, query, id, field] of steps) {
    let deleted
    try {
      deleted = (await deps.editor(query, { id }))?.data?.[field] === true
    } catch {
      deleted = false
    }
    // Ids only, no PII: an operator removes what is left.
    if (!deleted) warn(`register: could not undo ${what} ${id}`)
  }
}

// ── Registration ─────────────────────────────────────────────────────────────

/**
 * `{ status, body, session?, retryAfter? }`: `session` is set when the new account is signed in,
 * `retryAfter` (seconds) when the registration limits refused it.
 */
export async function register(body, deps) {
  const warn = deps.warn ?? console.warn
  let reg
  try {
    reg = parseRegistration(body, deps.languages)
  } catch (e) {
    if (e instanceof InputError) return { status: 400, body: { error: e.message } }
    throw e
  }
  // A contact's company, contact and addresses need the order-editor key; a customer runs on the
  // storefront key (without the editor key only its undo fails, and is logged).
  if (reg.userType === 'Contact' && !deps.editor) return { status: 503, body: { error: 'Registration is not available' } }
  // Only a registration that can go ahead counts against the limits: junk posts don't use them up.
  const retryAfter = deps.limited?.() ?? 0
  if (retryAfter) return { status: 429, body: { error: 'Too many registrations, try again later' }, retryAfter }

  const created = {}
  try {
    if (reg.userType === 'Contact') await createContact(reg, deps, created)
    else await createCustomer(reg, deps, created)
  } catch (e) {
    const step = e instanceof StepError ? e : new StepError('unknown')
    warn(`register: ${reg.userType.toLowerCase()} registration failed at ${step.step}`)
    await undo(created, deps, warn)
    return { status: step.visitorMessage ? 422 : 502, body: { error: step.visitorMessage ?? 'Registration failed' } }
  }

  // The account exists from here on: a failed mail or login doesn't undo it.
  const userId = created.contactId ?? created.customerId
  if (reg.sendWelcomeEmail) {
    const contact = reg.userType === 'Contact'
    const field = contact ? 'triggerContactSendWelcomeEmailEvent' : 'triggerCustomerSendWelcomeEmailEvent'
    let sent
    try {
      const res = await deps.storefront(created.session?.accessToken)(contact ? CONTACT_WELCOME : CUSTOMER_WELCOME, {
        input: { [contact ? 'contactId' : 'customerId']: userId, language: reg.language },
      })
      sent = res?.data?.[field] === true
    } catch {
      sent = false
    }
    if (!sent) warn(`register: welcome mail for ${reg.userType.toLowerCase()} ${userId} not sent`)
  }

  if (!reg.autoLogin || !reg.password) return { status: 200, body: { ok: true, signedIn: false } }
  let session
  try {
    const res = await deps.storefront()(LOGIN, { input: { email: reg.email, password: reg.password } })
    session = sessionOf(res?.data?.login?.session)
  } catch {
    session = undefined
  }
  // Registered, but the API won't sign the account in yet (e.g. it awaits approval): the visitor logs in later.
  if (!session) return { status: 200, body: { ok: true, signedIn: false } }
  return { status: 200, body: { ok: true, signedIn: true }, session }
}
