"use client"

import { useState } from "react"

import { answerMatch, reportMatch } from "@/hooks/use-swap-me"
import { useStarsOpensAt } from "@/hooks/use-swap-board"
import { HOUR_MS, SWAP_TIMING } from "@/lib/swap/config"
import type { MyMatch, ReportReason } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { cardVariants } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ModalFooter } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { textLinkVariants } from "@/components/ui/text-link"
import { SectionHeading } from "@/components/header"

import { Deadline } from "./deadline"
import { FieldError, useAction } from "./form-parts"
import { CARD_ROWS, IndexRow, ModuleTitle, ON_CARD } from "./index-row"
import { MatchContact } from "./match-contact"
import { sgtDay, swapLabel } from "./utils"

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
      "This closes both requests. Only confirm once you hold your new index in STARS.",
    label: "Swap done",
    done: "Swap marked as done"
  },
  failed: {
    title: "Did the swap not happen?",
    description:
      "Both requests open again and we look for someone else. You can no longer see each other's email here.",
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

const ReportModal = ({
  onClose,
  onReport
}: {
  onClose: () => void
  onReport: (reason: ReportReason) => void
}) => (
  <ResponsiveModal
    open
    onOpenChange={(open) => !open && onClose()}
    nested={false}
    title="Report this student"
    description="Pick what happened."
    showDescription
    className="sm:max-w-sm">
    <div className="space-y-2">
      {REASONS.map(([reason, label]) => (
        <Button
          key={reason}
          variant="secondary"
          className="w-full justify-start"
          onClick={() => {
            onClose()
            onReport(reason)
          }}>
          {label}
        </Button>
      ))}
    </div>
    <ModalFooter>
      <Button variant="outline" onClick={onClose}>
        Cancel
      </Button>
    </ModalFooter>
  </ResponsiveModal>
)

/** A match that has closed, which can still be reported for a week. */
export const ClosedMatchRow = ({ match }: { match: MyMatch }) => {
  const { busy, error, run } = useAction()
  const [reporting, setReporting] = useState(false)
  const [undoing, setUndoing] = useState(false)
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
        <span className="flex gap-4">
          {match.canUndo && (
            <button
              type="button"
              className={textLinkVariants({ variant: "action" })}
              disabled={busy}
              onClick={() => setUndoing(true)}>
              It did not happen
            </button>
          )}
          <button
            type="button"
            className={textLinkVariants({ variant: "action" })}
            disabled={busy}
            onClick={() => setReporting(true)}>
            Report
          </button>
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
        <ReportModal
          onClose={() => setReporting(false)}
          onReport={(reason) =>
            void run(() => reportMatch(match.id, reason), "Report sent")
          }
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

  return (
    <li className={cn(cardVariants(), CARD_ROWS)}>
      <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <SectionHeading as="h3">
            {accepted ? "Match accepted" : "You have a match"}
          </SectionHeading>
          <p className="text-sm">
            {give.code} <ModuleTitle code={give.code} />
          </p>
        </div>
        {accepted ? (
          <Deadline
            at={match.expiresAt + SWAP_TIMING.answerHours * HOUR_MS}
            label="Tell us by"
          />
        ) : (
          <Deadline
            at={match.expiresAt}
            label={match.iAccepted ? "They answer by" : "Answer by"}
            mine={!match.iAccepted}
          />
        )}
      </div>
      <IndexRow label="You give" {...give} semester={semester} />
      <IndexRow label="You get" {...get} semester={semester} />
      <div className="space-y-3 py-4">
        <p className="text-muted-foreground text-sm">
          {accepted
            ? `Email them to arrange the swap${starsOpensAt === null ? "" : ` in STARS from ${sgtDay(starsOpensAt)}`}, then tell us how it went. If neither of you does in time, we assume you swapped and close both requests.`
            : match.iAccepted
              ? "You accepted. If the other student does not in time, your request opens again. Decline if you do not want to wait."
              : `${match.theyAccepted ? "The other student has accepted. " : ""}If you do not answer in time, it counts as not accepted and your request is paused.${starsOpensAt === null ? "" : ` You have ${SWAP_TIMING.earlyAcceptHours} hours to accept before add/drop, and ${SWAP_TIMING.acceptHours} from ${sgtDay(starsOpensAt)}.`}`}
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
              <button
                type="button"
                className={cn(
                  textLinkVariants({ variant: "action" }),
                  "mr-auto text-sm"
                )}
                disabled={busy}
                onClick={() => setReporting(true)}>
                Report
              </button>
              <Button
                variant="outline"
                className={ON_CARD}
                disabled={busy}
                onClick={() => setConfirm("no_reply")}>
                They never replied
              </Button>
              <Button
                variant="outline"
                className={ON_CARD}
                disabled={busy}
                onClick={() => setConfirm("failed")}>
                We did not swap
              </Button>
              {starsOpensAt === null && (
                <Button disabled={busy} onClick={() => setConfirm("completed")}>
                  Swap done
                </Button>
              )}
            </>
          ) : (
            <>
              <Button
                variant="outline"
                className={ON_CARD}
                disabled={busy}
                onClick={() => setConfirm("decline")}>
                Decline
              </Button>
              {!match.iAccepted && (
                <Button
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
            run(() => answerMatch(match.id, confirm), CONFIRMS[confirm].done)
          }
        />
      )}
      {reporting && (
        <ReportModal
          onClose={() => setReporting(false)}
          onReport={(reason) =>
            void run(() => reportMatch(match.id, reason), "Report sent")
          }
        />
      )}
    </li>
  )
}

export default MatchCard
