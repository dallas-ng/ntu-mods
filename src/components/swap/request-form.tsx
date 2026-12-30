"use client"

import { useState } from "react"
import { ArrowUp, X } from "lucide-react"

import { useSemIndexes } from "@/hooks/use-season-indexes"
import { useSwapBoard } from "@/hooks/use-swap-board"
import { addWants, postRequest } from "@/hooks/use-swap-me"
import { heldWant } from "@/lib/swap/board-view"
import {
  choiceLabels,
  choicesOf,
  one,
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
import { ModalFooter, ModalSection } from "@/components/ui/modal-parts"
import { Skeleton } from "@/components/ui/skeleton"
import { textLinkVariants } from "@/components/ui/text-link"

import { useIndexTimes } from "./choice-chips"
import { FieldError, useAction } from "./form-parts"
import IndexPicker, { READY_NOTE } from "./index-picker"
import { ClashNote, FreeNow, IndexClasses, ModuleTitle } from "./index-row"
import IndexPeek from "./index-peek"
import { IndexVacancy } from "./index-vacancy"
import ModulePicker from "./module-picker"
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
  held,
  semester,
  choice: { indexes },
  label,
  ordinal,
  ready,
  open,
  onOpen,
  onUp,
  onRemove
}: {
  code: string
  held: string
  semester: string
  choice: Choice
  label: string
  ordinal: string
  /** Someone has one of these and wants theirs. */
  ready: boolean
  /** Shows the indexes of a time. */
  open: boolean
  onOpen: (open: boolean) => void
  /** Left out for the first. */
  onUp?: () => void
  onRemove: (indexes: string[]) => void
}) => {
  const several = indexes.length > 1
  const [first] = indexes
  return (
    <li
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2 pr-1 pl-3",
        !several && "sm:grid-cols-[7.5rem_minmax(0,1fr)_auto]"
      )}>
      <div>
        <p className="flex gap-2 tabular-nums">
          <span className="text-muted-foreground w-7 shrink-0">{ordinal}</span>
          <span className="font-medium">{label}</span>
        </p>
        <div className="pl-9 text-xs empty:hidden">
          {several ? (
            <button
              type="button"
              aria-expanded={open}
              className={textLinkVariants({ variant: "muted" })}
              onClick={() => onOpen(!open)}>
              {open ? "Hide" : "Show"} {indexes.length} indexes
            </button>
          ) : (
            <IndexVacancy code={code} index={first} semester={semester} />
          )}
        </div>
      </div>
      <div
        className={cn(
          "min-w-0 max-sm:order-last max-sm:col-span-2",
          several && "order-last col-span-2 pr-2 pl-9 empty:hidden"
        )}>
        {several ? (
          open && (
            <ul className="flex flex-wrap gap-1.5 py-1">
              {indexes.map((index) => (
                <li key={index} className="flex items-center">
                  <IndexPeek {...{ code, index, semester }} mine={held} />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="text-muted-foreground"
                    aria-label={`Remove ${index}`}
                    onClick={() => onRemove([index])}>
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          )
        ) : (
          <IndexClasses
            code={code}
            index={first}
            semester={semester}
            unlike={held}
          />
        )}
        <ClashNote {...{ code, indexes, semester }} />
        {ready && <p className="text-success text-xs">{READY_NOTE}</p>}
        <FreeNow {...{ code, indexes, semester }} />
      </div>
      <div className="flex justify-end sm:w-16">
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
          onClick={() => onRemove(indexes)}>
          <X />
        </Button>
      </div>
    </li>
  )
}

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
  const { board } = useSwapBoard()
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
  // By index, so a time stays open when one of its indexes is removed.
  const [opened, setOpened] = useState<string[]>([])

  const submit = async () => {
    if (!code) return setError("Choose a module.")
    if (!held) return setError("Choose the index you have.")
    if (!wants.length)
      return setError("Choose at least one time or index you want.")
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
  // An index in a time can still be picked to rank by itself.
  const named = wantedIndexes(wants.filter(({ any }) => !any))
  // Before a module is picked, the disabled picker shows what comes next.
  const wanted = wantedIndexes(wants)
  const canAdd =
    !code ||
    Object.keys(seasonIndexes[code] ?? {}).some(
      (index) => index !== held && !named.includes(index)
    )
  const placed = new Map(
    wants.flatMap(({ any, indexes }, i) =>
      any ? indexes.map((index): [string, string] => [index, ORDINALS[i]]) : []
    )
  )
  const pick = (choice: Choice) =>
    editWants((all) => [...withoutIndexes(all, choice.indexes), choice])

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
          <Field
            label={code ? `What you want in ${code}` : "What you want"}
            hint={`Pick times or indexes, best first, up to ${MAX_CHOICES}. You get one index.${held && wants.length ? " Only classes that differ from yours are shown." : ""}`}>
            {wants.length > 0 && (
              <ol className="bg-muted divide-border divide-y rounded-lg text-sm">
                {wants.map((choice, i) => (
                  <ChoiceRow
                    key={choice.indexes[0]}
                    {...{ code, held, semester, choice }}
                    label={labels[i]}
                    ordinal={ORDINALS[i]}
                    ready={choice.indexes.some((index) =>
                      board?.offers?.some(
                        (offer) =>
                          offer.code === code &&
                          offer.index === index &&
                          heldWant(offer, { [code]: held })
                      )
                    )}
                    open={choice.indexes.some((i) => opened.includes(i))}
                    onOpen={(open) =>
                      setOpened((last) => [
                        ...last.filter((i) => !choice.indexes.includes(i)),
                        ...(open ? choice.indexes : [])
                      ])
                    }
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
                    onRemove={(indexes) =>
                      editWants((all) => withoutIndexes(all, indexes, true))
                    }
                  />
                ))}
              </ol>
            )}
            {canAdd &&
              wants.length < MAX_CHOICES &&
              wanted.length < MAX_WANTS && (
                <IndexPicker
                  {...picker}
                  showNotes
                  held={held}
                  label={
                    wants.length
                      ? "Add another choice"
                      : "Time or index you want"
                  }
                  placeholder={
                    wants.length
                      ? "Add another choice"
                      : "Choose a time or index"
                  }
                  value=""
                  exclude={[held, ...named]}
                  times={{
                    placed,
                    room: MAX_WANTS - wanted.length,
                    onPick: (indexes) => pick({ any: true, indexes })
                  }}
                  onChange={(index) => pick(one(index))}
                />
              )}
            {!canAdd && !wants.length && (
              <p className="text-muted-foreground text-sm">
                {code} has no other index to swap for.
              </p>
            )}
          </Field>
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
