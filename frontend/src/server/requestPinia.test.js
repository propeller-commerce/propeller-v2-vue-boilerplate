import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// One Node process renders every visitor's page. After an `await`, a store resolved without a Pinia is
// the store of whichever request ran last, so a contact's account landed in a guest's page (PWP-1163).
for (const file of ['../entry-server.ts', '../router/ssrPrefetch.ts']) {
  test(`${file} resolves every store against the request's own Pinia`, () => {
    const code = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    const calls = code.match(/\buse\w+Store\([^)]*\)/g) ?? []
    assert.ok(calls.length > 0)
    assert.deepEqual(calls.filter((c) => !/\((ctx\.)?pinia\)$/.test(c)), [])
  })
}
