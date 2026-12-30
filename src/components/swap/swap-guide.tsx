"use client"

import { sgtDay } from "@/lib/singapore-time"
import { MAX_WANTS } from "@/lib/swap/config"
import type { SwapBoard } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import { ModalFooter, ModalNote } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import SwapVideo from "@/components/swap/swap-video"
import { ToolSteps } from "@/components/tools/tool-steps"

const steps = (board: SwapBoard | null) => [
  {
    title: "Post what you have and want",
    body: `Sign in with your NTU email. Pick your index and up to ${MAX_WANTS} you want in the same module.`
  },
  {
    title: "Get matched",
    body: "We email you when a student has what you want and wants what you have, or when an index you want has a vacancy."
  },
  {
    title: "Agree the swap",
    body:
      "Once you both accept, you see each other's contact." +
      (board?.phase === "add_drop"
        ? ""
        : " You can do this before the add/drop period.")
  },
  {
    title: "Swap in the add/drop period",
    body:
      (board?.addDropAt && board.phase !== "add_drop"
        ? `It starts on ${sgtDay(board.addDropAt)}. `
        : "") + "Swap with each other, then press Swap done here."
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
    // Read to the end once: only Got it closes it.
    blocking
    nested={false}
    focusPanel
    showDescription
    title="How Index Marketplace works"
    description="Got the wrong index? Swap it with a student who wants yours."
    className="max-h-[calc(100dvh-4rem)] sm:max-w-2xl"
    footer={
      <ModalFooter>
        <Button onClick={onClose}>Got it</Button>
      </ModalFooter>
    }>
    <div className="space-y-4">
      <SwapVideo />
      <ToolSteps compact steps={steps(board)} />
      <ModalNote>
        We do not change your index for you. Never share your NTU password.
      </ModalNote>
    </div>
  </ResponsiveModal>
)

export default SwapGuide
