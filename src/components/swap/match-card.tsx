"use client"

import { useState } from "react"

import { answerMatch, reportMatch } from "@/hooks/use-swap-me"
import type { MyMatch, ReportReason } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button, buttonVariants } from "@/components/ui/button"
import { cardVariants, controlOnCard } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { CopyButton } from "@/components/ui/copy-button"
import { ModalFooter } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { textLinkVariants } from "@/components/ui/text-link"
import { SectionHeading } from "@/components/header"

import { FieldError, useAction } from "./form-parts"
import { sgtDayTime } from "./utils"

const REASONS: [ReportReason, string][] = [
  ["no_reply", "They did not reply"],
  ["not_holding", "They do not hold that index"],
  ["abuse", "Abuse or harassment"]
]

const CLOSED_STATUS = {
  completed: "swap done",
  declined: "declined",
  expired: "not answered in time",
  failed: "fell through"
}

const CONFIRMS = {
  decline: {
    title: "Decline this match?",
    description: "The other student is told it is off.",
    label: "Decline",
    done: "Match declined"
  },
  completed: {
    title: "Is the swap done?",
    description: "Only confirm once you hold your new index in STARS.",
    label: "Swap done",
    done: "Swap marked as done"
  },
  failed: {
    title: "Did it fall through?",
    description: "This closes the match and removes the contact details.",
    label: "It fell through",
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
  return (
    <li className="space-y-1 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {match.give.code} {match.give.index} for {match.get.code}{" "}
          {match.get.index}:{" "}
          <span className="text-muted-foreground">
            {CLOSED_STATUS[match.status as keyof typeof CLOSED_STATUS]}
          </span>
        </span>
        <button
          type="button"
          className={textLinkVariants({ variant: "action" })}
          disabled={busy}
          onClick={() => setReporting(true)}>
          Report
        </button>
      </div>
      <FieldError error={error} />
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

const MatchCard = ({ match }: { match: MyMatch }) => {
  const { busy, error, run } = useAction()
  const [confirm, setConfirm] = useState<keyof typeof CONFIRMS | null>(null)
  const [reporting, setReporting] = useState(false)
  const { give, get, contact } = match
  const accepted = match.status === "accepted"
  const subject = `Index swap: ${give.code} ${give.index} for ${get.code} ${get.index}`

  return (
    <li className={cn(cardVariants(), "space-y-3 p-5")}>
      <SectionHeading as="h3">
        {accepted ? "Match accepted" : "You have a match"}
      </SectionHeading>
      <p className="text-sm">
        You give{" "}
        <strong>
          {give.code} {give.index}
        </strong>{" "}
        and get{" "}
        <strong>
          {get.code} {get.index}
        </strong>
        .
      </p>
      <p className="text-muted-foreground text-xs">
        {accepted
          ? `Confirm by ${sgtDayTime(match.expiresAt)}`
          : match.iAccepted
            ? `You accepted. Waiting for the other student until ${sgtDayTime(match.expiresAt)}.`
            : `${match.theyAccepted ? "The other student has accepted. " : ""}Answer by ${sgtDayTime(match.expiresAt)}`}
      </p>

      {accepted && contact && (
        <div className="bg-background space-y-2 rounded-lg p-3">
          <p className="text-sm break-all">
            {contact.name && (
              <span className="block font-medium">{contact.name}</span>
            )}
            {contact.email}
          </p>
          <div className="flex flex-wrap gap-2">
            <CopyButton label value={contact.email} variant="outline" />
            <a
              className={buttonVariants({ variant: "outline", size: "xs" })}
              href={`mailto:${contact.email}?subject=${encodeURIComponent(subject)}`}>
              Email them
            </a>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {accepted ? (
          <>
            <Button disabled={busy} onClick={() => setConfirm("completed")}>
              Swap done
            </Button>
            <Button
              variant="outline"
              className={controlOnCard}
              disabled={busy}
              onClick={() => setConfirm("failed")}>
              It fell through
            </Button>
            <button
              type="button"
              className={cn(
                textLinkVariants({ variant: "action" }),
                "ml-2 text-sm"
              )}
              disabled={busy}
              onClick={() => setReporting(true)}>
              Report
            </button>
          </>
        ) : (
          <>
            {!match.iAccepted && (
              <Button
                disabled={busy}
                onClick={() =>
                  run(() => answerMatch(match.id, "accept"), "Match accepted")
                }>
                Accept
              </Button>
            )}
            <Button
              variant="outline"
              className={controlOnCard}
              disabled={busy}
              onClick={() => setConfirm("decline")}>
              Decline
            </Button>
          </>
        )}
      </div>
      <FieldError error={error} />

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
