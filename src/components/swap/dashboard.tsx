"use client"

import { useEffect, useRef, useState } from "react"

import {
  changeRequest,
  deleteAccount,
  saveProfile,
  signOut
} from "@/hooks/use-swap-me"
import { replaceSearchParams } from "@/hooks/use-search-params"
import { parseName, SWAP_PATH } from "@/lib/swap/config"
import type { SwapPhase } from "@/lib/swap/phase"
import type { MyRequest, MyWatch, SwapMe } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { cardVariants, controlOnCard } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ModalFooter } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { SectionHeading } from "@/components/header"

import { FieldError, useAction, WatchButton } from "./form-parts"
import { IndexVacancy } from "./index-vacancy"
import MatchCard, { ClosedMatchRow } from "./match-card"
import { ProfileFields } from "./onboarding"
import RequestForm from "./request-form"
import { sameIndex, sgtDay, type Prefill } from "./utils"

type SignedIn = Extract<SwapMe, { signedIn: true }>

const statusText = (status: MyRequest["status"], phase: SwapPhase | null) => {
  if (status === "matched") return "Matched"
  if (status === "stale") return "Paused: you did not answer a match in time"
  if (status === "done") return "Swapped"
  if (status === "cancelled") return "Cancelled"
  if (phase === "posting") return "Waiting for matching to start"
  if (phase === "ended") return "Not matched"
  return "Looking for a match"
}

const RequestRow = ({
  request,
  phase,
  semester,
  watches,
  open
}: {
  request: MyRequest
  phase: SwapPhase | null
  semester: string
  watches: MyWatch[]
  open: boolean
}) => {
  const { busy, error, run } = useAction()
  const [confirming, setConfirming] = useState(false)
  const { have, wants, status, id } = request
  const live = status === "open" || status === "matched" || status === "stale"

  return (
    <li className={cn(cardVariants(), "space-y-3 p-4 text-sm")}>
      <div>
        <SectionHeading as="h3">
          {have.code} {have.index}
        </SectionHeading>
        <p className="text-muted-foreground">{statusText(status, phase)}</p>
      </div>
      <p className="font-medium">You want</p>
      <ol className="-mt-2 divide-y">
        {wants.map((want) => (
          <li
            key={`${want.code}:${want.index}`}
            className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 py-2">
            <span>
              {want.code} {want.index}{" "}
              {live && <IndexVacancy {...want} semester={semester} />}
            </span>
            {live && open && (
              <span className="flex items-center gap-2">
                <WatchButton
                  target={want}
                  watches={watches}
                  source="swap_page"
                  label
                />
              </span>
            )}
          </li>
        ))}
      </ol>
      {live && (
        <div className="flex gap-2">
          {status === "stale" && open && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                run(() => changeRequest(id, "reopen"), "Request reopened")
              }>
              Reopen
            </Button>
          )}
          {/* A matched request is answered from its match instead. */}
          {status !== "matched" && (
            <Button
              variant="outline"
              size="sm"
              className={controlOnCard}
              disabled={busy}
              onClick={() => setConfirming(true)}>
              Cancel request
            </Button>
          )}
        </div>
      )}
      <FieldError error={error} />
      {confirming && (
        <ConfirmDialog
          open
          onOpenChange={setConfirming}
          title="Cancel this request?"
          description="It comes off the board and is no longer matched."
          confirmLabel="Cancel request"
          destructive
          onConfirm={() =>
            run(() => changeRequest(id, "cancel"), "Request cancelled")
          }
        />
      )}
    </li>
  )
}

