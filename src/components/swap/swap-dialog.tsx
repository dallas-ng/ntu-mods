"use client"

import { useState } from "react"

import { useSemIndexes } from "@/hooks/use-season-indexes"
import {
  addWants,
  hasSignedInBefore,
  postRequest,
  useSwapMe
} from "@/hooks/use-swap-me"
import {
  choiceLabels,
  choicesOf,
  one,
  wantedIndexes,
  wantsOf,
  withoutIndexes
} from "@/lib/swap/choices"
import { MAX_CHOICES, MAX_WANTS } from "@/lib/swap/config"
import type { IndexRef, SwapBoard } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import {
  ModalFooter,
  ModalNote,
  ModalSection
} from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { textLinkVariants } from "@/components/ui/text-link"

import AnswerFirst from "./answer-first"
import { useIndexTimes } from "./choice-chips"
import { FieldError, useAction } from "./form-parts"
import GetStarted, { postPurpose, startTitle, useReady } from "./get-started"
import IndexPicker from "./index-picker"
import { FreeNow, GetNotes, IndexClasses } from "./index-row"
import RequestPosted from "./request-posted"
import { isLive, owesAnswer } from "./utils"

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
 * new signs in and sets up here first, then is back at the swap they picked.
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
  const { me, failed } = useSwapMe()
  const [starting, setStarting] = useState(false)
  const [picked, setPicked] = useState(have?.index ?? "")
  const [posted, setPosted] = useState(false)
  const { busy, error, setError, run } = useAction()

  const { indexes: seasonIndexes } = useSemIndexes(semester)

  const { ready, onChecked } = useReady(me)
  const checking = !me && !failed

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
  const kept = withoutIndexes(choicesOf(existing?.wants ?? []), [
    want.index,
    index
  ])
  const labels = choiceLabels(kept, useIndexTimes(want.code, semester), index)
  const full =
    kept.length >= MAX_CHOICES || wantedIndexes(kept).length >= MAX_WANTS
  // Nothing to do here: their request has to change first.
  const stuck = !!existing && (full || (matched && theirs === want.index))
  // What the posted request was, as `existing` finds it once it is there.
  const [added, setAdded] = useState(false)

  const submit = async () => {
    if (!index) return setError("Choose the index you have.")
    if (!me) return onForm(give, want)
    if (!ready) return setStarting(true)
    if (stuck) return onMine()
    const ok = await run(() =>
      existing && !differs
        ? addWants(existing.id, [want])
        : postRequest(
            give,
            wantsOf(want.code, [...kept, one(want.index)]),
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
      <RequestPosted
        posted={{
          code: want.code,
          have: index,
          wants: [one(want.index)],
          added,
          matched
        }}
        board={board}
        me={ready}
        onMine={onMine}
        onClose={onClose}
      />
    )

  if (starting && me && !ready)
    return (
      <ResponsiveModal
        open
        onOpenChange={(open) => !open && onClose()}
        nested={false}
        focusPanel
        title={startTitle(me) ?? `Swap for ${want.code} ${want.index}`}
        className="max-h-[calc(100dvh-4rem)] overflow-y-auto">
        <GetStarted
          bare
          me={me}
          purpose={postPurpose(`${want.code} ${want.index}`)}
          focus
          onChecked={onChecked}
        />
      </ResponsiveModal>
    )

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      nested={false}
      focusPanel
      title={`Swap for ${want.code} ${want.index}`}
      description="Post this request and we email you when you have a match."
      showDescription
      className="sm:max-w-md">
      <div className="space-y-4 text-sm">
        <ModalSection
          title={have || matched ? `You give ${index}` : "You give"}>
          {!have && !matched && (
            <IndexPicker
              code={want.code}
              value={index}
              semester={semester}
              seasonIndexes={seasonIndexes}
              label="Which index do you have?"
              placeholder="Which index do you have?"
              exclude={Object.keys(seasonIndexes[want.code] ?? {}).filter(
                (i) =>
                  i === want.index || (i !== theirs && !options.includes(i))
              )}
              onChange={(next) => {
                setError(null)
                setPicked(next)
              }}
            />
          )}
          {index && <IndexClasses {...give} semester={semester} />}
        </ModalSection>
        <ModalSection title={`You get ${want.index}`}>
          <IndexClasses {...want} semester={semester} />
          <GetNotes give={index} get={want} semester={semester} />
          <FreeNow
            code={want.code}
            indexes={[want.index]}
            semester={semester}
          />
        </ModalSection>
        {existing ? (
          <ModalNote>
            {matched && stuck
              ? `Your ${want.code} request already has a match${full ? " and as many choices as it can" : ", and a module can have one request at a time"}. See that match first.`
              : unsure
                ? `Your ${want.code} request says you have ${theirs}, and a module can have one request at a time. Which index do you have now?`
                : full
                  ? `Your ${want.code} request already has as many choices as it can. Edit it in My swaps to make room.`
                  : differs
                    ? `This replaces your request that says you have ${theirs}. The new one says you have ${index} and wants ${[...labels, want.index].join(", ")}.`
                    : matched
                      ? `You already have a match for ${want.code}. We add ${want.index} to your request as your next choice, and look for it if that swap does not happen.`
                      : `You already have a request for ${want.code}, wanting ${labels.join(", ")}. We add ${want.index} to it as your last choice.`}
          </ModalNote>
        ) : (
          <button
            type="button"
            className={textLinkVariants({ variant: "action" })}
            onClick={() => onForm(index ? give : null, want)}>
            Change or add indexes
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
              {error && index ? "My swaps" : "Cancel"}
            </Button>
            <Button disabled={busy || checking} onClick={() => void submit()}>
              {matched && stuck
                ? "See my match"
                : stuck
                  ? "My swaps"
                  : differs
                    ? "Replace my request"
                    : existing
                      ? "Add to my request"
                      : ready || (known && checking)
                        ? "Post request"
                        : me?.signedIn
                          ? "Set up to post"
                          : "Sign in to post"}
            </Button>
          </ModalFooter>
        )}
      </div>
    </ResponsiveModal>
  )
}

export default SwapDialog
