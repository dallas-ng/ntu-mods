"use client"

import { useState } from "react"

import { useCurrentPlan } from "@/hooks/use-current-plan"
import { answerMatch, reportMatch } from "@/hooks/use-swap-me"
import { useStarsOpensAt } from "@/hooks/use-swap-board"
import { sgtDay, sgtDayTime } from "@/lib/singapore-time"
import { swapLabel } from "@/lib/swap/share"
import { toast } from "@/lib/toast"
import { HOUR_MS, SWAP_TIMING } from "@/lib/swap/config"
import type { MyMatch, ReportReason } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { useBoundState } from "@/state/bound.state"
import { Button } from "@/components/ui/button"
import { cardVariants, chipBase } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ModalFooter, ModalSection } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { textLinkVariants } from "@/components/ui/text-link"
import { SectionHeading } from "@/components/header"

import { Deadline } from "./deadline"
import { FieldError, useAction } from "./form-parts"
import {
  BUTTON_WIDTH,
  CARD_ROWS,
  GetNotes,
  IndexRow,
  ModuleTitle,
  ON_CARD
} from "./index-row"
import { MatchContact } from "./match-contact"

const REASONS: [ReportReason, string][] = [
  ["not_holding", "They do not hold that index"],
  ["abuse", "Abuse or harassment"]
]

const CLOSED_STATUS = {
  completed: "swap done",
  declined: "declined",
  expired: "not answered in time",
  failed: "did not swap"
}

const CONFIRMS = {
  decline: {
    title: "Decline this match?",
    description:
      "Both requests open again, and we will not match you two on these indexes again.",
    label: "Decline",
    done: "Match declined"
  },
  completed: {
    title: "Is the swap done?",
    description:
      "This closes both requests. Only confirm once you have your new index.",
    label: "Swap done",
    done: "Swap marked as done"
  },
  failed: {
    title: "Did the swap not happen?",
    description:
      "Both requests open again and we look for someone else. You can no longer see each other's contact here.",
    label: "We did not swap",
    done: "Match closed"
  },
  no_reply: {
    title: "Did they never reply?",
    description:
      "Your request opens again and we look for someone else. They have to accept their next match themselves.",
    label: "They never replied",
    done: "Match closed"
  }
}

/** What went wrong with a match, or just what to report once it has closed. */
const ProblemModal = ({
  matchId,
  run,
  onClose,
  onOutcome
}: {
  matchId: string
  run: ReturnType<typeof useAction>["run"]
  onClose: () => void
  /** Offers the ways a match can fail too, while it is still on. */
  onOutcome?: (outcome: "no_reply" | "failed") => void
}) => {
  const option = (label: string, onPick: () => void) => (
    <Button
      key={label}
      variant="outline"
      className="w-full justify-start"
      onClick={() => {
        onClose()
        onPick()
      }}>
      {label}
    </Button>
  )
  const reports = REASONS.map(([reason, label]) =>
    option(
      label,
      () => void run(() => reportMatch(matchId, reason), "Report sent")
    )
  )
  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      nested={false}
      title={onOutcome ? "What went wrong?" : "Report this student"}
      description="Pick what happened."
      className="sm:max-w-sm">
      <div className="space-y-4">
        {onOutcome ? (
          <>
            <div className="space-y-2">
              {(["no_reply", "failed"] as const).map((outcome) =>
                option(CONFIRMS[outcome].label, () => onOutcome(outcome))
              )}
            </div>
            <ModalSection title="Report them">
              <div className="space-y-2">{reports}</div>
            </ModalSection>
          </>
        ) : (
          <div className="space-y-2">{reports}</div>
        )}
        <ModalFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
        </ModalFooter>
      </div>
    </ResponsiveModal>
  )
}

/** Puts the index they got in their timetable, while it has the old one. */
const useTimetableUpdate = ({ give, get }: Pick<MyMatch, "give" | "get">) => {
  const updateItemIndex = useBoundState((s) => s.updateItemIndex)
  const plan = useCurrentPlan()
  if (plan[give.code] !== give.index) return null
  return () => {
    updateItemIndex(get.code, get.index)
    toast.success(`Your timetable now has ${get.code} ${get.index}`)
  }
}

/** Thanks them for a done swap, with the timetable update one press away. */
export const useSwapDoneToast = (match: Pick<MyMatch, "give" | "get">) => {
  const update = useTimetableUpdate(match)
  return () =>
    toast.success(
      CONFIRMS.completed.done,
      update
        ? {
            duration: 10_000,
            action: { label: "Update my timetable", onClick: update }
          }
        : undefined
    )
}

/**
 * A match that has closed, which can be reported for a week if contacts went
 * out.
 */
