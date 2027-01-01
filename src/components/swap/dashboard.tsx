"use client"

import { useEffect, useRef, useState } from "react"

import {
  answerMatch,
  changeRequest,
  saveProfile,
  signOut
} from "@/hooks/use-swap-me"
import { sgtDay, sgtDayTime, singaporeDateParts } from "@/lib/singapore-time"
import { parseName } from "@/lib/swap/config"
import { choicesOf } from "@/lib/swap/choices"
import type { SwapPhase } from "@/lib/swap/phase"
import type { MyMatch, MyRequest, SignedIn } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { cardVariants } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ModalOption } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { SectionHeading } from "@/components/header"

import { useAnswerFirst } from "./answer-first"
import { ChoiceChips } from "./choice-chips"
import { FieldError, SETTING_ROW, useAction } from "./form-parts"
import IndexPeek from "./index-peek"
import {
  BUTTON_WIDTH,
  CARD_ROWS,
  FreeNow,
  IndexChips,
  ModuleTitle,
  ON_CARD
} from "./index-row"
import MatchCard, { ClosedMatchRow, useSwapDoneToast } from "./match-card"
import NextSwap from "./next-swap"
import OutcomeQuestion from "./outcome-question"
import { AutoAcceptField, NameField } from "./onboarding"
import { ShareButton } from "./share-swap"
import TelegramField from "./telegram-field"
import { useNow } from "./use-now"
import { betterChoices, owesAnswer } from "./utils"

const statusText = (status: MyRequest["status"], phase: SwapPhase | null) => {
  if (phase === "ended") return "Not matched. The add/drop period is over."
  if (status === "stale")
    return "Paused, as you did not answer a match in time."
  return null
}

/** Has a row. A matched or finished one is told by its match. */
const isWaiting = ({ status }: MyRequest) =>
  status === "open" || status === "stale"

/** The latest vacancy we emailed about, of one choice's indexes. */
const lastEmailed = (wants: MyRequest["wants"], indexes: string[]) =>
  wants
    .flatMap(({ index, vacancyEmailedAt: at }) =>
      at !== null && indexes.includes(index) ? [{ index, at }] : []
    )
    .sort((a, b) => b.at - a.at)[0]

