"use client"

import { useEffect, useRef } from "react"

import { useSwapMe } from "@/hooks/use-swap-me"
import { latestSemester, latestYear } from "@/lib/semesters"
import { isSwapOpen } from "@/lib/swap/phase"
import type { SwapBoard } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { cardVariants } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

import Dashboard from "./dashboard"
import Onboarding from "./onboarding"
import SignIn from "./sign-in"
import { phaseText } from "./utils"

export const MySwapsSkeleton = () => (
  <div
    className={cn(cardVariants(), "space-y-3 p-5")}
    aria-label="Loading your swaps">
    <Skeleton className="h-5 w-48" />
    <Skeleton className="h-5 w-64 max-w-full" />
    <Skeleton className="h-9 w-full" />
  </div>
)

const MySwaps = ({
  board,
  boardFailed,
  requesting,
  target,
  onTargetShown
}: {
  board: SwapBoard | null
  boardFailed: boolean
  /** The new request dialog is open, and signs them in itself. */
  requesting: boolean
  /** The module whose request to scroll to, and what to call once done. */
  target?: string | null
  onTargetShown?: () => void
}) => {
  const { me, failed, refresh } = useSwapMe()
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
  if (moved) movedRef.current = true
  useEffect(() => {
    previous.current = step
  }, [step])

  if (!me)
    return failed ? (
      <Alert variant="destructive">
        <AlertDescription>
          Could not load your swaps.
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            Try again
          </Button>
        </AlertDescription>
      </Alert>
    ) : (
      <MySwapsSkeleton />
    )

  if (requesting && !(me.signedIn && me.onboarded)) return null

  if (!me.signedIn)
    return me.signInReady ? (
      <SignIn siteKey={me.turnstileSiteKey} />
    ) : (
      <p className={cn(cardVariants(), "mx-auto w-full max-w-xl p-5 text-sm")}>
        Sign-in is not open yet. You can still browse swaps.
      </p>
    )

  if (!me.onboarded)
    return (
      <Onboarding
        email={me.email}

        initialName={me.name}
        initialAutoAccept={me.autoAccept}
        focus={movedRef.current}
      />
    )

  // The semester decides which indexes the form offers.
  if (!board && !boardFailed) return <MySwapsSkeleton />

  return (
    <Dashboard
      me={me}
      semester={board?.semester ?? `${latestYear}_${latestSemester}`}
      phase={board?.phase ?? null}
      // With no board, let the server decide.
      open={board ? isSwapOpen(board.phase) : true}
      closedNote={board ? phaseText(board).detail : ""}
      focus={movedRef.current}
      target={target}
      onTargetShown={onTargetShown}
    />
  )
}

export default MySwaps
