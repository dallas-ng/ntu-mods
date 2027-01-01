"use client"

import { useState } from "react"

import { useStarsOpensAt } from "@/hooks/use-swap-board"
import { answerMatch } from "@/hooks/use-swap-me"
import { sgtDay, singaporeDateParts } from "@/lib/singapore-time"
import type { MatchAction, MyMatch } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import { ModalFooter, ModalSection } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"

import { Deadline } from "./deadline"
import { FieldError, useAction } from "./form-parts"
import { GetNotes, IndexClasses } from "./index-row"
import OutcomeQuestion from "./outcome-question"

/**
 * The match that holds back what the student asked for, answered on the spot.
 * What they asked for follows once it is, as they left it.
 */
const AnswerFirst = ({
  match,
  then,
  semester,
  onAnswered,
  onClose
}: {
  match: MyMatch
  /** What we do next, such as "you can post your new request". */
  then: string
  semester: string
  onAnswered?: () => void
  onClose: () => void
}) => {
  const { busy, error, run } = useAction()
  const { give, get, asking, theyAccepted } = match
  const starsOpensAt = useStarsOpensAt()
  const swap = (
    <>
      then swap
      {starsOpensAt !== null && (
        <>
          {" "}
          when the add/drop period starts on{" "}
          <time dateTime={singaporeDateParts(new Date(starsOpensAt)).iso}>
            {sgtDay(starsOpensAt)}
          </time>
        </>
      )}
    </>
  )
  const answer = (action: MatchAction, done: string) =>
    void run(() => answerMatch(match.id, action), done).then(
      (ok) => ok && onAnswered?.()
    )

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      nested={false}
      focusPanel
      title={asking ? "First, did you swap?" : "You already have a match"}
      description={
        asking
          ? `Tell us how your last match went. Then ${then}.`
          : `Someone can swap ${give.code} with you. Accept or decline, then ${then}.`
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
            inModal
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
            <GetNotes give={give.index} get={get} semester={semester} />
          </ModalSection>
          <ul className="text-muted-foreground list-disc space-y-1 pl-5">
            <li>
              {theyAccepted ? (
                <>Accept: you get each other&apos;s contact, {swap}.</>
              ) : (
                <>
                  Accept: once they accept too, you get each other&apos;s
                  contact, {swap}.
                </>
              )}
            </li>
            <li>
              Decline: both requests open again and we look for someone else.
            </li>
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
                    ? "Match accepted. Their contact is in My swaps."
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

/**
 * `start` does `action`, once the match they owe an answer on is answered.
 * `dialog` asks for that.
 */
export function useAnswerFirst(
  owed: MyMatch | undefined,
  action: () => void,
  next: string,
  semester: string
) {
  const [asking, setAsking] = useState(false)
  return {
    start: () => (owed ? setAsking(true) : action()),
    dialog: asking && owed && (
      <AnswerFirst
        match={owed}
        then={next}
        semester={semester}
        onAnswered={() => {
          setAsking(false)
          action()
        }}
        onClose={() => setAsking(false)}
      />
    )
  }
}

export default AnswerFirst
