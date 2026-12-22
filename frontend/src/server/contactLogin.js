import { randomBytes } from 'node:crypto'

/**
 * An authorization manager gives a company contact a webshop login, or removes one (PWP-1106).
 * Same contract as the Next and Nuxt apps' equivalents - keep the three in step.
 *
 * The mutations run only under the order-editor key, so everything is checked here first: the
 * verified viewer manages `companyId`, the contact belongs to that company, it isn't the
 * manager's own row, and every company the contact belongs to is one the viewer manages (a
 * login is global: a manager of A must not lock out, or let in, a contact who is also in B).
 * Only `contactId` is selected from contactCreateAccount: its response also carries a session
 * for the contact, which must never reach the manager's browser.
 */

// ponytail: the first 100 companies of a contact, as in VIEWER_QUERY.
export const CONTACT_QUERY = `query contactLoginTarget($id: Int!) {
  contact(id: $id) {
    contactId
    email
    login
    primaryLanguage
    company { companyId }
    companies(input: { page: 1, offset: 100 }) { items { companyId } }
  }
}`
export const CREATE_MUTATION = `mutation contactLoginCreate($id: Int!, $input: CreateAccountInput) {
  contactCreateAccount(id: $id, input: $input) { contact { ... on Contact { contactId } } }
}`
export const DELETE_MUTATION = `mutation contactLoginDelete($id: Int!) { contactDeleteAccount(id: $id) }`
export const MAIL_MUTATION = `mutation contactLoginMail($input: PasswordRecoveryLinkInput!) {
  triggerPasswordSendResetEmailEvent(input: $input)
}`

const toId = (raw) => (Number.isSafeInteger(raw) && raw > 0 ? raw : null)
const fail = (status, error) => ({ status, body: { error } })

/** Every company the contact belongs to: its default company and its companies list. */
const companiesOf = (contact) =>
  [contact.company?.companyId, ...(contact.companies?.items ?? []).map((c) => c?.companyId)].filter(
    (id) => id !== undefined && id !== null,
  )

const hasLogin = (contact) => typeof contact?.login === 'string' && contact.login !== ''

/**
 * @param {'create' | 'delete'} action
 * @param {unknown} body `{ companyId, contactId, language? }`
 * @param {{
 *   viewer: { type: string, userId: number, managerOf?: number[] } | null,
 *   editor: (query: string, variables: object) => Promise<{ data?: any, errors?: unknown[] }>,
 *   storefront: (query: string, variables: object) => Promise<{ data?: any, errors?: unknown[] }>,
 *   languages: readonly string[],
 *   password?: () => string,
 *   warn?: (message: string) => void,
 * }} deps `viewer`: a fresh (uncached) lookup, so a demoted manager can't act on an old answer.
 *   `editor`: order-editor key, no Bearer (the only key the backend accepts for these mutations).
 *   `storefront`: sends the set-password mail, as the forgot-password page does. Both throw on a
 *   transport failure or a non-2xx answer. `languages`: the shop's locales, lowercase.
 * @returns {Promise<{ status: number, body: { ok: true, mailSent?: boolean } | { error: string } }>}
 */
export async function contactLogin(action, body, deps) {
  const warn = deps.warn ?? console.warn
  const input = body && typeof body === 'object' ? body : {}
  const companyId = toId(input.companyId)
  const contactId = toId(input.contactId)
  if (!companyId || !contactId) return fail(400, 'companyId and contactId are required')

  const viewer = deps.viewer
  if (!viewer) return fail(401, 'login required')
  const managerOf = viewer.type === 'Contact' ? (viewer.managerOf ?? []) : []
  if (!managerOf.includes(companyId)) return fail(403, 'forbidden')
  // A manager never changes their own login here.
  if (viewer.userId === contactId) return fail(403, 'forbidden')

  /** The contact, null when it doesn't exist. Throws on any other upstream failure. */
  const readContact = async () => {
    const res = await deps.editor(CONTACT_QUERY, { id: contactId })
    const contact = res.data?.contact ?? null
    if (contact) return contact
    const codes = (res.errors ?? []).map((e) => e?.extensions?.code)
    if (codes.length && codes.every((c) => c === 'CONTACT_NOT_FOUND_ERROR')) return null
    throw new Error(`contact read failed: ${codes.join(',') || 'no data'}`)
  }

  let contact
  try {
    contact = await readContact()
  } catch (e) {
    // A key without the right to read contacts must not look like "not found". No PII in the log (#15).
    warn(`contact login: ${e instanceof Error ? e.message : 'contact read failed'}`)
    return fail(502, 'upstream error')
  }
  const companies = contact ? companiesOf(contact) : []
  // Another company's contact gets the same answer as a missing one.
  if (!contact || !companies.includes(companyId)) return fail(404, 'contact not found')
  if (!companies.every((id) => managerOf.includes(id))) {
    return fail(403, 'contact also belongs to a company you do not manage')
  }

  if (action === 'delete') {
    if (!hasLogin(contact)) return fail(409, 'contact has no login')
    try {
      const res = await deps.editor(DELETE_MUTATION, { id: contactId })
      if (res.data?.contactDeleteAccount !== true) return fail(502, 'upstream error')
    } catch {
      return fail(502, 'upstream error')
    }
    return { status: 200, body: { ok: true } }
  }

  if (hasLogin(contact)) return fail(409, 'contact already has a login')
  const email = typeof contact.email === 'string' ? contact.email.trim() : ''
  if (!email) return fail(422, 'contact has no email address')

  const password = (deps.password ?? (() => randomBytes(24).toString('base64url')))()
  let created = false
  try {
    const res = await deps.editor(CREATE_MUTATION, { id: contactId, input: { password } })
    created = res.data?.contactCreateAccount?.contact?.contactId === contactId
  } catch {
    created = false
  }
  // The answer can be lost after the account was made (a timeout, a partial error). Look again,
  // or the contact keeps a login nobody knows the password of, and a retry only gets a 409.
  if (!created) {
    try {
      created = hasLogin(await readContact())
    } catch {
      created = false
    }
    if (!created) return fail(502, 'upstream error')
  }

  // The login exists now: a failed mail doesn't undo it. The contact can still use "forgot password".
  const languages = deps.languages ?? []
  const primary = typeof contact.primaryLanguage === 'string' ? contact.primaryLanguage.toLowerCase() : ''
  const requested = typeof input.language === 'string' ? input.language.toLowerCase() : ''
  const language = languages.includes(primary) ? primary : languages.includes(requested) ? requested : ''
  let mailSent = false
  try {
    const res = await deps.storefront(MAIL_MUTATION, { input: { email, ...(language ? { language } : {}) } })
    mailSent = res.data?.triggerPasswordSendResetEmailEvent === true
  } catch {
    mailSent = false
  }
  // No address in the log (#15).
  if (!mailSent) warn(`contact login: set-password mail for contact ${contactId} not sent`)
  return { status: 200, body: { ok: true, mailSent } }
}
