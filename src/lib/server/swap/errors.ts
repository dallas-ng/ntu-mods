/** A failure whose message is a sentence the page can show as is. */
export class SwapHttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}
