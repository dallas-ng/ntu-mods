"use client"

import { useState } from "react"

import { useSemIndexes } from "@/hooks/use-season-indexes"
import { addWants, postRequest } from "@/hooks/use-swap-me"
import {
  choiceLabels,
  choicesOf,
  sameChoices,
  wantedIndexes,
  wantsOf,
  withoutIndexes,
  type Choice
} from "@/lib/swap/choices"
import { MAX_CHOICES, MAX_LIVE_REQUESTS, MAX_WANTS } from "@/lib/swap/config"
import type { MyRequest } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ModalFooter } from "@/components/ui/modal-parts"
import { Skeleton } from "@/components/ui/skeleton"

import { useIndexTimes } from "./choice-chips"
import { Field, FieldError, PICKER_COLUMNS, useAction } from "./form-parts"
import IndexPicker from "./index-picker"
import { IndexClasses, ModuleTitle } from "./index-row"
import ModulePicker from "./module-picker"
import WantPicker from "./want-picker"
import type { Posted } from "./request-posted"
import type { Prefill } from "./utils"

/** One question and its answer. */
/** What is filled in so far. The dialog keeps it, so closing loses nothing. */
export interface Draft {
  code: string
  held: string
  /** Best first. The pickers leave out what is already used. */
  wants: Choice[]
}

export const draftOf = ({ code, have, wants }: Prefill): Draft => ({
  code: have?.code ?? wants[0]?.code ?? code ?? "",
  held: have?.index ?? "",
  wants: withoutIndexes(choicesOf(wants), [have?.index ?? ""]).slice(
    0,
    MAX_CHOICES
  )
})

