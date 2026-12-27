/** Keeps the last answer for `ms`, so reloading /cmd does not ask again. */
export function cached<T>(ms: number, load: () => Promise<T>) {
  let last: { at: number; value: T } | null = null
  return async (): Promise<T> => {
    const now = Date.now()
    if (last && now >= last.at && now - last.at < ms) return last.value
    const value = await load()
    last = { at: now, value }
    return value
  }
}
