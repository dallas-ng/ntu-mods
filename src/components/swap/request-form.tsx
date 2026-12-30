"use client"

import { useState } from "react"
import { ArrowUp, X } from "lucide-react"

import { useSemIndexes } from "@/hooks/use-season-indexes"
import { addWants, postRequest } from "@/hooks/use-swap-me"
import {
  choiceLabels,
  choicesOf,
  orList,
  sameChoices,
  wantedIndexes,
  wantsOf,
  withoutIndexes,
  type Choice
} from "@/lib/swap/choices"
import { MAX_CHOICES, MAX_LIVE_REQUESTS, MAX_WANTS } from "@/lib/swap/config"
import type { MyRequest } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ModalFooter, ModalSection } from "@/components/ui/modal-parts"
import { Skeleton } from "@/components/ui/skeleton"

import { useIndexTimes } from "./choice-chips"
import { FieldError, useAction } from "./form-parts"
import IndexPicker from "./index-picker"
import { FreeNow, IndexClasses, ModuleTitle } from "./index-row"
import ModulePicker from "./module-picker"
import WantPicker from "./want-picker"
import type { Posted } from "./request-posted"
import { ORDINALS, type Prefill } from "./utils"

/** One question and its answer. */
const Field = ({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: React.ReactNode
}) => (
  <div role="group" aria-label={label}>
    <ModalSection title={label} hint={hint}>
      {children}
    </ModalSection>
  </div>
)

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

/** One choice in the ranked list: an index, or a time and its indexes. */
const ChoiceRow = ({
  code,
  semester,
  choice: { any, indexes },
  label,
  ordinal,
  onUp,
  onRemove
}: {
  code: string
  semester: string
  choice: Choice
  label: string
  ordinal: string
  /** Left out for the first. */
  onUp?: () => void
  onRemove: () => void
}) => (
  <li className="flex items-start gap-2 py-2 pr-1 pl-3">
    <span className="text-muted-foreground w-7 shrink-0 py-1 tabular-nums">
      {ordinal}
    </span>
    <div className="min-w-0 flex-1 py-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <span className="font-medium tabular-nums">
          {any && indexes.length > 1
            ? `Any of ${indexes.length} indexes`
            : orList(indexes)}
        </span>
        <IndexClasses code={code} index={indexes[0]} semester={semester} />
      </div>
      <div className="text-xs empty:hidden">
        <FreeNow {...{ code, indexes, semester }} />
      </div>
    </div>
    {onUp && (
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground"
        aria-label={`Move ${label} up`}
        onClick={onUp}>
        <ArrowUp />
      </Button>
    )}
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground"
      aria-label={`Remove ${label}`}
      onClick={onRemove}>
      <X />
    </Button>
  </li>
)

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
            <div className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2">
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
          {code && canAdd && (
            <Field
              label="What would you take instead?"
              hint="Tick everything that works for you. You end up with one index.">
              <WantPicker
                key={code}
                {...picker}
                held={held}
                wants={wants}
                onChange={editWants}
              />
            </Field>
          )}
          {!canAdd && (
            <p className="text-muted-foreground text-sm">
              {code} has no other index to swap for.
            </p>
          )}
          {wants.length > 0 && (
            <Field
              label="Your order"
              hint={
                wants.length > 1
                  ? "We try the first one first. Use the arrows to change the order."
                  : undefined
              }>
              <ol className="bg-muted divide-border divide-y rounded-lg text-sm">
                {wants.map((choice, i) => (
                  <ChoiceRow
                    key={choice.indexes[0]}
                    {...{ code, semester, choice }}
                    label={labels[i]}
                    ordinal={ORDINALS[i]}
                    onUp={
                      i > 0
                        ? () =>
                            editWants((all) => {
                              const next = [...all]
                              next.splice(i - 1, 0, ...next.splice(i, 1))
                              return next
                            })
                        : undefined
                    }
                    onRemove={() =>
                      editWants((all) => withoutIndexes(all, choice.indexes))
                    }
                  />
                ))}
              </ol>
            </Field>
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