const RequestForm = ({
  semester,
  draft: { code, held, wants },
  onDraft,
  live,
  edit,
  onPosted,
  onCancel
}: {
  semester: string
  draft: Draft
  onDraft: (change: (draft: Draft) => Draft) => void
  /** Their requests that are not finished or cancelled. */
  live: MyRequest[]
  /** The waiting request this one replaces. */
  edit?: string
  onPosted: (posted: Posted) => void
  onCancel: () => void
}) => {
  const { indexes: seasonIndexes, isLoading } = useSemIndexes(semester)
  const { busy, error, setError, run } = useAction()

  const pickHeld = (index: string) => {
    setError(null)
    onDraft((d) => ({
      ...d,
      held: index,
      wants: withoutIndexes(d.wants, [index])
    }))
  }
  // One module for the whole request: STARS only swaps within a module.
  const pickModule = (next: string, index = "") => {
    setError(null)
    onDraft((d) => ({
      code: next,
      held: index,
      wants: next === d.code ? withoutIndexes(d.wants, [index]) : []
    }))
  }
  const editWants = (change: (all: Choice[]) => Choice[]) => {
    setError(null)
    onDraft((d) => ({ ...d, wants: change(d.wants) }))
  }

  // A module has one request at a time. More choices for the same index join
  // it while they fit; anything else takes its place.
  const editTarget = edit
    ? live.find((r) => r.id === edit && r.status !== "matched")
    : undefined
  const editing =
    editTarget && editTarget.have.code === code ? editTarget : undefined
  const existing = editing
    ? undefined
    : live.find(({ have }) => have.code === code)
  const theirs = choicesOf(existing?.wants ?? [])
  const extra = withoutIndexes(wants, wantedIndexes(theirs))
  const joins =
    existing?.have.index === held &&
    theirs.length + extra.length <= MAX_CHOICES &&
    wantedIndexes([...theirs, ...extra]).length <= MAX_WANTS
  const times = useIndexTimes(code, semester)
  const labels = choiceLabels(wants, times, held)
  const theirLabels = choiceLabels(theirs, times, existing?.have.index).join(
    ", "
  )
  const [asking, setAsking] = useState(false)

  const submit = async () => {
    if (!code) return setError("Choose a module.")
    if (!held) return setError("Choose the index you have.")
    if (!wants.length)
      return setError("Tick at least one time or index you would take.")
    if (editing) {
      const same =
        held === editing.have.index &&
        sameChoices(wants, choicesOf(editing.wants))
      if (same) return setError("Nothing has changed yet.")
      await post()
      return
    }
    if (existing?.status === "matched" && !joins)
      return setError(
        `Your ${code} request already has a match, so you can only add indexes to it. Finish the match under My matches to change the rest.`
      )
    if (joins && !extra.length)
      return setError(
        `Your ${code} request already wants ${labels.join(", ")}.`
      )
    if (existing) return setAsking(true)
    await post()
  }

  const post = async () => {
    const ok = await run(() =>
      editing
        ? postRequest({ code, index: held }, wantsOf(code, wants), editing.id)
        : existing && joins
          ? addWants(existing.id, wantsOf(code, extra))
          : postRequest(
              { code, index: held },
              wantsOf(code, wants),
              existing?.id
            )
    )
    if (ok)
      onPosted({
        code,
        have: held,
        wants: existing && joins ? extra : wants,
        added: !!existing && joins,
        matched: existing?.status === "matched",
        edited: !!editing
      })
  }

  const cancel = (
    <Button type="button" variant="outline" onClick={onCancel}>
      Cancel
    </Button>
  )
  const picker = { code, semester, seasonIndexes }
  // Before a module is picked, there is nothing to say yet.
  const canAdd =
    !code || Object.keys(seasonIndexes[code] ?? {}).some((i) => i !== held)

  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}>
      {!editing && live.length >= MAX_LIVE_REQUESTS ? (
        <div className="space-y-4">
          <p className="text-sm">
            You already have {MAX_LIVE_REQUESTS} requests, the most allowed.
            Cancel one to post another.
          </p>
          <ModalFooter>{cancel}</ModalFooter>
        </div>
      ) : isLoading ? (
        <div className="space-y-5" aria-label="Loading indexes">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-2.5">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-9 w-full" />
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="space-y-2.5">
            <div
              className={cn(
                "grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2",
                PICKER_COLUMNS
              )}>
              <Field label="Module">
                {editing ? (
                  <div className="flex min-h-9 min-w-0 items-center text-sm">
                    <span className="truncate">
                      {code} <ModuleTitle code={code} />
                    </span>
                  </div>
                ) : (
                  <ModulePicker
                    value={code}
                    seasonIndexes={seasonIndexes}
                    onChange={(next) => pickModule(next)}
                    onPickIndex={(ref) => pickModule(ref.code, ref.index)}
                  />
                )}
              </Field>
              <Field label="Index you have">
                <IndexPicker
                  {...picker}
                  label="Index you have"
                  value={held}
                  onChange={pickHeld}
                />
              </Field>
            </div>
            {held && (
              <div className="text-sm">
                <IndexClasses code={code} index={held} semester={semester} />
              </div>
            )}
          </div>
          {code && (canAdd || wants.length > 0) && (
            <WantPicker
              key={code}
              {...picker}
              held={held}
              wants={wants}
              onChange={editWants}
            />
          )}
          {!canAdd && !wants.length && (
            <p className="text-muted-foreground text-sm">
              {code} has no other index to swap for.
            </p>
          )}
          <FieldError error={error} />
          <ModalFooter>
            {cancel}
            <Button type="submit" disabled={busy || (!canAdd && !wants.length)}>
              {editing ? "Save changes" : "Post request"}
            </Button>
          </ModalFooter>
        </>
      )}
      {asking && existing && (
        <ConfirmDialog
          open
          onOpenChange={setAsking}
          title={
            joins
              ? `Add to your ${code} request?`
              : `Replace your ${code} request?`
          }
          description={
            joins
              ? `A module can have one request at a time. Yours wants ${theirLabels}. We add ${choiceLabels(extra, times, held).join(", ")} after them${existing.status === "matched" ? ", and look for a swap if your match does not work out" : ""}.`
              : `A module can have one request at a time. Yours says you have ${existing.have.index} and want ${theirLabels}. This one takes its place: you have ${held} and want ${labels.join(", ")}.`
          }
          confirmLabel={joins ? "Add to it" : "Replace it"}
          onConfirm={() => void post()}
        />
      )}
    </form>
  )
}

export default RequestForm
