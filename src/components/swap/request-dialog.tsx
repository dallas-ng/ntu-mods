"use client"

import { useState } from "react"

import { useSwapMe } from "@/hooks/use-swap-me"
import { latestSemester, latestYear } from "@/lib/semesters"
import { isSwapOpen } from "@/lib/swap/phase"
import type { SwapBoard } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { Skeleton } from "@/components/ui/skeleton"

import AnswerFirst from "./answer-first"
import { LoadError } from "./form-parts"
import GetStarted from "./get-started"
import { SET_UP_TITLE } from "./onboarding"
import RequestForm, { draftOf } from "./request-form"
import RequestPosted, { type Posted } from "./request-posted"
import { SIGN_IN_TITLE } from "./sign-in"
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
  const editRequest =
    ready && prefill.edit
      ? ready.requests.find(
          (r) => r.id === prefill.edit && isLive(r) && r.status !== "matched"
        )
      : undefined
  const editing = !!editRequest && editRequest.have.code === draft.code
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
    ? `Next, you check and post your request for ${picked}. Nothing is posted yet.`
    : "Next, you post your swap request."

  const step = () => {
    if (closed)
      return (
        <p className="text-sm">
          New requests are not open right now. {phaseText(board).detail}
        </p>
      )
    if (!me && failed) return <LoadError what="your swaps" onRetry={refresh} />
    if (!me || (!board && !boardFailed))
      return (
        <div className="space-y-3" aria-label="Loading">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-9 w-full" />
        </div>
      )
    if (!ready) return <GetStarted bare me={me} purpose={purpose} focus />
    return (
      <RequestForm
        semester={semester}
        draft={draft}
        onDraft={setDraft}
        live={ready.requests.filter(isLive)}
        edit={prefill.edit}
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
        editing && !closed
          ? "Edit request"
          : closed || !me || (!me.signedIn && !me.signInReady) || ready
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
