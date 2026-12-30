import { CURRENT_SEM } from "@/lib/semester-terms"
import { HOUR_MS, SWAP_TIMING } from "@/lib/swap/config"
import { swapPhase, swapWindow, type SwapWindow } from "@/lib/swap/phase"

/** The phase, except that `pnpm dev` can post and match before it opens. */
export function currentPhase(window: SwapWindow | null, now: number) {
  const phase = swapPhase(window, now)
  return phase === "closed" && window && import.meta.env.MODE === "development"
    ? "early"
    : phase
}

/** The semester swaps are for, which is the site's own, and where it is. */
export function currentSwap(now: number) {
  const window = swapWindow(CURRENT_SEM)
  return { sem: CURRENT_SEM, window, phase: currentPhase(window, now) }
}

export type CurrentSwap = ReturnType<typeof currentSwap>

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
