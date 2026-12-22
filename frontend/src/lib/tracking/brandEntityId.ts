/**
 * Stable numeric `entity_id` for a brand name (FNV-1a 32-bit, never 0), so brand views don't share one row.
 * Case-folded: the manufacturers filter ignores case, so "Bosch" and "bosch" are one list.
 */
export function brandEntityId(name: string): number {
  const key = name.toLowerCase()
  let hash = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0) || 1
}
