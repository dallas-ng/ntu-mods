"use client"

import { useEffect, useRef } from "react"

import { useAllModules } from "@/hooks/use-all-modules"
import { useSeasonIndexes } from "@/hooks/use-season-indexes"
import { hasSignedInBefore, useSwapMe } from "@/hooks/use-swap-me"
import { useVacanciesSettled } from "@/hooks/use-vacancies"
import { CURRENT_SEM, parseSem } from "@/lib/semester-terms"
import { isSwapOpen } from "@/lib/swap/phase"
import type { MyRequest, SwapBoard } from "@/lib/swap/types"

import Dashboard from "./dashboard"
import { LoadError } from "./form-parts"
import GetStarted from "./get-started"
import { MySwapsSkeleton } from "./my-swaps-skeleton"
import { phaseText } from "./utils"

const MySwaps = ({
  board,
  boardFailed,
  requesting,
  target,
  onTargetShown,
  onEdit = () => {}
}: {
  board: SwapBoard | null
  boardFailed: boolean
  /** The new request dialog is open, with its own sign-in. */
  requesting: boolean
  /** The module whose request to scroll to, and what to call once done. */
  target?: string | null
  onTargetShown?: () => void
  /** Opens the dialog to change one of their requests. */
  onEdit?: (request: MyRequest) => void
}) => {
  const { me, failed, refresh } = useSwapMe()
  const { isLoading: modulesLoading } = useAllModules()
  const vacanciesSettled = useVacanciesSettled(hasSignedInBefore())
  const { year, semester: term } = parseSem(board?.semester ?? CURRENT_SEM)
  const { isLoading: classesLoading } = useSeasonIndexes(
    year,
    term,
    !!board && !!me?.signedIn && me.matches.length > 0
  )
  const step = !me
    ? "loading"
    : !me.signedIn
      ? "signed-out"
      : me.onboarded
        ? "dashboard"
        : "onboarding"
  // The step shown before this one, so focus moves on a change but not on load.
  const previous = useRef(step)
  const moved = previous.current !== step && previous.current !== "loading"
  const movedRef = useRef(false)
  if (moved && !requesting) movedRef.current = true
  useEffect(() => {
    previous.current = step
  }, [step])

  if (!me)
    return failed ? (
      <LoadError what="your swaps" onRetry={refresh} />
    ) : (
      <MySwapsSkeleton />
    )

  if (!me.signedIn || !me.onboarded)
    return (
      // Started again when the dialog closes, to pick up a code it asked for.
      <GetStarted key={String(requesting)} me={me} focus={movedRef.current} />
    )

  // The semester decides which indexes the form offers. Titles, vacancies and
  // the classes of a match add lines, so they come with it.
  if (
    (!board && !boardFailed) ||
    modulesLoading ||
    classesLoading ||
    !vacanciesSettled
  )
    return <MySwapsSkeleton />

  return (
    <Dashboard
      me={me}
      semester={board?.semester ?? CURRENT_SEM}
      phase={board?.phase ?? null}
      // With no board, let the server decide.
      open={board ? isSwapOpen(board.phase) : true}
      closedNote={board ? phaseText(board).detail : ""}
      focus={movedRef.current}
      target={target}
      onTargetShown={onTargetShown}
      onEdit={onEdit}
    />
  )
}

export default MySwaps