const SettingsForm = ({
  me,
  onSaved
}: {
  me: SignedIn
  onSaved: () => void
}) => {
  const [name, setName] = useState(me.name ?? "")
  const [autoAccept, setAutoAccept] = useState(me.autoAccept)
  const [nameError, setNameError] = useState(false)
  const save = useAction()

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={async (event) => {
        event.preventDefault()
        const parsed = parseName(name)
        setNameError(parsed === undefined)
        if (parsed === undefined) return
        const ok = await save.run(
          () => saveProfile({ name: parsed, autoAccept }, false),
          "Settings saved"
        )
        if (ok) onSaved()
      }}>
      <ProfileFields
        name={name}
        autoAccept={autoAccept}
        nameError={nameError}
        onName={setName}
        onAutoAccept={setAutoAccept}
      />
      <p className="text-muted-foreground text-sm">
        We delete this account and its requests on {sgtDay(me.expiresAt)}.
      </p>
      <FieldError error={save.error} />
      <ModalFooter>
        <Button type="submit" disabled={save.busy}>
          Save
        </Button>
      </ModalFooter>
    </form>
  )
}

const Settings = ({ me }: { me: SignedIn }) => {
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const leave = useAction()
  const buttonRef = useRef<HTMLButtonElement>(null)

  return (
    <div>
      <Button ref={buttonRef} variant="outline" onClick={() => setOpen(true)}>
        Swap settings
      </Button>
      {!open && <FieldError error={leave.error} />}
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (!deleting) buttonRef.current?.focus()
        }}
        nested={false}
        title="Swap settings">
        <div className="space-y-4">
          {/* Mounted with the modal, so it reads `me` afresh on each open. */}
          <SettingsForm me={me} onSaved={() => setOpen(false)} />
          <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
            <Button
              variant="outline"
              disabled={leave.busy}
              onClick={() => leave.run(signOut)}>
              Sign out
            </Button>
            <Button
              variant="ghost"
              className="text-destructive hover:text-destructive"
              disabled={leave.busy}
              onClick={() => {
                setDeleting(true)
                setOpen(false)
              }}>
              Delete everything
            </Button>
          </div>
          <FieldError error={leave.error} />
        </div>
      </ResponsiveModal>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete everything?"
        description="Your account, requests, matches and watched indexes are deleted now. This cannot be undone."
        confirmLabel="Delete everything"
        destructive
        onConfirm={() => leave.run(deleteAccount, "Everything deleted")}
      />
    </div>
  )
}