export const ClosedMatchRow = ({ match }: { match: MyMatch }) => {
  const { busy, error, run } = useAction()
  const [reporting, setReporting] = useState(false)
  const [undoing, setUndoing] = useState(false)
  const update = useTimetableUpdate(match)
  return (
    <li className="space-y-1 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {swapLabel(match.give, match.get)}:{" "}
          <span className="text-muted-foreground">
            {match.assumed
              ? "probably swapped"
              : CLOSED_STATUS[match.status as keyof typeof CLOSED_STATUS]}
          </span>
        </span>
        <span className="text-muted-foreground flex gap-4">
          {match.status === "completed" && update && (
            <button
              type="button"
              className={textLinkVariants({ variant: "muted" })}
              onClick={update}>
              Update my timetable
            </button>
          )}
          {match.canUndo && (
            <button
              type="button"
              className={textLinkVariants({ variant: "muted" })}
              disabled={busy}
              onClick={() => setUndoing(true)}>
              It did not happen
            </button>
          )}
          {/* Declined or run out, neither was given a contact. */}
          {match.iAccepted && match.theyAccepted && (
            <button
              type="button"
              className={textLinkVariants({ variant: "muted" })}
              disabled={busy}
              onClick={() => setReporting(true)}>
              Report
            </button>
          )}
        </span>
      </div>
      <FieldError error={error} />
      {undoing && (
        <ConfirmDialog
          open
          onOpenChange={setUndoing}
          title="Reopen your request?"
          description="We look for a match for it again."
          confirmLabel="Reopen request"
          onConfirm={() =>
            run(() => answerMatch(match.id, "undo"), "Request reopened")
          }
        />
      )}
      {reporting && (
        <ProblemModal
          matchId={match.id}
          run={run}
          onClose={() => setReporting(false)}
        />
      )}
    </li>
  )
}

const MatchCard = ({
  match,
  semester
}: {
  match: MyMatch
  semester: string
}) => {
  const { busy, error, run } = useAction()
  const [confirm, setConfirm] = useState<keyof typeof CONFIRMS | null>(null)
  const [reporting, setReporting] = useState(false)
  const { give, get, contact } = match
  const accepted = match.status === "accepted"
  const starsOpensAt = useStarsOpensAt()
  const swapDone = useSwapDoneToast(match)
  const write = contact?.telegram ? "Message" : "Email"
  const tellUsBy = match.expiresAt + SWAP_TIMING.answerHours * HOUR_MS

  return (
    <li
      data-module={give.code}
      className={cn(cardVariants(), CARD_ROWS, "scroll-mt-36")}>
      <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <SectionHeading as="h3" tabIndex={-1} className="outline-none">
            {accepted
              ? "You have both accepted"
              : match.iAccepted
                ? "Waiting for them to accept"
                : "You have a match"}
          </SectionHeading>
          <p className="text-sm">
            {give.code} <ModuleTitle code={give.code} />
          </p>
        </div>
        {accepted && starsOpensAt !== null ? (
          // No countdown yet: neither of them can do anything before then.
          <span
            className={cn(
              chipBase,
              "bg-primary-subtle text-primary shrink-0 self-start text-sm font-medium"
            )}>
            Swap from {sgtDay(starsOpensAt)}
          </span>
        ) : accepted ? (
          <Deadline at={tellUsBy} label="Tell us by" />
        ) : (
          <Deadline
            at={match.expiresAt}
            label={match.iAccepted ? "They answer by" : "Answer by"}
            mine={!match.iAccepted}
          />
        )}
      </div>
      <IndexRow label="You give" {...give} semester={semester} />
      <IndexRow label="You get" {...get} semester={semester}>
        <GetNotes give={give.index} get={get} semester={semester} />
      </IndexRow>
      <div className="space-y-3 py-4">
        <p className="text-muted-foreground text-sm">
          {accepted
            ? `${starsOpensAt === null ? `${write} them, swap, then press Swap done.` : `${write} them now to plan your swap. The add/drop period starts on ${sgtDay(starsOpensAt)}: swap from then, and press Swap done by ${sgtDayTime(tellUsBy)}.`} If neither of you tells us, we assume you swapped.`
            : match.iAccepted
              ? "You accepted. We email you when they answer. If they do not in time, your request opens again."
              : `${match.theyAccepted ? "The other student has accepted. " : ""}If you do not answer in time, your request is paused.`}
        </p>

        {accepted && contact && (
          <MatchContact
            contact={contact}
            give={give}
            get={get}
            // Until they can swap, writing to each other is the next step.
            primary={starsOpensAt !== null}
          />
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {accepted ? (
            <>
              <Button
                variant="outline"
                size="sm"
                className={ON_CARD}
                disabled={busy}
                onClick={() => setReporting(true)}>
                Something went wrong
              </Button>
              <Button
                size="sm"
                disabled={busy || starsOpensAt !== null}
                onClick={() => setConfirm("completed")}>
                Swap done
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                className={cn(ON_CARD, BUTTON_WIDTH)}
                disabled={busy}
                onClick={() => setConfirm("decline")}>
                Decline
              </Button>
              {!match.iAccepted && (
                <Button
                  size="sm"
                  className={BUTTON_WIDTH}
                  disabled={busy}
                  onClick={() =>
                    run(() => answerMatch(match.id, "accept"), "Match accepted")
                  }>
                  Accept
                </Button>
              )}
            </>
          )}
        </div>
        <FieldError error={error} />
      </div>

      {confirm && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setConfirm(null)}
          title={CONFIRMS[confirm].title}
          description={CONFIRMS[confirm].description}
          confirmLabel={CONFIRMS[confirm].label}
          onConfirm={() =>
            confirm === "completed"
              ? run(() => answerMatch(match.id, confirm)).then(
                  (ok) => ok && swapDone()
                )
              : run(
                  () => answerMatch(match.id, confirm),
                  CONFIRMS[confirm].done
                )
          }
        />
      )}
      {reporting && (
        <ProblemModal
          onOutcome={setConfirm}
          matchId={match.id}
          run={run}
          onClose={() => setReporting(false)}
        />
      )}
    </li>
  )
}

export default MatchCard
