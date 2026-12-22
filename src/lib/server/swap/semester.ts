import { LATEST_SEMESTER_SQL } from "@/lib/server/db/queries"
import { swapPhase, swapWindow } from "@/lib/swap/phase"

/** The semester swaps are for (the newest one published) and where it is. */
export async function currentSwap(data: D1Database | undefined, now: number) {
  const row = await data?.prepare(LATEST_SEMESTER_SQL).first<{ sem: string }>()
  const sem = row?.sem ?? null
  const window = sem ? swapWindow(sem) : null
  return { sem, window, phase: swapPhase(window, now) }
}

export type CurrentSwap = Awaited<ReturnType<typeof currentSwap>>

export const isMissingTable = (error: unknown) =>
  String(error).includes("no such table")
