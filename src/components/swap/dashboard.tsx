"use client"

import { useEffect, useRef, useState } from "react"

import {
  answerMatch,
  changeRequest,
  deleteAccount,
  saveProfile,
  signOut
} from "@/hooks/use-swap-me"
import { parseName } from "@/lib/swap/config"
import type { SwapPhase } from "@/lib/swap/phase"
import type { MyMatch, MyRequest, SwapMe } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { cardVariants, controlOnCard } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ModalOption } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { SectionHeading } from "@/components/header"

import AnswerFirst from "./answer-first"
import { FieldError, useAction } from "./form-parts"
import { CARD_ROWS, FreeNow, ModuleTitle } from "./index-row"
import MatchCard, { ClosedMatchRow } from "./match-card"
import NextSwap from "./next-swap"
import OutcomeQuestion from "./outcome-question"
import { AutoAcceptField, NameField, SETTING_ROW } from "./onboarding"
import { betterChoices, owesAnswer, sgtDay } from "./utils"

type SignedIn = Extract<SwapMe, { signedIn: true }>

const statusText = (status: MyRequest["status"], phase: SwapPhase | null) => {
  if (phase === "ended") return "Not matched. Add/drop is over."
  if (status === "stale")
    return "Paused, as you did not answer a match in time."
  return "Looking for a match."
}

const IndexLine = ({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}) => (
  <p className="flex gap-2">
    <span className="text-muted-foreground w-20 shrink-0">{label}</span>
    <span className="font-medium tabular-nums">{children}</span>
  </p>
)

/** Has a card. A matched or finished one is told by its match. */
const isWaiting = ({ status }: MyRequest) =>
  status === "open" || status === "stale"

