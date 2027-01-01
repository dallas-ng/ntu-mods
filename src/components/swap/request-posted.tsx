"use client"

import { CURRENT_SEM } from "@/lib/semester-terms"
import { sgtDay, singaporeDateParts } from "@/lib/singapore-time"
import { SWAP_TIMING } from "@/lib/swap/config"
import { choiceLabels, orList, type Choice } from "@/lib/swap/choices"
import type { SignedIn, SwapBoard } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import { ModalFooter, ModalSection } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"

import { ChoiceChips, useIndexTimes } from "./choice-chips"
import IndexPeek from "./index-peek"
import { IndexChips, ModuleTitle } from "./index-row"
import { ShareButton } from "./share-swap"

export interface Posted {
  code: string
  have: string
  wants: Choice[]
  /** Joined the request they already had for the module. */
  added: boolean
  /** That request has a match, which comes first. */
  matched: boolean
  /** Took the place of the request they edited. */
  edited?: boolean
}

/** Says a request is in and what happens next. */
const RequestPosted = ({
  posted: { code, have, wants, added, matched, edited },
  board,
  me,
  onMine,
  onClose
}: {
  posted: Posted
  board: SwapBoard | null
  me: SignedIn | null
  /** Left out when My swaps is already behind this. */
  onMine?: () => void
  onClose: () => void
}) => {
  // As the server has it: an index they added joins the ones already there.
  const request = me?.requests.find(
    (r) => r.have.code === code && r.status === "open"
  )
  const semester = board?.semester ?? CURRENT_SEM
  const labels = choiceLabels(wants, useIndexTimes(code, semester), have)
  const early = board?.phase === "early" ? board : null
  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      nested={false}
      focusPanel
      title={
        edited
          ? "Request updated"
          : added
            ? "Added to your request"
            : "Request posted"
      }
      description={
        matched ? "We try this next." : "Nothing more to do for now."
      }
      showDescription
      className="sm:max-w-md">
      <div className="space-y-4">
        <div className="bg-muted space-y-3 rounded-lg p-3 text-sm">
          <h3 className="font-semibold">
            {code} <ModuleTitle code={code} />
          </h3>
          <IndexChips label="You have">
            <IndexPeek {...{ code, semester }} index={have} />
          </IndexChips>
          <IndexChips label="You want">
            <ChoiceChips {...{ code, have, semester }} choices={wants} />
          </IndexChips>
        </div>
        <ModalSection title="What happens next">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {matched ? (
              <li>
                Finish your current match first. If that swap does not happen,
                we look for {orList(labels)} too.
              </li>
            ) : (
              <li className="break-words">
                We email {me?.email ?? "you"} when we find a match.{" "}
                {me?.autoAccept && !me.autoAcceptPaused ? (
                  "We accept it for you."
                ) : early?.addDropAt ? (
                  <>
                    You then have {SWAP_TIMING.earlyAcceptHours} hours to
                    accept, or {SWAP_TIMING.acceptHours} for a match found from{" "}
                    <time
                      dateTime={
                        singaporeDateParts(new Date(early.addDropAt)).iso
                      }>
                      {sgtDay(early.addDropAt)}
                    </time>
                    .
                  </>
                ) : (
                  `You then have ${SWAP_TIMING.acceptHours} hours to accept.`
                )}
              </li>
            )}
            {early?.addDropAt && (
              <li>
                You can agree a swap now, then swap when the add/drop period
                starts on{" "}
                <time
                  dateTime={singaporeDateParts(new Date(early.addDropAt)).iso}>
                  {sgtDay(early.addDropAt)}
                </time>
                .
              </li>
            )}
          </ul>
        </ModalSection>
        {request && (
          <ModalSection
            title="Find a match faster"
            hint="Share the link with other people. Your name and email are not shown.">
            <ShareButton request={request} label="Copy link" />
          </ModalSection>
        )}
        <ModalFooter>
          {onMine && (
            <Button variant="outline" onClick={onMine}>
              My swaps
            </Button>
          )}
          <Button onClick={onClose}>Done</Button>
        </ModalFooter>
      </div>
    </ResponsiveModal>
  )
}

export default RequestPosted
