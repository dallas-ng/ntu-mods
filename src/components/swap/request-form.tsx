"use client"

import { useState } from "react"
import { ArrowUp, X } from "lucide-react"

import { useSeasonIndexes } from "@/hooks/use-season-indexes"
import { addWants, postRequest } from "@/hooks/use-swap-me"
import { MAX_LIVE_REQUESTS, MAX_WANTS } from "@/lib/swap/config"
import type { MyRequest } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ModalFooter, ModalSection } from "@/components/ui/modal-parts"
import { Skeleton } from "@/components/ui/skeleton"

import { FieldError, useAction } from "./form-parts"
import IndexPicker from "./index-picker"
import { FreeNow, IndexClasses } from "./index-row"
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

/** A picker, the classes of what it holds, and its buttons. */
const Pick = ({
  code,
  index,
  semester,
  picker,
  note,
  children
}: {
  code: string
  index: string
  semester: string
  picker: React.ReactNode
  note?: React.ReactNode
  children?: React.ReactNode
}) => (
  <div className="space-y-2 text-sm">
    <div className="flex items-center gap-1">
      <div className="min-w-0 flex-1">{picker}</div>
      {children}
    </div>
    {index && (
      <div className="space-y-1">
        <IndexClasses code={code} index={index} semester={semester} />
        {note}
      </div>
    )}
  </div>
)

/** What is filled in so far. The dialog keeps it, so closing loses nothing. */
export interface Draft {
  code: string
  held: string
  /** Best first. The pickers leave out what is already used. */
  wants: string[]
}

export const draftOf = ({ have, wants }: Prefill): Draft => ({
  code: have?.code ?? wants[0]?.code ?? "",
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
  matchingOpen,
  live,
  onPosted,
  onCancel
}: {
  semester: string
  draft: Draft
  onDraft: (change: (draft: Draft) => Draft) => void
  matchingOpen: boolean
  /** Their requests that are not finished or cancelled. */
  live: MyRequest[]
  onPosted: (posted: Posted) => void
  onCancel: () => void
}) => {
  const [year, term] = semester.split("_")
  const { indexes: seasonIndexes, isLoading } = useSeasonIndexes(year, term)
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
  const existing = live.find(({ have }) => have.code === code)
  const theirs = existing?.wants.map((want) => want.index) ?? []
  const extra = wants.filter((index) => !theirs.includes(index))
  const joins =
    existing?.have.index === held && theirs.length + extra.length <= MAX_WANTS
  const [asking, setAsking] = useState(false)

  const submit = async () => {
    if (!code) return setError("Choose a module.")
    if (!held) return setError("Choose the index you have.")
    if (!wants.length) return setError("Choose at least one index you want.")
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
      existing && joins
        ? addWants(
            existing.id,
            extra.map((index) => ({ code, index }))
          )
        : postRequest(
            { code, index: held },
            wants.map((index) => ({ code, index })),
            matchingOpen,
            existing?.id
          )
    )
    if (ok)
      onPosted({
        code,
        have: held,
        wants: existing && joins ? extra : wants,
        added: !!existing && joins,
        matched: existing?.status === "matched"
      })
  }

  const cancel = (
    <Button type="button" variant="outline" onClick={onCancel}>
      Cancel
    </Button>
  )
  const picker = { code, semester, seasonIndexes }

  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}>
      {live.length >= MAX_LIVE_REQUESTS ? (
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
          <Field label="Module">
            <ModulePicker
              label="Module"
              value={code}
              seasonIndexes={seasonIndexes}
              onChange={(next) => pickModule(next)}
              onPickIndex={(ref) => pickModule(ref.code, ref.index)}
            />
          </Field>
          <Field label="Index you have">
            <Pick
              code={code}
              index={held}
              semester={semester}
              picker={
                <IndexPicker
                  {...picker}
                  label="Index you have"
                  value={held}
                  onChange={pickHeld}
                />
              }
            />
          </Field>
          <Field
            label={code ? `${code} indexes you want` : "Indexes you want"}
            hint={`Pick up to ${MAX_WANTS}, best first. You get one of them.`}>
            <div className="space-y-3">
              {wants.length > 0 && (
                <ol className="space-y-3">
                  {wants.map((index, i) => (
                    <li key={index}>
                      <Pick
                        code={code}
                        index={index}
                        semester={semester}
                        note={
                          <FreeNow
                            code={code}
                            index={index}
                            semester={semester}
                          />
                        }
                        picker={
                          <IndexPicker
                            {...picker}
                            label={`${ORDINALS[i]} choice`}
                            prefix={ORDINALS[i]}
                            value={index}
                            exclude={[
                              held,
                              ...wants.filter((want) => want !== index)
                            ]}
                            onChange={(next) =>
                              editWants((all) =>
                                all.map((want) =>
                                  want === index ? next : want
                                )
                              )
                            }
                          />
                        }>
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
                      </Pick>
                    </li>
                  ))}
                </ol>
              )}
              {wants.length < MAX_WANTS && (
                <Pick
                  code={code}
                  index=""
                  semester={semester}
                  picker={
                    <IndexPicker
                      {...picker}
                      label={
                        wants.length ? "Add another index" : "Index you want"
                      }
                      placeholder={
                        wants.length ? "Add another index" : "Choose index"
                      }
                      value=""
                      exclude={[held, ...wants]}
                      onChange={(index) => editWants((all) => [...all, index])}
                    />
                  }
                />
              )}
            </div>
          </Field>
          <p className="text-muted-foreground text-xs">
            We email you when you have a match, or when an index you want gets a
            vacancy and you can take it without a swap.
          </p>
          <FieldError error={error} />
          <ModalFooter>
            {cancel}
            <Button type="submit" disabled={busy}>
              Post request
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
