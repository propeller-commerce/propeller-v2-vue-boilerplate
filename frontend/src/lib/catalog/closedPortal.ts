/** Pages a closed shop shows to anyone: logging in, registering, resetting a password, magic links. */
const PUBLIC_PATHS = ['/login', '/register', '/forgot-password', '/reset-password', '/magic-login']

/** Parse `VITE_PORTAL_PUBLIC_PATHS` (comma-separated paths) into clean absolute paths. */
export function parsePublicPaths(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((p) => p.trim().replace(/\/+$/, ''))
    .filter((p) => p.startsWith('/') && p.length > 1)
}

/** Whether an unprefixed path is public in a closed shop: a listed path or anything below it. */
export function isPublicPath(path: string, extra: readonly string[]): boolean {
  // A route path arrives percent-encoded (/%C3%BCber); the configured paths are written as text (/über).
  let decoded = path
  try {
    decoded = decodeURI(path)
  } catch {
    // Malformed escapes: compare as is.
  }
  return [...PUBLIC_PATHS, ...extra].some((p) => decoded === p || decoded.startsWith(p + '/'))
}

/**
 * Whether a failed viewer lookup left the viewer unknown (network, upstream 5xx) rather than
 * rejected: upstream answers a token it refuses with HTTP 401 or an UNAUTHENTICATED error.
 */
export function viewerLookupFailed(error: unknown): boolean {
  // The SDK wraps it: "GraphQL request failed: HTTP 401 Unauthorized: ...".
  if (/\bHTTP 401\b/.test(String((error as { message?: unknown } | null)?.message ?? ''))) return false
  const errors = (error as { errors?: { extensions?: { code?: unknown } }[] } | null)?.errors
  return !(Array.isArray(errors) && errors.length > 0 && errors.every((e) => e?.extensions?.code === 'UNAUTHENTICATED'))
}

/** The user when it is a Contact or Customer, else null: a forged or expired token resolves to the bare `User`, a guest. */
export function signedInUser<T>(user: T | null | undefined): T | null {
  return !!user && typeof user === 'object' && ('contactId' in user || 'customerId' in user) ? user : null
}

/** Whether a closed shop sends this route to the login page: not signed in and not a public page. */
export function closedPortalBlocks(
  path: string,
  urlLang: string | undefined,
  signedIn: boolean,
  extra: readonly string[],
): boolean {
  if (signedIn) return false
  return !isPublicPath(urlLang ? path.slice(3) || '/' : path, extra)
}

/** The infra the SSR menu is built with: anonymous, or in a closed shop the signed-in viewer's (null: the client fetches). */
export function menuInfraFor<T extends { user: unknown }>(
  portalMode: string,
  viewerInfra: T | null,
  anonymous: () => T,
): T | null {
  if (portalMode !== 'closed') return anonymous()
  return signedInUser(viewerInfra?.user) ? viewerInfra : null
}
