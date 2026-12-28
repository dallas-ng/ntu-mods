/** The migration that adds the table has not been applied yet. */
export const noTable = (error: unknown): boolean =>
  (error instanceof Error ? error.message : String(error)).includes(
    "no such table"
  )
