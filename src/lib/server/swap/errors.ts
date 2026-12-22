/** A failure whose message is a sentence the page can show as is. */
export class SwapHttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

/** The result, or a 409 with `message` when a UNIQUE index refuses it. */
export async function orConflict<T>(work: Promise<T>, message: string) {
  try {
    return await work
  } catch (error) {
    if (String(error).includes("UNIQUE constraint failed"))
      throw new SwapHttpError(409, message)
    throw error
  }
}
