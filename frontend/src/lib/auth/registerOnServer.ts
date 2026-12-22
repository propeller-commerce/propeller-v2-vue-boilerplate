import { UserService, type Contact, type Customer, type ViewerVariables } from '@propeller-commerce/propeller-sdk-v2'
import type { RegisterSubmitRequest } from '@propeller-commerce/propeller-v2-vue-ui'
import { graphqlClient } from '@/lib/api'
import { configuration } from '@/lib/config'

/**
 * RegisterForm `onRegisterSubmit`: one POST to /api/register, which registers server-side and sets the
 * session cookies. Resolves to the signed-in viewer (as the auth store loads it), or null when the
 * account is not signed in; throws the route's message on failure. Signed in but the viewer can't be
 * read: loads `accountHref` (the account exists and the cookies are set) and never settles.
 */
export async function registerOnServer(request: RegisterSubmitRequest, accountHref: string): Promise<Contact | Customer | null> {
  const res = await fetch('/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  const body = (await res.json().catch(() => ({}))) as { signedIn?: boolean; error?: unknown }
  if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Registration failed')
  if (!body.signedIn) return null

  const viewer = await new UserService(graphqlClient).getViewer({
    companyAttributesInput: { attributeDescription: { names: configuration.companyTrackAttributes } },
    customerAttributesInput: { attributeDescription: { names: configuration.customerTrackAttributes } },
    contactPAConfigInput: configuration.contactPAConfigInput,
    contactCompaniesSearchInput: configuration.contactCompaniesSearchInput,
  } as ViewerVariables).catch(() => null)
  if (!viewer) {
    // Not a failure and not "signed out" (a retry would get 409): the page is leaving.
    window.location.assign(accountHref)
    return new Promise<never>(() => {})
  }
  return JSON.parse(JSON.stringify(viewer)) as Contact | Customer
}
