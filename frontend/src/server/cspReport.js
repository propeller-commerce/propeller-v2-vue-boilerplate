/**
 * CSP violation reports (PWP-1153), as browsers send them to /api/csp-report: the classic
 * `report-uri` body (`application/csp-report`) and the Reporting API (`application/reports+json`).
 * Same contract as the Next and Nuxt apps' equivalents. Each is reduced to directive, blocked source and page path: no query strings (they can carry
 * tokens or personal data), a URL is cut to its origin, and nothing reaches the log with a control character.
 */

/** `{ directive, blocked, page, disposition }`: blocked is an origin or a keyword (`inline`, `eval`), page a path. */

const text = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '')
/** Control characters (CR/LF …) become `?`, so a report can't forge log lines. */
const printable = (s) => s.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, '?')
/** Directive and disposition are keywords: anything else is logged as `?`. */
const keyword = (s) => (/^[a-z0-9-]+$/.test(s) ? s : '?')

function origin(raw) {
  if (!raw) return 'unknown'
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : url.protocol.replace(':', '')
  } catch {
    // `inline`, `eval`, `self` …: keywords, not URLs.
    return raw.slice(0, 40)
  }
}

function path(raw) {
  try {
    return new URL(raw).pathname.slice(0, 200)
  } catch {
    return 'unknown'
  }
}

function violation(r, keys) {
  const directive = keys.directive.map((k) => text(r[k], 80)).find(Boolean) ?? ''
  return {
    directive: directive ? keyword(directive.split(' ')[0]) : 'unknown',
    blocked: printable(origin(text(r[keys.blocked], 2000))),
    page: printable(path(text(r[keys.page], 2000))),
    disposition: keyword(text(r[keys.disposition], 20) || 'enforce'),
  }
}

/** The violations in a report body, or [] for anything else. At most 20 per request. */
export function parseCspReports(body) {
  if (Array.isArray(body)) {
    return body
      .slice(0, 20)
      .filter((r) => r && typeof r === 'object' && r.type === 'csp-violation')
      .map((r) => r.body)
      .filter((b) => !!b && typeof b === 'object')
      .map((b) =>
        violation(b, { directive: ['effectiveDirective'], blocked: 'blockedURL', page: 'documentURL', disposition: 'disposition' }),
      )
  }
  const r = body?.['csp-report']
  if (!r || typeof r !== 'object') return []
  return [
    violation(r, {
      directive: ['effective-directive', 'violated-directive'],
      blocked: 'blocked-uri',
      page: 'document-uri',
      disposition: 'disposition',
    }),
  ]
}

/**
 * Logs each kind of violation (directive, blocked source, disposition; not the page) once per
 * window, an hour by default: a page view can fire dozens. Past `max` kinds in a window it counts
 * what it drops and logs that count with the first report of the next window, so a flood of
 * reports can't silence the log.
 */
export function createViolationLog(log, max = 500, windowMs = 3_600_000, now = Date.now) {
  let seen = new Set()
  let dropped = 0
  let windowStart = now()
  return (v) => {
    if (now() - windowStart >= windowMs) {
      if (dropped) log(`[csp] ${dropped} violation reports over the cap not logged in the previous window`)
      seen = new Set()
      dropped = 0
      windowStart = now()
    }
    const key = `${v.disposition} ${v.directive} ${v.blocked}`
    if (seen.has(key)) return false
    if (seen.size >= max) {
      dropped++
      return false
    }
    seen.add(key)
    log(`[csp] ${v.disposition === 'report' ? 'would block' : 'blocked'} ${v.directive} ${v.blocked} on ${v.page}`)
    return true
  }
}
