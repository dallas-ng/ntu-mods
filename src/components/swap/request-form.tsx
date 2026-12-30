"use client"

import { useState } from "react"
import { ArrowUp, X } from "lucide-react"

import { useSeasonIndexes } from "@/hooks/use-season-indexes"
import { useSwapBoard } from "@/hooks/use-swap-board"
import { addWants, postRequest } from "@/hooks/use-swap-me"
import { clashesWith } from "@/lib/swap/clashes"
import { MAX_LIVE_REQUESTS, MAX_WANTS } from "@/lib/swap/config"
import type { MyRequest } from "@/lib/swap/types"
import { useBoundState } from "@/state/bound.state"
import { CURRENT_SEMESTER_CODE } from "@/state/timetable.state"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ModalFooter, ModalSection } from "@/components/ui/modal-parts"
import { Skeleton } from "@/components/ui/skeleton"

import { FieldError, useAction } from "./form-parts"
import IndexPicker from "./index-picker"
import { FreeNow, IndexClasses, ModuleTitle } from "./index-row"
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
  wants: string[]
}

export const draftOf = ({ code, have, wants }: Prefill): Draft => ({
  code: have?.code ?? wants[0]?.code ?? code ?? "",
  held: have?.index ?? "",
  wants: wants
    .map((want) => want.index)
    .filter((index) => index !== have?.index)
    .slice(0, MAX_WANTS)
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
  const [year, term] = semester.split("_")
  const { indexes: seasonIndexes, isLoading } = useSeasonIndexes(year, term)
  const { board } = useSwapBoard()
  const timetable = useBoundState((s) => s.timetables[s.timetableIndex])
  const planSemester = useBoundState((s) => s.planSemesters?.[s.timetableIndex])
  const plan =
    !planSemester || planSemester === CURRENT_SEMESTER_CODE
      ? (timetable ?? {})
      : {}
  const { busy, error, setError, run } = useAction()

  const pickHeld = (index: string) => {
    setError(null)
    onDraft((d) => ({
      ...d,
      held: index,
      wants: d.wants.filter((want) => want !== index)
    }))
  }
  // One module for the whole request: STARS only swaps within a module.
  const pickModule = (next: string, index = "") => {
    setError(null)
    onDraft((d) => ({
      code: next,
      held: index,
      wants: next === d.code ? d.wants.filter((want) => want !== index) : []
    }))
  }
  const editWants = (change: (all: string[]) => string[]) => {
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
  const theirs = existing?.wants.map((want) => want.index) ?? []
  const extra = wants.filter((index) => !theirs.includes(index))
  const joins =
    existing?.have.index === held && theirs.length + extra.length <= MAX_WANTS
  const [asking, setAsking] = useState(false)

  const submit = async () => {
    if (!code) return setError("Choose a module.")
    if (!held) return setError("Choose the index you have.")
    if (!wants.length) return setError("Choose at least one index you want.")
    if (editing) {
      const same =
        held === editing.have.index &&
        wants.length === editing.wants.length &&
        wants.every((index, i) => index === editing.wants[i].index)
      if (same) return setError("Nothing has changed yet.")
      await post()
      return
    }
    if (existing?.status === "matched" && !joins)
      return setError(
        `Your ${code} request already has a match, so you can only add indexes to it. Finish the match under My matches to change the rest.`
      )
    if (joins && !extra.length)
      return setError(`Your ${code} request already wants ${wants.join(", ")}.`)
    if (existing) return setAsking(true)
    await post()
  }

  const post = async () => {
    const ok = await run(() =>
      editing
        ? postRequest(
            { code, index: held },
            wants.map((index) => ({ code, index })),
            editing.id
          )
        : existing && joins
          ? addWants(
              existing.id,
              extra.map((index) => ({ code, index }))
            )
          : postRequest(
              { code, index: held },
              wants.map((index) => ({ code, index })),
              existing?.id
            )
    )
    if (ok)
      onPosted({
        code,
        have: held,
        wants: editing ? wants : existing && joins ? extra : wants,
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
  // Before a module is picked, the disabled picker shows what comes next.
  const canAdd =
    !code ||
    Object.keys(seasonIndexes[code] ?? {}).some(
      (index) => index !== held && !wants.includes(index)
    )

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
            label={code ? `${code} indexes you want` : "Indexes you want"}
            hint={`Pick up to ${MAX_WANTS}, best first. You get one of them.${held && wants.length ? " Only classes that differ from yours are shown." : ""}`}>
            {wants.length > 0 && (
              <ol className="bg-muted divide-border divide-y rounded-lg text-sm">
                {wants.map((index, i) => (
                  <li
                    key={index}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2 pr-1 pl-3 sm:grid-cols-[7.5rem_minmax(0,1fr)_auto]">
                    <div>
                      <p className="flex gap-2 tabular-nums">
                        <span className="text-muted-foreground w-7">
                          {ORDINALS[i]}
                        </span>
                        <span className="font-medium">{index}</span>
                      </p>
                      <p className="pl-9 text-xs empty:hidden">
                        <IndexVacancy
                          code={code}
                          index={index}
                          semester={semester}
                        />
                      </p>
                    </div>
                    <div className="min-w-0 max-sm:order-last max-sm:col-span-2">
                      <IndexClasses
                        code={code}
                        index={index}
                        semester={semester}
                        unlike={held}
                      />
                      {(() => {
                        const clashes = clashesWith(
                          seasonIndexes[code]?.[index] ?? [],
                          plan,
                          seasonIndexes,
                          code
                        )
                        const likely =
                          !!held &&
                          !!board?.offers?.some(
                            (offer) =>
                              offer.code === code &&
                              offer.index === index &&
                              offer.wants.some(
                                ([wantCode, wantIndex]) =>
                                  wantCode === code && wantIndex === held
                              )
                          )
                        return (
                          <>
                            {clashes.length > 0 && (
                              <p className="text-destructive text-xs">
                                Clashes with {clashes.join(", ")}
                              </p>
                            )}
                            {likely && (
                              <p className="text-success text-xs">
                                Someone has this and wants yours.
                              </p>
                            )}
                          </>
                        )
                      })()}
                      <FreeNow code={code} index={index} semester={semester} />
                    </div>
                    <div className="flex justify-end sm:w-16">
                      {i > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground"
                          aria-label={`Move ${index} up`}
                          onClick={() =>
                            editWants((all) => {
                              const next = [...all]
                              next.splice(i - 1, 0, ...next.splice(i, 1))
                              return next
                            })
                          }>
                          <ArrowUp />
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground"
                        aria-label={`Remove ${index}`}
                        onClick={() =>
                          editWants((all) =>
                            all.filter((want) => want !== index)
                          )
                        }>
                        <X />
                      </Button>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            {canAdd && wants.length < MAX_WANTS && (
              <IndexPicker
                {...picker}
                showNotes
                label={wants.length ? "Add another index" : "Index you want"}
                placeholder={
                  wants.length ? "Add another index" : "Choose index"
                }
                value=""
                exclude={[held, ...wants]}
                onChange={(index) => editWants((all) => [...all, index])}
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
            <Button type="submit" disabled={busy}>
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
              ? `A module can have one request at a time. Yours wants ${theirs.join(", ")}. We add ${extra.join(", ")} after them${existing.status === "matched" ? ", and look for a swap if your match does not work out" : ""}.`
              : `A module can have one request at a time. Yours says you have ${existing.have.index} and want ${theirs.join(", ")}. This one takes its place: you have ${held} and want ${wants.join(", ")}.`
          }
          confirmLabel={joins ? "Add to it" : "Replace it"}
          onConfirm={() => void post()}
        />
      )}
    </form>
  )
}

export default RequestForm
