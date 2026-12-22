"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowUp, X } from "lucide-react"

import { replaceSearchParams } from "@/hooks/use-search-params"
import { useSeasonIndexes } from "@/hooks/use-season-indexes"
import { addWants, postRequest } from "@/hooks/use-swap-me"
import { MAX_LIVE_REQUESTS, MAX_WANTS, SWAP_PATH } from "@/lib/swap/config"
import type { MyRequest } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { cardVariants, controlOnCard } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { SectionHeading } from "@/components/header"

import { FieldError, useAction } from "./form-parts"
import IndexPicker from "./index-picker"
import { CARD_ROWS, FreeNow, IndexClasses } from "./index-row"
import ModulePicker from "./module-picker"
import { ORDINALS, type Prefill } from "./utils"

/** One question: what is asked on the left, its answer on the right. */
const Field = ({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: React.ReactNode
}) => (
  <div
    role="group"
    aria-label={label}
    className="grid gap-x-6 gap-y-3 px-5 py-4 md:grid-cols-[13rem_minmax(0,1fr)]">
    <div className="space-y-0.5 text-sm md:pt-2">
      <p className="font-medium">{label}</p>
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
    <div className="min-w-0">{children}</div>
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
  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 text-sm lg:grid-cols-[13rem_minmax(0,1fr)_auto]">
    <div className={cn("min-w-0", !children && "max-lg:col-span-2")}>
      {picker}
    </div>
    {index && (
      <div className="min-w-0 space-y-1 max-lg:order-last max-lg:col-span-2">
        <IndexClasses code={code} index={index} semester={semester} />
        {note}
      </div>
    )}
    {children && <div className="flex items-center gap-1">{children}</div>}
  </div>
)

const RequestForm = ({
  semester,
  prefill,
  matchingOpen,
  live,
  focus,
  onPosted,
  onCancel
}: {
  semester: string
  prefill: Prefill
  matchingOpen: boolean
  /** Their requests that are not finished or cancelled. */
  live: MyRequest[]
  focus: boolean
  onPosted: () => void
  onCancel?: () => void
}) => {
  const [year, term] = semester.split("_")
  const { indexes: seasonIndexes, isLoading } = useSeasonIndexes(year, term)
  // One module for the whole request: STARS only swaps within a module.
  const [code, setCode] = useState(
    prefill.have?.code ?? prefill.wants[0]?.code ?? ""
  )
  const [held, setHeld] = useState(prefill.have?.index ?? "")
  /** Best first. The pickers leave out what is already used. */
  const [wants, setWants] = useState(() =>
    prefill.wants
      .map((want) => want.index)
      .filter((index) => index !== prefill.have?.index)
      .slice(0, MAX_WANTS)
  )
  const { busy, error, setError, run } = useAction()
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (!focus) return
    headingRef.current?.focus({ preventScroll: true })
    // Matches above it can push the form they asked for off the screen.
    headingRef.current?.closest("form")?.scrollIntoView?.({ block: "nearest" })
  }, [focus])

  const pickHeld = (index: string) => {
    setError(null)
    setHeld(index)
    setWants((all) => all.filter((want) => want !== index))
  }
  const pickModule = (next: string, index = "") => {
    if (next !== code) setWants([])
    setCode(next)
    pickHeld(index)
  }
  const editWants = (change: (all: string[]) => string[]) => {
    setError(null)
    setWants(change)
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
    const ok = await run(
      () =>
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
            ),
      joins ? "Added to your request" : "Request posted"
    )
    if (!ok) return
    // A reload must not fill the form with what was just posted.
    replaceSearchParams(SWAP_PATH, "tab=mine")
    onPosted()
  }

  const cancel = onCancel && (
    <Button
      type="button"
      variant="outline"
      className={controlOnCard}
      onClick={onCancel}>
      Cancel
    </Button>
  )
  const picker = { code, semester, seasonIndexes }

  return (
    <form
      noValidate
      className={cn(cardVariants(), CARD_ROWS, "scroll-mt-28 scroll-mb-6")}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}>
      <SectionHeading
        as="h3"
        ref={headingRef}
        tabIndex={-1}
        className="px-5 py-4 outline-none">
        New swap request
      </SectionHeading>

      {live.length >= MAX_LIVE_REQUESTS ? (
        <div className="space-y-3 px-5 py-4">
          <p className="text-muted-foreground text-sm">
            You already have {MAX_LIVE_REQUESTS} requests, the most allowed.
            Cancel one to post another.
          </p>
          {cancel}
        </div>
      ) : isLoading ? (
        <div className={CARD_ROWS} aria-label="Loading indexes">
          {["max-w-md", "max-w-52", "max-w-52"].map((width, i) => (
            <div
              key={i}
              className="grid gap-x-6 gap-y-3 px-5 py-4 md:grid-cols-[13rem_minmax(0,1fr)]">
              <div className="flex h-5 items-center md:mt-2">
                <Skeleton className="h-4 w-28" />
              </div>
              <Skeleton className={cn("h-9", width)} />
            </div>
          ))}
        </div>
      ) : (
        <>
          <Field label="Module">
            <div className="max-w-md">
              <ModulePicker
                label="Module"
                value={code}
                seasonIndexes={seasonIndexes}
                onChange={(next) => pickModule(next)}
                onPickIndex={(ref) => pickModule(ref.code, ref.index)}
              />
            </div>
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
          <div className="space-y-3 px-5 py-4">
            <p className="text-muted-foreground text-sm">
              We email you when you have a match, or when an index you want gets
              a vacancy and you can take it without a swap.
            </p>
            <FieldError error={error} />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={busy}>
                Post request
              </Button>
              {cancel}
            </div>
          </div>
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
