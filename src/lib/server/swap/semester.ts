import { LATEST_SEMESTER_SQL } from "@/lib/server/db/queries"
import { HOUR_MS, SWAP_TIMING } from "@/lib/swap/config"
import { swapPhase, swapWindow, type SwapWindow } from "@/lib/swap/phase"

/** The phase, except that `pnpm dev` can post and match before it opens. */
export function currentPhase(window: SwapWindow | null, now: number) {
  const phase = swapPhase(window, now)
  return phase === "closed" && window && import.meta.env.MODE === "development"
    ? "early"
    : phase
}

/** The semester swaps are for (the newest one published) and where it is. */
export async function currentSwap(data: D1Database | undefined, now: number) {
  const row = await data?.prepare(LATEST_SEMESTER_SQL).first<{ sem: string }>()
  const sem = row?.sem ?? null
  const window = sem ? swapWindow(sem) : null
  return { sem, window, phase: currentPhase(window, now) }
}

export type CurrentSwap = Awaited<ReturnType<typeof currentSwap>>

/**
 * Auto accept counts for a student whose `active_at` (0 when NULL) is after
 * this. The start of add/drop counts as activity, so it never pauses before
 * then.
 */
export function idleCutoff(addDropAt: number, now: number) {
  const cutoff = now - SWAP_TIMING.autoAcceptIdleHours * HOUR_MS
  return addDropAt > cutoff ? -1 : cutoff
}

export const isMissingTable = (error: unknown) =>
  String(error).includes("no such table")