const Dashboard = ({
  me,
  semester,
  phase,
  open,
  prefill,
  prefillNonce,
  focus
}: {
  me: SignedIn
  semester: string
  phase: SwapPhase | null
  /** Posting, reopening and watching are allowed. */
  open: boolean
  prefill: Prefill
  prefillNonce: number
  focus: boolean
}) => {
  const rootRef = useRef<HTMLDivElement>(null)
  const requestsRef = useRef<HTMLHeadingElement>(null)
  const prefilled = prefill.have !== null || prefill.wants.length > 0
  // With no requests the form always shows; otherwise it is asked for.
  const [formOpen, setFormOpen] = useState(prefilled)
  const [seenNonce, setSeenNonce] = useState(prefillNonce)
  if (prefillNonce !== seenNonce) {
    setSeenNonce(prefillNonce)
    if (prefilled) setFormOpen(true)
  }
  const hasRequests = me.requests.length > 0
  const showForm = open && (formOpen || !hasRequests)

  useEffect(() => {
    if (!focus || (prefilled && open)) return
    const root = rootRef.current
    const first = root?.querySelector<HTMLElement>("h2, h3")
    ;(first ?? root)?.focus()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Focus goes back to the list once the form has closed.
  const [closes, setCloses] = useState(0)
  useEffect(() => {
    if (closes) requestsRef.current?.focus()
  }, [closes])
  const closeForm = () => {
    setFormOpen(false)
    setCloses((n) => n + 1)
  }

  // Matches waiting on this student come first, then the rest.
  const matches = me.matches
    .filter((m) => m.status === "proposed" || m.status === "accepted")
    .sort(
      (a, b) =>
        Number(a.status !== "proposed" || a.iAccepted) -
        Number(b.status !== "proposed" || b.iAccepted)
    )
  // The server accepts reports for a week after a match closes.
  const [now] = useState(Date.now)
  const closed = me.matches.filter(
    (m) => m.closedAt !== null && m.closedAt > now - 7 * 86_400_000
  )
  const live = me.requests.filter(
    (r) => r.status !== "done" && r.status !== "cancelled"
  ).length

  // An index with its own alert button on a request card is not listed twice.
  const onCards = open
    ? me.requests
        .filter((r) => r.status !== "done" && r.status !== "cancelled")
        .flatMap((r) => r.wants)
    : []
  const watched = me.watches.filter(
    (watch) => !onCards.some((want) => sameIndex(want, watch))
  )

  return (
    <div ref={rootRef} tabIndex={-1} className="space-y-8 outline-none">
      <p className="sr-only" aria-live="polite">
        {matches.length
          ? `You have ${matches.length} ${matches.length === 1 ? "match" : "matches"}`
          : ""}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 text-sm">
          <p className="break-words">Signed in as {me.email}</p>
          <p className="text-muted-foreground">
            {me.autoAccept
              ? "Matches are accepted for you."
              : "You accept each match yourself."}
          </p>
        </div>
        <Settings me={me} />
      </div>

      {(matches.length > 0 || closed.length > 0) && (
        <section className="space-y-3">
          <SectionHeading tabIndex={-1} className="outline-none">
            Matches
          </SectionHeading>
          {matches.length > 0 && (
            <ul className="space-y-3">
              {matches.map((match) => (
                <MatchCard key={match.id} match={match} />
              ))}
            </ul>
          )}
          {closed.length > 0 && (
            <ul className={cn(cardVariants(), "divide-y px-4 text-sm")}>
              {closed.map((match) => (
                <ClosedMatchRow key={match.id} match={match} />
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="space-y-3">
        {hasRequests && (
          <>
            <div className="flex items-center justify-between gap-3">
              <SectionHeading
                ref={requestsRef}
                tabIndex={-1}
                className="outline-none">
                My requests
              </SectionHeading>
              {open && !formOpen && (
                <Button onClick={() => setFormOpen(true)}>New request</Button>
              )}
            </div>
            <ul className="grid gap-3 md:grid-cols-2">
              {me.requests.map((request) => (
                <RequestRow
                  key={request.id}
                  request={request}
                  phase={phase}
                  semester={semester}
                  watches={me.watches}
                  open={open}
                />
              ))}
            </ul>
          </>
        )}
        {showForm && (
          <RequestForm
            key={prefillNonce}
            semester={semester}
            prefill={prefill}
            matchingOpen={phase === "matching"}
            liveRequests={live}
            focus={formOpen}
            onPosted={closeForm}
            onCancel={
              hasRequests
                ? () => {
                    // So picking the same swap on Browse opens the form again.
                    replaceSearchParams(SWAP_PATH, "tab=mine")
                    closeForm()
                  }
                : undefined
            }
          />
        )}
        {!open && (
          <p className="text-muted-foreground text-sm">
            New requests are not open right now.
          </p>
        )}
      </section>

      {watched.length > 0 && (
        <section className="space-y-3">
          <SectionHeading tabIndex={-1} className="outline-none">
            Vacancy alerts
          </SectionHeading>
          <p className="text-muted-foreground text-sm">
            We email you when one of these has a vacancy.
          </p>
          <ul className={cn(cardVariants(), "divide-y px-4 text-sm")}>
            {watched.map((watch) => (
              <li
                key={`${watch.code}:${watch.index}`}
                className="flex items-center justify-between gap-3 py-3">
                <span>
                  {watch.code} {watch.index}{" "}
                  <IndexVacancy {...watch} semester={semester} />
                </span>
                <span className="flex items-center gap-2">
                  <WatchButton
                    target={watch}
                    watches={me.watches}
                    source="swap_page"
                    label
                  />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

export default Dashboard
