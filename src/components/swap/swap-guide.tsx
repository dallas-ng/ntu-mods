"use client"

import { MAX_WANTS } from "@/lib/swap/config"
import type { SwapBoard } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import { ModalFooter, ModalNote } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { ToolSteps } from "@/components/tools/tool-steps"

import { sgtDay } from "./utils"

const steps = (board: SwapBoard | null) => [
  {
    title: "Post what you have and want",
    body: `Sign in with your NTU email, then pick your index and up to ${MAX_WANTS} you want in the same module.`
  },
  {
    title: "We find your match",
    body: "We look for a student who has what you want and wants what you have, and email you when we find one. We also email you if an index you want gets a vacancy."
  },
  {
    title: "You both accept",
    body: "You only see each other's contact once you both accept."
  },
  {
    title: "Swap in STARS together",
    body:
      "Message each other, swap in STARS" +
      (board?.addDropAt ? ` from ${sgtDay(board.addDropAt)}` : "") +
      ", then press Swap done here."
  }
]

/** How Index Marketplace works, for someone new or reopening it. */
const SwapGuide = ({
  board,
  open,
  onClose
}: {
  board: SwapBoard | null
  open: boolean
  onClose: () => void
}) => (
  <ResponsiveModal
    open={open}
    onOpenChange={(next) => !next && onClose()}
    nested={false}
    focusPanel
    showDescription
    title="How Index Marketplace works"
    description="Got the wrong class index? Swap it with a student who wants yours.">
    <div className="space-y-4">
      <ToolSteps compact steps={steps(board)} />
      <ModalNote>
        We do not change your index for you. Never share your STARS password.
      </ModalNote>
      <ModalFooter>
        <Button onClick={onClose}>Got it</Button>
      </ModalFooter>
    </div>
  </ResponsiveModal>
)

export default SwapGuide
