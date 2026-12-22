"use client"

import { useState } from "react"

import {
  addWants,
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
import { isLive, owesAnswer, sgtDay, swapLabel } from "./utils"

/** The swap a student picked on the Browse tab. */
export interface Picked {
  want: IndexRef
  /** The index they hold, when their timetable says. */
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
  const [picked, setPicked] = useState(have?.index ?? "")
  const [posted, setPosted] = useState(false)
  const { busy, error, setError, run } = useAction()

  const ready = me?.signedIn && me.onboarded ? me : null
  const checking = known && !me && !failed
  const matching = board.phase === "matching"
  const opens =
    board.matchingOpensAt === null ? null : sgtDay(board.matchingOpensAt)

  // A module has one request at a time, so another want joins the one it has.
  const existing = ready?.requests.find(
    (request) => request.have.code === want.code && isLive(request)
  )
  const theirs = existing?.have.index
  // A request with a match cannot change what it gives, only want more.
  const matched = existing?.status === "matched"
  const index =
    (matched && theirs !== want.index && theirs) ||
    picked ||
    (theirs !== want.index && theirs) ||
    (options.length === 1 ? options[0] : "")
  const give = { code: want.code, index }
  // They say they hold another index than their request does: one is wrong.
  const [sure, setSure] = useState("")
  const differs = !!existing && !!index && index !== theirs
  const unsure = differs && sure !== index && !matched
  const kept =
    existing?.wants
      .map((w) => w.index)
      .filter((i) => i !== want.index && i !== index) ?? []
  const full = !!existing && kept.length >= MAX_WANTS
  // Nothing to do here: their request has to change first.
  const stuck = !!existing && (full || (matched && theirs === want.index))
  // What the posted request was, as `existing` finds it once it is there.
  const [added, setAdded] = useState(false)

  const submit = async () => {
    if (!index) return setError("Choose the index you have.")
    if (!ready) return onForm(give, want)
    if (stuck) return onMine()
    const ok = await run(() =>
      existing && !differs
        ? addWants(existing.id, [want])
        : postRequest(
            give,
            [...kept.map((i) => ({ code: want.code, index: i })), want],
            matching,
            existing?.id
          )
    )
    if (!ok) return
    setPicked(index)
    setAdded(!!existing && !differs)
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
        then={`we bring you back to your swap for ${want.code} ${want.index}`}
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
        description={`${swapLabel(give, want)}. ${matched ? "It is your next choice." : "There is nothing more to do for now."}`}
        showDescription
        className="sm:max-w-md">
        <div className="space-y-4">
          <ModalSection title="What happens next">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>
                {matched
                  ? `Finish your current match first. If that swap does not happen, we look for ${want.index} too.`
                  : matching || !opens
                    ? "We are looking for your match now."
                    : `We start looking for your match on ${opens}.`}
              </li>
              {!matched && (
                <li className="break-words">
                  We email {ready?.email ?? "you"} when we find one.{" "}
                  {ready?.autoAccept && !ready.autoAcceptPaused
                    ? "It is accepted for you."
                    : "You then have 24 hours to accept."}
                </li>
              )}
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
        <ModalSection
          title={have || matched ? `You give ${index}` : "You give"}>
          {!have && !matched && (
            <Select
              value={index}
              onValueChange={(next) => {
                setError(null)
                setPicked(next)
              }}>
              <SelectTrigger
                className="w-full"
                aria-label="Which index do you have?">
                <SelectValue placeholder="Which index do you have?" />
              </SelectTrigger>
              <SelectContent>
                {[
                  ...new Set([
                    ...(theirs && theirs !== want.index ? [theirs] : []),
                    ...options
                  ])
                ].map((option) => (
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
        {!matched && (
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
        )}
        {existing ? (
          <ModalNote>
            {matched && stuck && !full
              ? `Your ${want.code} request already has a match, and a module can have one request at a time. See that match first.`
              : unsure
                ? `Your ${want.code} request says you have ${theirs}, and a module can have one request at a time. Which index do you have now?`
                : full
                  ? `Your ${want.code} request already wants ${MAX_WANTS} indexes, the most allowed. Cancel it in My swaps to start again.`
                  : differs
                    ? `This replaces your request that says you have ${theirs}. The new one says you have ${index} and wants ${[...kept, want.index].join(", ")}.`
                    : matched
                      ? `You already have a match for ${want.code}. We add ${want.index} to your request as your next choice, and look for it if that swap does not happen.`
                      : `You already have a request for ${want.code}, wanting ${kept.join(", ")}. We add ${want.index} to it as your last choice.`}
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
        {unsure ? (
          <ModalFooter>
            {theirs !== want.index && (
              <Button variant="outline" onClick={() => setPicked(theirs!)}>
                I have {theirs}
              </Button>
            )}
            <Button onClick={() => setSure(index)}>I have {index}</Button>
          </ModalFooter>
        ) : (
          <ModalFooter>
            <Button
              variant="outline"
              onClick={error && index ? onMine : onClose}>
              {error && index ? "Go to My swaps" : "Cancel"}
            </Button>
            <Button disabled={busy || checking} onClick={() => void submit()}>
              {matched && stuck
                ? "See my match"
                : stuck
                  ? "Go to My swaps"
                  : differs
                    ? "Replace my request"
                    : existing
                      ? "Add to my request"
                      : ready || checking
                        ? "Post request"
                        : "Sign in to post"}
            </Button>
          </ModalFooter>
        )}
      </div>
    </ResponsiveModal>
  )
}

export default SwapDialog
