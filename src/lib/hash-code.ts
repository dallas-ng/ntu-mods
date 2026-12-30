/** FNV-1a 32-bit unsigned hash for deterministic bucketing and cache keys. */
export function hashCode(code: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < code.length; i++) {
    h ^= code.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}
