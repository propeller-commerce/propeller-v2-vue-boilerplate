import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createViolationLog, parseCspReports } from './cspReport.js'

test('a report-uri body is reduced to directive, origin and path: no query string', () => {
  const [v] = parseCspReports({
    'csp-report': {
      'document-uri': 'https://shop.example/account/orders?token=secret',
      'violated-directive': 'script-src-elem',
      'effective-directive': 'script-src-elem',
      'blocked-uri': 'https://evil.example/x.js?id=1',
      disposition: 'report',
    },
  })
  assert.deepEqual(v, { directive: 'script-src-elem', blocked: 'https://evil.example', page: '/account/orders', disposition: 'report' })
})

test('Reporting API bodies: only csp-violation entries, at most 20', () => {
  const entry = (i) => ({
    type: 'csp-violation',
    body: { documentURL: `https://shop.example/p/${i}`, effectiveDirective: 'script-src-elem', blockedURL: 'inline', disposition: 'enforce' },
  })
  const list = parseCspReports([{ type: 'deprecation', body: {} }, ...Array.from({ length: 30 }, (_, i) => entry(i))])
  assert.equal(list.length, 19)
  assert.deepEqual(list[0], { directive: 'script-src-elem', blocked: 'inline', page: '/p/0', disposition: 'enforce' })
})

test('anything else is ignored', () => {
  for (const body of [null, 'x', {}, { 'csp-report': 'x' }, [1, 2]]) assert.deepEqual(parseCspReports(body), [])
})

test('CR/LF and other control characters never reach the log line', () => {
  const [v] = parseCspReports({
    'csp-report': {
      'document-uri': 'https://shop.example/a\r\nb',
      'effective-directive': 'script-src\n[csp] blocked x',
      'blocked-uri': `inline\r\n[csp] fake${String.fromCharCode(0x2028)}`,
      disposition: 'report\n',
    },
  })
  assert.deepEqual(v, { directive: '?', blocked: 'inline??[csp] fake?', page: '/ab', disposition: '?' })
  const [w] = parseCspReports([
    { type: 'csp-violation', body: { effectiveDirective: 'img-src extra', blockedURL: 'eval\n', documentURL: 'x' } },
  ])
  assert.deepEqual(w, { directive: 'img-src', blocked: 'eval?', page: 'unknown', disposition: 'enforce' })
})

test('each kind of violation is logged once per window, whatever the page', () => {
  const lines = []
  let t = 0
  const log = createViolationLog((l) => lines.push(l), 2, 1000, () => t)
  const v = { directive: 'script-src-elem', blocked: 'inline', page: '/', disposition: 'enforce' }
  assert.equal(log(v), true)
  assert.equal(log(v), false)
  assert.equal(log({ ...v, page: '/a' }), false)
  assert.equal(log({ ...v, blocked: 'eval', page: '/a' }), true)
  // Past the cap: counted, not logged, and reported when the window rolls over.
  assert.equal(log({ ...v, blocked: 'https://x.example' }), false)
  assert.equal(log({ ...v, blocked: 'https://y.example' }), false)
  t = 1000
  assert.equal(log(v), true)
  assert.deepEqual(lines, [
    '[csp] blocked script-src-elem inline on /',
    '[csp] blocked script-src-elem eval on /a',
    '[csp] 2 violation reports over the cap not logged in the previous window',
    '[csp] blocked script-src-elem inline on /',
  ])
})
