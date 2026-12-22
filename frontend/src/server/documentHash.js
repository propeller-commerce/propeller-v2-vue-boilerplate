import { createHash } from 'node:crypto'
import { print } from 'graphql'

/** sha256 of the normalized (printed) document. */
export function documentHash(doc) {
  return createHash('sha256').update(print(doc)).digest('hex')
}
