let round = 0

/** Makes every cached answer be asked for again. */
export const forgetCached = () => {
  round++
}

const failed = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  "error" in value &&
  Boolean(value.error)

/**
 * Keeps the last answer for `ms`, so moving around /cmd does not ask again. An
 * answer with an error in it is not kept.
 */
export function cached<T>(ms: number, load: () => Promise<T>) {
  let last: { at: number; round: number; value: T } | null = null
  return async (): Promise<T> => {
    const now = Date.now()
    const kept = last?.round === round && now >= last.at && now - last.at < ms
    if (last && kept) return last.value
    const asked = round
    const value = await load()
    last =
      failed(value) || Object.values(value ?? {}).some(failed)
        ? null
        : { at: now, round: asked, value }
    return value
  }
}
