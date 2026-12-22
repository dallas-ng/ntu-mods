"use client"

import { useEffect, useRef, useState } from "react"

import {
  answerMatch,
  changeRequest,
  deleteAccount,
  saveProfile,
  signOut
} from "@/hooks/use-swap-me"
import { replaceSearchParams } from "@/hooks/use-search-params"
import { parseName, SWAP_PATH } from "@/lib/swap/config"
import type { SwapPhase } from "@/lib/swap/phase"
import type { MyMatch, MyRequest, MyWatch, SwapMe } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { cardVariants, controlOnCard } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ModalFooter } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { SectionHeading } from "@/components/header"

import { FieldError, useAction, WatchSwitch } from "./form-parts"
import { CARD_ROWS, IndexRow, ModuleTitle } from "./index-row"
import MatchCard, { ClosedMatchRow } from "./match-card"
import OutcomeQuestion from "./outcome-question"
import { ProfileFields } from "./onboarding"
import RequestForm from "./request-form"
import { ORDINALS, sameIndex, sgtDay, type Prefill } from "./utils"

type SignedIn = Extract<SwapMe, { signedIn: true }>

const statusText = (
  status: MyRequest["status"],
  phase: SwapPhase | null,
  assumed: boolean
) => {
  if (status === "matched") return "Matched"
  if (status === "stale") return "Paused: you did not answer a match in time"
  if (status === "done") return assumed ? "Probably swapped" : "Swapped"
  if (status === "cancelled") return "Cancelled"
  if (phase === "posting") return "Waiting for matching to start"
  if (phase === "ended") return "Not matched"
  return "Looking for a match"
}

/** Has a card. A matched one is told by its match, and the rest are over. */
const isWaiting = ({ status }: MyRequest) =>
  status === "open" || status === "stale"

