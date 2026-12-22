"use client"

import { useState } from "react"

import {
  addWant,
  hasSignedInBefore,
  postRequest,
  useSwapMe
} from "@/hooks/use-swap-me"
import { MAX_WANTS } from "@/lib/swap/config"
import type { IndexRef, SwapBoard } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import {
  ModalFooter,
  ModalNote,
  ModalSection
} from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select"
import { textLinkVariants } from "@/components/ui/text-link"

import AnswerFirst from "./answer-first"
import { FieldError, useAction } from "./form-parts"
import { FreeNow, IndexClasses } from "./index-row"
import { owesAnswer, sgtDay, swapLabel } from "./utils"

/** The swap a student picked on the Browse tab. */
export interface Picked {
  want: IndexRef
  /** The index they hold, when known. */
  have: IndexRef | null
  /** The indexes the others would take for it. */
  options: string[]
}

/**
 * Checks and posts a swap picked on the Browse tab without leaving it. Someone
 * not signed in goes on to the form in My swaps, filled in.
 */
const SwapDialog = ({
  picked: { want, have, options },
  board,
  semester,
  onClose,
  onForm,
  onMine
}: {
  picked: Picked
  board: SwapBoard
  semester: string
  onClose: () => void
  /** Opens the full form, filled in. */
  onForm: (have: IndexRef | null, want: IndexRef) => void
  onMine: () => void
}) => {
  const [known] = useState(hasSignedInBefore)
  const { me, failed } = useSwapMe(known)
  const [index, setIndex] = useState(have?.index ?? "")
  const [posted, setPosted] = useState(false)
  const { busy, error, setError, run } = useAction()

  const ready = me?.signedIn && me.onboarded ? me : null
  const checking = known && !me && !failed
  const matching = board.phase === "matching"
  const opens =
    board.matchingOpensAt === null ? null : sgtDay(board.matchingOpensAt)
  const give = { code: want.code, index }

  // An index has one request at a time, so another want joins the one it has.
  const existing = ready?.requests.find(
    ({ have, status }) =>
      have.code === want.code &&
      have.index === index &&
      status !== "done" &&
      status !== "cancelled"
  )
  const full = !!existing && existing.wants.length >= MAX_WANTS
  // Nothing to do here: their request has to change first.
  const stuck = !!existing && (existing.status === "matched" || full)
  // What the posted request was, as `existing` finds it once it is there.
  const [added, setAdded] = useState(false)

  const submit = async () => {
    if (!index) return setError("Choose the index you have.")
    if (!ready) return onForm(give, want)
    if (stuck) return onMine()
    const ok = await run(() =>
      existing
        ? addWant(existing.id, want)
        : postRequest(give, [want], matching)
    )
    if (!ok) return
    setAdded(!!existing)
    setPosted(true)
  }

  // Their own match comes first: it may be the swap they are after.
  const [openedAt] = useState(Date.now)
  const owed = ready?.matches.find((m) => owesAnswer(m, openedAt))
  // The server may have found it first; its error is answered with it.
  if (owed && error) setError(null)
  if (owed && !posted)
    return (
      <AnswerFirst
        key={owed.id}
        match={owed}
        then={`post your swap for ${want.code} ${want.index}`}
        semester={semester}
        onClose={onClose}
      />
    )

  if (posted)
    return (
      <ResponsiveModal
        open
        onOpenChange={(open) => !open && onClose()}
        nested={false}
        title={added ? "Added to your request" : "Request posted"}
        description={`${swapLabel(give, want)}. There is nothing more to do for now.`}
        showDescription
        className="sm:max-w-md">
        <div className="space-y-4">
          <ModalSection title="What happens next">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>
                {matching || !opens
                  ? "We are looking for your match now."
                  : `We start looking for your match on ${opens}.`}
              </li>
              <li className="break-words">
                We email {ready?.email ?? "you"} when we find one.{" "}
                {ready?.autoAccept && !ready.autoAcceptPaused
                  ? "It is accepted for you."
                  : "You then have 24 hours to accept."}
              </li>
              <li>You can follow or cancel it in My swaps.</li>
            </ul>
          </ModalSection>
          <ModalFooter>
            <Button variant="outline" onClick={onMine}>
              Go to My swaps
            </Button>
            <Button onClick={onClose}>Done</Button>
          </ModalFooter>
        </div>
      </ResponsiveModal>
    )

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      nested={false}
      focusPanel
      title={`Swap for ${want.code} ${want.index}`}
      description="Check the swap, then post it as a request."
      showDescription
      className="sm:max-w-md">
      <div className="space-y-4 text-sm">
        <ModalSection title={have ? `You give ${index}` : "You give"}>
          {!have && (
            <Select
              value={index}
              onValueChange={(next) => {
                setError(null)
                setIndex(next)
              }}>
              <SelectTrigger
                className="w-full"
                aria-label="Which index do you have?">
                <SelectValue placeholder="Which index do you have?" />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {index && <IndexClasses {...give} semester={semester} />}
        </ModalSection>
        <ModalSection title={`You get ${want.index}`}>
          <IndexClasses {...want} semester={semester} />
          <FreeNow {...want} semester={semester} />
        </ModalSection>
        <ModalSection title="What happens next">
          <ol className="list-decimal space-y-1 pl-5">
            {!ready && !checking && (
              <li>You sign in with your NTU email and post the request.</li>
            )}
            <li>
              {matching || !opens
                ? "We match you with a student who wants this swap and email you both."
                : `From ${opens}, we match you with a student who wants this swap and email you both.`}
            </li>
            <li>Once you both accept, you get each other&apos;s email.</li>
            <li>You swap in STARS together.</li>
          </ol>
        </ModalSection>
        {existing ? (
          <ModalNote>
            {existing.status === "matched"
              ? `Your ${index} already has a match. Finish that swap in My swaps before you ask for another.`
              : full
                ? `Your request for ${index} already has ${MAX_WANTS} indexes, the most allowed. Cancel it in My swaps to start again.`
                : `You already have a request for ${index}, wanting ${existing.wants.map((w) => w.index).join(", ")}. We add ${want.index} to it as your last choice.`}
          </ModalNote>
        ) : (
          <button
            type="button"
            className={textLinkVariants({ variant: "action" })}
            onClick={() => onForm(index ? give : null, want)}>
            Have another index, or want more than one?
          </button>
        )}
        <FieldError error={error} />
        <ModalFooter>
          <Button variant="outline" onClick={error && index ? onMine : onClose}>
            {error && index ? "Go to My swaps" : "Cancel"}
          </Button>
          <Button disabled={busy || checking} onClick={() => void submit()}>
            {stuck
              ? "Go to My swaps"
              : existing
                ? "Add to my request"
                : ready || checking
                  ? "Post request"
                  : "Sign in to post"}
          </Button>
        </ModalFooter>
      </div>
    </ResponsiveModal>
  )
}

export default SwapDialog
