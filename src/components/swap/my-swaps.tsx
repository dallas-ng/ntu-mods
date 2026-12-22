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
import { phaseText, type Prefill } from "./utils"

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
  active,
  prefill,
  prefillNonce,
  asked
}: {
  board: SwapBoard | null
  boardFailed: boolean
  /** Its tab is showing. */
  active: boolean
  prefill: Prefill
  prefillNonce: number
  /** Goes up each time a new request is asked for. */
  asked: number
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

  // Why they are asked to sign in, when they came from a swap they picked.
  const [want] = prefill.wants
  const purpose = want
    ? `Then check and post your request for ${want.code} ${want.index}. Nothing is posted yet.`
    : asked > 0
      ? "Then you can post your swap request."
      : undefined

  if (!me.signedIn)
    return me.signInReady ? (
      <SignIn siteKey={me.turnstileSiteKey} purpose={purpose} />
    ) : (
      <p className={cn(cardVariants(), "mx-auto w-full max-w-xl p-5 text-sm")}>
        Sign-in is not open yet. You can still browse swaps.
      </p>
    )

  if (!me.onboarded)
    return (
      <Onboarding
        email={me.email}
        purpose={purpose}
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
      active={active}
      closedNote={board ? phaseText(board).detail : ""}
      prefill={prefill}
      prefillNonce={prefillNonce}
      asked={asked}
      focus={movedRef.current}
    />
  )
}

export default MySwaps
