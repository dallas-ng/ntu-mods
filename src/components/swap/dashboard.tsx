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
import { cardVariants } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ModalOption } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { SectionHeading } from "@/components/header"

import AnswerFirst from "./answer-first"
import { FieldError, useAction } from "./form-parts"
import IndexPeek from "./index-peek"
import { CARD_ROWS, FreeNow, ModuleTitle, ON_CARD } from "./index-row"
import MatchCard, { ClosedMatchRow } from "./match-card"
import NextSwap from "./next-swap"
import OutcomeQuestion from "./outcome-question"
import { AutoAcceptField, NameField, SETTING_ROW } from "./onboarding"
import TelegramField from "./telegram-field"
import { betterChoices, owesAnswer, sgtDay, sgtDayTime } from "./utils"

type SignedIn = Extract<SwapMe, { signedIn: true }>

const statusText = (status: MyRequest["status"], phase: SwapPhase | null) => {
  if (phase === "ended") return "Not matched. Add/drop is over."
  if (status === "stale")
    return "Paused, as you did not answer a match in time."
  return null
}

/** "You have" and its indexes, as the chips Browse shows them. */
const IndexChips = ({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}) => (
  <div className="flex flex-wrap items-baseline gap-1.5">
    <span className="text-muted-foreground mr-1">{label}</span>
    {children}
  </div>
)

/** Has a row. A matched or finished one is told by its match. */
const isWaiting = ({ status }: MyRequest) =>
  status === "open" || status === "stale"

const RequestRow = ({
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

  const paused = statusText(status, phase)

  return (
    <li
      data-module={have.code}
      // Clear of the navbar, and the first with its section heading in view.
      className="scroll-mt-24 space-y-3 py-4 text-sm first:scroll-mt-48">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h3 tabIndex={-1} className="font-semibold outline-none">
            {have.code} <ModuleTitle code={have.code} />
          </h3>
          {paused && <p className="text-muted-foreground">{paused}</p>}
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
            className={ON_CARD}
            disabled={busy}
            aria-label="Cancel request"
            onClick={() => setConfirming(true)}>
            Cancel
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-x-8 gap-y-2">
        <IndexChips label="You have">
          <IndexPeek {...have} semester={semester} />
        </IndexChips>
        <IndexChips label="You want">
          {wants.map(({ code, index }) => (
            <IndexPeek
              key={index}
              {...{ code, index, semester }}
              mine={have.index}
            />
          ))}
        </IndexChips>
      </div>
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
          cancelLabel="Keep it"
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
            <TelegramField className={SETTING_ROW} />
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
        description="Your account, requests and matches are deleted now. This cannot be undone. Our log of what you did stays, without your email, name or Telegram username."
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
  focus,
  target,
  onTargetShown
}: {
  me: SignedIn
  semester: string
  phase: SwapPhase | null
  /** Posting and reopening are allowed. */
  open: boolean
  /** When requests are open, for when they are not. */
  closedNote: string
  focus: boolean
  /** The module whose request to scroll to, and what to call once done. */
  target?: string | null
  onTargetShown?: () => void
}) => {
  const rootRef = useRef<HTMLDivElement>(null)
  const waiting = me.requests.filter(isWaiting)

  useEffect(() => {
    if (!focus) return
    const root = rootRef.current
    const first = root?.querySelector<HTMLElement>("h2, h3")
    ;(first ?? root)?.focus()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Waiting or matched, a module has one live request, so one place to land.
  useEffect(() => {
    if (!target) return
    const row = rootRef.current?.querySelector(`[data-module="${target}"]`)
    row?.scrollIntoView({ block: "start" })
    row?.querySelector("h3")?.focus({ preventScroll: true })
    onTargetShown?.()
  }, [target, onTargetShown])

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
      <p className="text-muted-foreground min-w-0 text-sm">
        {me.autoAcceptPaused
          ? "You accept each match yourself for now."
          : me.autoAccept
            ? "We accept matches for you."
            : "You accept each match yourself."}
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

      {/* Nothing to say once every request has its match above. */}
      {(waiting.length > 0 || !matches.length || !open) && (
        <section className="space-y-3">
          <div>
            <SectionHeading tabIndex={-1} className="outline-none">
              My requests
            </SectionHeading>
            <p className="text-muted-foreground text-sm">
              {!open
                ? `New requests are not open right now. ${closedNote}`
                : !waiting.length
                  ? "You have no requests yet. Browse to find an index you want, or start a new swap request."
                  : me.contactLimit
                    ? `You have been matched with as many students as we allow${me.contactLimit.until === null ? " this semester, so we are not looking for more." : ` in a day. We look for more from ${sgtDayTime(me.contactLimit.until)}.`}`
                    : waiting.some(({ status }) => status === "open") &&
                      "We are looking for a match. We email you when there is one, or when an index you want gets a vacancy."}
            </p>
          </div>
          {waiting.length > 0 && (
            <ul className={cn(cardVariants(), CARD_ROWS)}>
              {waiting.map((request) => (
                <RequestRow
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
        </section>
      )}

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
