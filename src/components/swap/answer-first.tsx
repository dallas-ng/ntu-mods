"use client"

import { answerMatch } from "@/hooks/use-swap-me"
import type { MatchAction, MyMatch } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import { ModalFooter, ModalSection } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"

import { Deadline } from "./deadline"
import { FieldError, useAction } from "./form-parts"
import { IndexClasses } from "./index-row"
import OutcomeQuestion from "./outcome-question"

/**
 * The match that holds back a new request, answered on the spot. The swap the
 * student picked follows once it is.
 */
const AnswerFirst = ({
  match,
  next,
  semester,
  onClose
}: {
  match: MyMatch
  /** The swap they were about to post, such as "SC1007 10089". */
  next: string
  semester: string
  onClose: () => void
}) => {
  const { busy, error, run } = useAction()
  const { give, get, asking, theyAccepted } = match
  const answer = (action: MatchAction, done: string) =>
    void run(() => answerMatch(match.id, action), done)

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      nested={false}
      focusPanel
      title={asking ? "First, did you swap?" : "You already have a match"}
      description={
        asking
          ? `Tell us how your last match went. Then you can post your swap for ${next}.`
          : `Someone can swap ${give.code} with you. Accept or decline, then you can post your swap for ${next}.`
      }
      showDescription
      className="sm:max-w-md">
      {asking ? (
        <div className="space-y-3">
          <OutcomeQuestion
            give={give}
            get={get}
            contact={match.contact}
            heading={false}
            deadline={match.expiresAt}
            busy={busy}
            onAnswer={(action) => answer(action, "Thanks, answer saved")}
          />
          <FieldError error={error} />
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          <div className="flex">
            <Deadline at={match.expiresAt} label="Answer by" inline />
          </div>
          <ModalSection title={`You give ${give.index}`}>
            <IndexClasses {...give} semester={semester} />
          </ModalSection>
          <ModalSection title={`You get ${get.index}`}>
            <IndexClasses {...get} semester={semester} />
          </ModalSection>
          <ul className="text-muted-foreground list-disc space-y-1 pl-5">
            <li>
              {theyAccepted
                ? "Accept: you get each other's email and swap in STARS."
                : "Accept: once they accept too, you get each other's email and swap in STARS."}
            </li>
            <li>Decline: you both go back to looking for someone else.</li>
          </ul>
          <FieldError error={error} />
          <ModalFooter>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => answer("decline", "Match declined")}>
              Decline
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                answer(
                  "accept",
                  theyAccepted
                    ? "Match accepted. Their email is in My swaps."
                    : "Match accepted. We email you when they answer."
                )
              }>
              Accept
            </Button>
          </ModalFooter>
        </div>
      )}
    </ResponsiveModal>
  )
}

export default AnswerFirst