const RequestCard = ({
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

  return (
    <li className={cn(cardVariants(), CARD_ROWS)}>
      <div className="flex items-center justify-between gap-4 px-5 py-4">
        <div className="min-w-0 space-y-0.5">
          <h3 className="text-base font-semibold">
            {have.code} <ModuleTitle code={have.code} />
          </h3>
          <p className="text-muted-foreground text-sm">
            {statusText(status, phase, false)}
          </p>
          <FieldError error={error} />
        </div>
        <div className="flex shrink-0 gap-2">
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
          <Button
            variant="outline"
            size="sm"
            className={controlOnCard}
            disabled={busy}
            aria-label="Cancel request"
            onClick={() => setConfirming(true)}>
            Cancel
          </Button>
        </div>
      </div>
      <IndexRow label="You have" {...have} semester={semester} />
      <ol className={CARD_ROWS}>
        {wants.map((want, i) => (
          <IndexRow
            as="li"
            key={want.index}
            label={wants.length > 1 ? `${ORDINALS[i]} choice` : "You want"}
            {...want}
            semester={semester}>
            {open && <WatchSwitch target={want} watches={watches} />}
          </IndexRow>
        ))}
      </ol>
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
    <div className="shrink-0">
      <Button
        ref={buttonRef}
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}>
        Settings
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

/** One asked match, with its own busy and error. */
const AskedMatch = ({ match }: { match: MyMatch }) => {
  const { busy, error, run } = useAction()
  return (
    <li className={cn(cardVariants(), "space-y-3 p-5")}>
      <OutcomeQuestion
        give={match.give}
        get={match.get}
        contact={match.contact}
        busy={busy}
        onAnswer={(action) => void run(() => answerMatch(match.id, action))}
      />
      <FieldError error={error} />
    </li>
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
  const waiting = me.requests.filter(isWaiting)
  const rest = me.requests.filter((r) => !isWaiting(r))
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

  const asked = me.matches.filter((m) => m.asking)
  // A match waiting for my answer holds back a new request, as the server does.
  const owesAnswer = matches.some(
    (m) => m.status === "proposed" && !m.iAccepted && m.expiresAt > now
  )
  const pause = useAction()

  // The answered question took focus with it.
  const wasAsked = useRef(false)
  useEffect(() => {
    if (wasAsked.current && !asked.length) rootRef.current?.focus()
    wasAsked.current = asked.length > 0
  }, [asked.length])

  // An index with its own alert button on a request card is not listed twice.
  const onCards = open ? waiting.flatMap((r) => r.wants) : []
  const watched = me.watches.filter(
    (watch) => !onCards.some((want) => sameIndex(want, watch))
  )

  const account = (
    <div className="flex items-center justify-between gap-3">
      <p className="min-w-0 text-sm break-words">
        <span className="sr-only">Signed in as </span>
        {me.email}
        <span className="text-muted-foreground max-sm:block">
          <span className="max-sm:hidden"> · </span>
          {me.autoAcceptPaused
            ? "You accept each match yourself for now."
            : me.autoAccept
              ? "Matches are accepted for you."
              : "You accept each match yourself."}
        </span>
      </p>
      <Settings me={me} />
    </div>
  )

  if (asked.length)
    return (
      <div ref={rootRef} tabIndex={-1} className="space-y-8 outline-none">
        {account}
        <section className="space-y-3">
          <p className="text-sm">Answer this to get back to your swaps.</p>
          <ul className="space-y-3">
            {asked.map((match) => (
              <AskedMatch key={match.id} match={match} />
            ))}
          </ul>
        </section>
      </div>
    )

  return (
    <div ref={rootRef} tabIndex={-1} className="space-y-8 outline-none">
      <p className="sr-only" aria-live="polite">
        {matches.length
          ? `You have ${matches.length} ${matches.length === 1 ? "match" : "matches"}`
          : ""}
      </p>
      {account}

      {me.autoAcceptPaused && (
        <Alert role="note">
          <AlertDescription>
            <p>
              Matches are not accepted for you right now, because you were away
              for 3 days or a match said you never replied.
            </p>
            <Button
              size="sm"
              disabled={pause.busy}
              onClick={() =>
                pause.run(
                  () => saveProfile({ name: me.name, autoAccept: true }, false),
                  "Settings saved"
                )
              }>
              Turn back on
            </Button>
            <FieldError error={pause.error} />
          </AlertDescription>
        </Alert>
      )}

      {(matches.length > 0 || closed.length > 0) && (
        <section className="space-y-3">
          <SectionHeading tabIndex={-1} className="outline-none">
            Matches
          </SectionHeading>
          {matches.length > 0 && (
            <ul className="space-y-3">
              {matches.map((match) => (
                <MatchCard key={match.id} match={match} semester={semester} />
              ))}
            </ul>
          )}
          {closed.length > 0 && (
            <ul className={cn(cardVariants(), CARD_ROWS, "text-sm")}>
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
              {open && !formOpen && !owesAnswer && (
                <Button onClick={() => setFormOpen(true)}>New request</Button>
              )}
            </div>
            {waiting.length > 0 && (
              <ul className="space-y-3">
                {waiting.map((request) => (
                  <RequestCard
                    key={request.id}
                    request={request}
                    phase={phase}
                    semester={semester}
                    watches={me.watches}
                    open={open}
                  />
                ))}
              </ul>
            )}
            {rest.length > 0 && (
              <ul className={cn(cardVariants(), CARD_ROWS, "text-sm")}>
                {rest.map(({ id, have, status }) => (
                  <li
                    key={id}
                    className="flex items-center justify-between gap-4 px-5 py-3">
                    <span>
                      {have.code} {have.index}
                    </span>
                    <span className="text-muted-foreground">
                      {statusText(
                        status,
                        phase,
                        me.matches.some((m) => m.requestId === id && m.assumed)
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {open && owesAnswer && (
          <p className="text-muted-foreground text-sm">
            Answer your match first, then you can post another request.
          </p>
        )}
        {showForm && !owesAnswer && (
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
            We email you once when a full index gets a vacancy, then its alert
            turns off.
          </p>
          <ul className={cn(cardVariants(), CARD_ROWS)}>
            {watched.map((watch) => (
              <IndexRow
                as="li"
                key={`${watch.code}:${watch.index}`}
                label={watch.code}
                code={watch.code}
                index={watch.index}
                semester={semester}
                note={
                  watch.sentAt !== null && (
                    <p className="text-muted-foreground text-xs">
                      Emailed {sgtDay(watch.sentAt)}, alert off
                    </p>
                  )
                }>
                <WatchSwitch target={watch} watches={me.watches} />
              </IndexRow>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

export default Dashboard