const RequestCard = ({
  request,
  phase,
  semester,
  open,
  owed
}: {
  request: MyRequest
  phase: SwapPhase | null
  semester: string
  open: boolean
  /** The match to answer before this can reopen. */
  owed: MyMatch | undefined
}) => {
  const { busy, error, run } = useAction()
  const [answering, setAnswering] = useState(false)
  const reopen = () =>
    void run(() => changeRequest(id, "reopen"), "Request reopened")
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
            {statusText(status, phase)}
          </p>
          <FieldError error={error} />
        </div>
        <div className="flex shrink-0 gap-2">
          {status === "stale" && open && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => (owed ? setAnswering(true) : reopen())}>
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
      <div className="space-y-1 px-5 py-4 text-sm">
        <IndexLine label="You have">{have.index}</IndexLine>
        <IndexLine label="You want">
          {wants.map((want) => want.index).join(", ")}
        </IndexLine>
        {open &&
          status === "open" &&
          wants.map((want) => (
            <FreeNow
              key={want.index}
              code={want.code}
              index={want.index}
              semester={semester}
              emailedAt={want.vacancyEmailedAt}
            />
          ))}
      </div>
      {answering && owed && (
        <AnswerFirst
          match={owed}
          then={`we reopen your request for ${have.code}`}
          semester={semester}
          onAnswered={() => {
            setAnswering(false)
            reopen()
          }}
          onClose={() => setAnswering(false)}
        />
      )}
      {confirming && (
        <ConfirmDialog
          open
          onOpenChange={setConfirming}
          title="Cancel this request?"
          description="Other students can no longer match with it, and we stop emailing you about vacancies in the indexes you want."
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

/** Each setting saves by itself, without touching what the other one holds. */
const ProfileSettings = ({ me }: { me: SignedIn }) => {
  const [name, setName] = useState(me.name ?? "")
  const [nameError, setNameError] = useState(false)
  // Shown at once while it saves, and put back if that fails.
  const [switching, setSwitching] = useState<boolean | null>(null)
  const auto = useAction()
  const naming = useAction()
  const busy = auto.busy || naming.busy

  const toggle = async (autoAccept: boolean) => {
    if (busy) return
    setSwitching(autoAccept)
    await auto.run(
      () => saveProfile({ name: me.name, autoAccept }, false),
      autoAccept
        ? "We accept matches for you"
        : "You accept each match yourself"
    )
    setSwitching(null)
  }

  return (
    <>
      <div className="space-y-2">
        <AutoAcceptField
          checked={switching ?? me.autoAccept}
          onChange={(on) => void toggle(on)}
        />
        <FieldError error={auto.error} />
      </div>
      <form
        noValidate
        className="space-y-2 border-t pt-4"
        onSubmit={(event) => {
          event.preventDefault()
          const parsed = parseName(name)
          setNameError(parsed === undefined)
          if (parsed === undefined || busy) return
          void naming.run(
            () =>
              saveProfile({ name: parsed, autoAccept: me.autoAccept }, false),
            parsed ? "Name saved" : "Name removed"
          )
        }}>
        <NameField value={name} invalid={nameError} onChange={setName}>
          <Button type="submit" disabled={busy}>
            Save
          </Button>
        </NameField>
        <FieldError error={naming.error} />
      </form>
    </>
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
          <ProfileSettings me={me} />
          <div className="space-y-4 border-t pt-4">
            <ModalOption
              title="Signed in"
              hint={me.email}
              className={SETTING_ROW}>
              <Button
                variant="outline"
                size="sm"
                className="w-24"
                disabled={leave.busy}
                onClick={() => leave.run(signOut)}>
                Sign out
              </Button>
            </ModalOption>
            <ModalOption
              title="Delete account"
              hint={`Happens by itself on ${sgtDay(me.expiresAt)}.`}
              className={SETTING_ROW}>
              <Button
                variant="outline"
                size="sm"
                className="text-destructive hover:text-destructive w-24"
                disabled={leave.busy}
                onClick={() => {
                  setDeleting(true)
                  setOpen(false)
                }}>
                Delete
              </Button>
            </ModalOption>
          </div>
          <FieldError error={leave.error} />
        </div>
      </ResponsiveModal>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete your account?"
        description="Your account, requests and matches are deleted now. This cannot be undone."
        confirmLabel="Delete account"
        destructive
        onConfirm={() => leave.run(deleteAccount, "Account deleted")}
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
        deadline={match.expiresAt}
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
  closedNote,
  focus
}: {
  me: SignedIn
  semester: string
  phase: SwapPhase | null
  /** Posting and reopening are allowed. */
  open: boolean
  /** When requests are open, for when they are not. */
  closedNote: string
  focus: boolean
}) => {
  const rootRef = useRef<HTMLDivElement>(null)
  const waiting = me.requests.filter(isWaiting)

  useEffect(() => {
    if (!focus) return
    const root = rootRef.current
    const first = root?.querySelector<HTMLElement>("h2, h3")
    ;(first ?? root)?.focus()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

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
  const hasRequests = waiting.length > 0 || matches.length > 0
  const next = open
    ? closed
        .map((match) => ({ match, better: betterChoices(match, me.requests) }))
        .filter(({ better }) => better.length > 0)
    : []

  const asked = me.matches.filter((m) => m.asking)
  // A match waiting for my answer holds back a new request, as the server does.
  const owed = me.matches.find((m) => owesAnswer(m, now))
  const pause = useAction()

  // The answered question took focus with it.
  const wasAsked = useRef(false)
  useEffect(() => {
    if (wasAsked.current && !asked.length) rootRef.current?.focus()
    wasAsked.current = asked.length > 0
  }, [asked.length])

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
              ? "We accept matches for you."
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
              We stopped accepting matches for you, because you did nothing here
              for a day or a match said you never replied.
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

      {matches.length > 0 && (
        <section className="space-y-3">
          <SectionHeading tabIndex={-1} className="outline-none">
            My matches
          </SectionHeading>
          <ul className="space-y-3">
            {matches.map((match) => (
              <MatchCard key={match.id} match={match} semester={semester} />
            ))}
          </ul>
        </section>
      )}

      {next.map(({ match, better }) => (
        <NextSwap
          key={match.id}
          match={match}
          better={better}
          owed={owed}
          semester={semester}
        />
      ))}

      <section className="space-y-3">
        <SectionHeading tabIndex={-1} className="outline-none">
          My requests
        </SectionHeading>
        {open && waiting.some(({ status }) => status === "open") && (
          <p className="text-muted-foreground text-sm">
            We email you when you have a match, or when an index you want gets a
            vacancy.
          </p>
        )}
        {waiting.length > 0 && (
          <ul className="space-y-3">
            {waiting.map((request) => (
              <RequestCard
                key={request.id}
                request={request}
                phase={phase}
                semester={semester}
                open={open}
                owed={owed}
              />
            ))}
          </ul>
        )}
        {open && !waiting.length && (
          <p className="text-muted-foreground text-sm">
            {hasRequests
              ? "No other requests are waiting for a match."
              : "You have no requests yet. Browse to find an index you want, or start a new swap request."}
          </p>
        )}
        {!open && (
          <p className="text-muted-foreground text-sm">
            New requests are not open right now. {closedNote}
          </p>
        )}
      </section>

      {closed.length > 0 && (
        <section className="space-y-3">
          <SectionHeading tabIndex={-1} className="outline-none">
            Past matches
          </SectionHeading>
          <ul className={cn(cardVariants(), CARD_ROWS, "text-sm")}>
            {closed.map((match) => (
              <ClosedMatchRow key={match.id} match={match} />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

export default Dashboard
