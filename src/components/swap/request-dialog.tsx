"use client"

import { useState } from "react"

import { useSwapMe } from "@/hooks/use-swap-me"
import { latestSemester, latestYear } from "@/lib/semesters"
import { isSwapOpen } from "@/lib/swap/phase"
import type { SwapBoard } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { Skeleton } from "@/components/ui/skeleton"

import AnswerFirst from "./answer-first"
import Onboarding, { SET_UP_TITLE } from "./onboarding"
import RequestForm, { draftOf } from "./request-form"
import RequestPosted, { type Posted } from "./request-posted"
import SignIn, { SIGN_IN_TITLE } from "./sign-in"
import { isLive, owesAnswer, phaseText, type Prefill } from "./utils"

/**
 * A new request from start to end, over whichever tab it was asked for on:
 * signing in, a match to answer first, the form, then what happens next. Stays
 * mounted while closed, so a half-filled form is there on the next open.
 */
const RequestDialog = ({
  open,
  prefill,
  board,
  boardFailed,
  onMine,
  onClose
}: {
  open: boolean
  prefill: Prefill
  board: SwapBoard | null
  boardFailed: boolean
  /** Opens My swaps at the request for a module. Left out on My swaps. */
  onMine?: (code: string) => void
  /** `done` when a request was posted, so the next open starts empty. */
  onClose: (done: boolean) => void
}) => {
  const { me, failed, refresh } = useSwapMe(open)
  const [draft, setDraft] = useState(() => draftOf(prefill))
  const [posted, setPosted] = useState<Posted | null>(null)
  const [now] = useState(Date.now)
  if (!open) return null

  const close = () => onClose(posted !== null)
  const ready = me?.signedIn && me.onboarded ? me : null
  const [want] = prefill.wants
  const picked = want && `${want.code} ${want.index}`

  if (posted)
    return (
      <RequestPosted
        posted={posted}
        board={board}
        me={ready}
        onMine={onMine && (() => onMine(posted.code))}
        onClose={close}
      />
    )

  // With no board, let the server decide.
  const closed = !!board && !isSwapOpen(board.phase)
  const owed = ready?.matches.find((m) => owesAnswer(m, now))
  const semester = board?.semester ?? `${latestYear}_${latestSemester}`
  if (owed && !closed)
    return (
      <AnswerFirst
        key={owed.id}
        match={owed}
        then={
          picked
            ? `we bring you back to your swap for ${picked}`
            : "you can fill in your new request"
        }
        semester={semester}
        onClose={close}
      />
    )

  const purpose = picked
    ? `Then check and post your request for ${picked}. Nothing is posted yet.`
    : "Then you can post your swap request."

  const step = () => {
    if (closed)
      return (
        <p className="text-sm">
          New requests are not open right now. {phaseText(board).detail}
        </p>
      )
    if (!me && failed)
      return (
        <div className="space-y-3 text-sm">
          <p>Could not load your swaps.</p>
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            Try again
          </Button>
        </div>
      )
    if (!me || (!board && !boardFailed))
      return (
        <div className="space-y-3" aria-label="Loading">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-9 w-full" />
        </div>
      )
    if (!me.signedIn)
      return me.signInReady ? (
        <SignIn bare siteKey={me.turnstileSiteKey} purpose={purpose} />
      ) : (
        <p className="text-sm">
          Sign-in is not open yet. You can still browse swaps.
        </p>
      )
    if (!me.onboarded)
      return (
        <Onboarding
          bare
          email={me.email}
          purpose={purpose}
          initialName={me.name}
          initialAutoAccept={me.autoAccept}
          focus
        />
      )
    return (
      <RequestForm
        semester={semester}
        draft={draft}
        onDraft={setDraft}
        live={me.requests.filter(isLive)}
        onPosted={setPosted}
        onCancel={close}
      />
    )
  }

  return (
    <ResponsiveModal
      open
      onOpenChange={(next) => !next && close()}
      nested={false}
      focusPanel
      title={
        closed || !me || (!me.signedIn && !me.signInReady) || ready
          ? "New swap request"
          : me.signedIn
            ? SET_UP_TITLE
            : SIGN_IN_TITLE
      }
      description="We email you when you have a match, or when an index you want gets a vacancy."
      showDescription={!!ready && !closed}
      className={cn(
        "max-h-[calc(100dvh-4rem)] overflow-y-auto",
        ready && !closed && "sm:max-w-2xl"
      )}>
      {step()}
    </ResponsiveModal>
  )
}

export default RequestDialog