const RequestRow = ({
  request,
  phase,
  semester,
  open,
  owed,
  onEdit
}: {
  request: MyRequest
  phase: SwapPhase | null
  semester: string
  open: boolean
  /** The match to answer before this can reopen. */
  owed: MyMatch | undefined
  onEdit: (request: MyRequest) => void
}) => {
  const { busy, error, run } = useAction()
  const [confirming, setConfirming] = useState(false)
  const { have, wants, status } = request
  const choices = choicesOf(wants)
  const { start: reopen, dialog } = useAnswerFirst(
    owed,
    () => void run(() => changeRequest(request, "reopen"), "Request reopened"),
    `we reopen your request for ${have.code}`,
    semester
  )

  const paused = statusText(status, phase)

  return (
    <li
      data-module={have.code}
      // Clear of the navbar, and the first with its section heading in view.
      className="grid scroll-mt-24 gap-x-4 gap-y-3 py-4 text-sm first:scroll-mt-48 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0 sm:self-center">
        <h3 tabIndex={-1} className="font-semibold outline-none">
          {have.code} <ModuleTitle code={have.code} />
        </h3>
        {paused && <p className="text-muted-foreground">{paused}</p>}
        <FieldError error={error} />
      </div>
      <div className="space-y-3 sm:col-span-2">
        <div className="flex flex-wrap gap-x-8 gap-y-2">
          <IndexChips label="You have" labelClassName="sm:w-auto">
            <IndexPeek {...have} semester={semester} />
          </IndexChips>
          <IndexChips label="You want" labelClassName="sm:w-auto">
            <ChoiceChips
              code={have.code}
              choices={choices}
              have={have.index}
              semester={semester}
            />
          </IndexChips>
        </div>
        {open &&
          status === "open" &&
          choices.map(({ indexes }) => (
            <FreeNow
              key={indexes[0]}
              code={have.code}
              indexes={indexes}
              semester={semester}
              emailed={lastEmailed(wants, indexes)}
            />
          ))}
      </div>
      {/* Last on phones, where the title needs the whole width. */}
      <div className="flex justify-end gap-2 sm:col-start-2 sm:row-start-1 sm:self-center">
        {status === "stale" && open && (
          <Button
            size="sm"
            className={BUTTON_WIDTH}
            disabled={busy}
            onClick={reopen}>
            Reopen
          </Button>
        )}
        {open && status === "open" && <ShareButton request={request} />}
        {open && isWaiting(request) && (
          <Button
            variant="outline"
            size="sm"
            className={cn(ON_CARD, BUTTON_WIDTH)}
            disabled={busy}
            aria-label="Edit request"
            onClick={() => onEdit(request)}>
            Edit
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          className={cn(ON_CARD, BUTTON_WIDTH)}
          disabled={busy}
          aria-label="Cancel request"
          onClick={() => setConfirming(true)}>
          Cancel
        </Button>
      </div>
      {dialog}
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
            run(() => changeRequest(request, "cancel"), "Request cancelled")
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
      () => saveProfile({ name: me.name, autoAccept }, "auto_accept"),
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
              saveProfile({ name: parsed, autoAccept: me.autoAccept }, "name"),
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
  const leave = useAction()
  const buttonRef = useRef<HTMLButtonElement>(null)

  return (
    <div className="shrink-0">
      <Button
        ref={buttonRef}
        variant="outline"
        size="sm"
        className={BUTTON_WIDTH}
        onClick={() => setOpen(true)}>
        Settings
      </Button>
      {!open && <FieldError error={leave.error} />}
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          buttonRef.current?.focus()
        }}
        nested={false}
        title="Swap settings">
        <div className="space-y-4">
          {/* Mounted with the modal, so it reads `me` afresh on each open. */}
          <ProfileSettings me={me} />
          <div className="space-y-4 border-t pt-4">
            <TelegramField />
            <ModalOption
              title="Signed in"
              hint={
                <>
                  <span className="wrap-anywhere">{me.email}</span>
                  <span className="block">
                    Your account is deleted automatically on{" "}
                    <time
                      dateTime={singaporeDateParts(new Date(me.expiresAt)).iso}>
                      {sgtDay(me.expiresAt)}
                    </time>
                    .
                  </span>
                </>
              }
              className={SETTING_ROW}>
              <Button
                variant="outline"
                className="w-24"
                disabled={leave.busy}
                onClick={() => leave.run(signOut)}>
                Sign out
              </Button>
            </ModalOption>
          </div>
          <FieldError error={leave.error} />
        </div>
      </ResponsiveModal>
    </div>
  )
}

/** One asked match, with its own busy and error. */
const AskedMatch = ({ match }: { match: MyMatch }) => {
  const { busy, error, run } = useAction()
  const swapDone = useSwapDoneToast(match)
  return (
    <li className={cn(cardVariants(), "space-y-3 p-5")}>
      <OutcomeQuestion
        give={match.give}
        get={match.get}
        contact={match.contact}
        deadline={match.expiresAt}
        busy={busy}
        onAnswer={(action) =>
          void run(() => answerMatch(match.id, action)).then(
            (ok) => ok && action === "completed" && swapDone()
          )
        }
      />
      <FieldError error={error} />
    </li>
  )
}

const HEADING_ROW = "flex items-center justify-between gap-3"

const Dashboard = ({
  me,
  semester,
  phase,
  open,
  closedNote,
  focus,
  target,
  onTargetShown,
  onEdit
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
  onEdit: (request: MyRequest) => void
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
  const [mountedAt] = useState(Date.now)
  const now = useNow() ?? mountedAt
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

  // Beside the first heading.
  const settings = <Settings me={me} />

  if (asked.length)
    return (
      <div ref={rootRef} tabIndex={-1} className="space-y-8 outline-none">
        <section aria-label="Matches to answer" className="space-y-3">
          <div className={HEADING_ROW}>
            <p className="text-sm">Answer this to get back to your swaps.</p>
            {settings}
          </div>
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
                  () =>
                    saveProfile(
                      { name: me.name, autoAccept: true },
                      "auto_accept"
                    ),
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
          <div className={HEADING_ROW}>
            <SectionHeading tabIndex={-1} className="outline-none">
              My matches
            </SectionHeading>
            {settings}
          </div>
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
        <section className="space-y-4">
          <div className="space-y-2">
            <div className={HEADING_ROW}>
              <SectionHeading tabIndex={-1} className="outline-none">
                My requests
              </SectionHeading>
              {!matches.length && settings}
            </div>
            <p className="text-muted-foreground text-sm">
              {!open ? (
                `New requests are not open right now. ${closedNote}`
              ) : !waiting.length ? (
                "No requests yet. Post the index you have and the ones you want. We email you when there is a match."
              ) : me.contactLimit ? (
                me.contactLimit.until === null ? (
                  "You have been matched with as many students as we allow this semester, so we are not looking for more."
                ) : (
                  <>
                    You have been matched with as many students as we allow in a
                    day. We look for more from{" "}
                    <time
                      dateTime={new Date(me.contactLimit.until).toISOString()}>
                      {sgtDayTime(me.contactLimit.until)}
                    </time>
                    .
                  </>
                )
              ) : (
                waiting.some(({ status }) => status === "open") &&
                `We are looking for a match${me.autoAccept && !me.autoAcceptPaused ? " and will accept it for you" : ""}. We email you when there is one, or when an index you want gets a vacancy.`
              )}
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
                  onEdit={onEdit}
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
