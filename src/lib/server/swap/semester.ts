import { LATEST_SEMESTER_SQL } from "@/lib/server/db/queries"
import { AUTO_ACCEPT_IDLE_MS } from "@/lib/swap/config"
import { swapPhase, swapWindow, type SwapWindow } from "@/lib/swap/phase"

/** The phase, except that `pnpm dev` can post before the window opens. */
export function currentPhase(window: SwapWindow | null, now: number) {
  const phase = swapPhase(window, now)
  return phase === "closed" && window && import.meta.env.MODE === "development"
    ? "posting"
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
 * this. Matching opening counts as activity, so posting days early does not
 * pause it on the first day.
 */
export function idleCutoff(matchingOpensAt: number, now: number) {
  const cutoff = now - AUTO_ACCEPT_IDLE_MS
  return matchingOpensAt > cutoff ? -1 : cutoff
}

export const isMissingTable = (error: unknown) =>
  String(error).includes("no such table")
