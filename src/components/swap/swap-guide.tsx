"use client"

import { useState } from "react"

import { sgtDay } from "@/lib/singapore-time"
import { MAX_WANTS } from "@/lib/swap/config"
import type { SwapBoard } from "@/lib/swap/types"
import { Button } from "@/components/ui/button"
import { ModalFooter, ModalNote } from "@/components/ui/modal-parts"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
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

/**
 * What an index swap is and why to want one, for someone new to it; the steps
 * below say how. Silent, with its text in the picture. Only downloaded once the
 * guide opens.
 */
const GuideVideo = () => {
  const [src] = useState(
    () =>
      `/landing/index-marketplace-guide-${document.documentElement.classList.contains("dark") ? "dark" : "light"}`
  )
  const [autoPlay] = useState(
    () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  )
  return (
    <video
      className="bg-muted aspect-video w-full rounded-lg border"
      src={`${src}.mp4`}
      poster={`${src}.webp`}
      aria-label="A student swaps an 8.30am class for one in the afternoon, in 23 seconds without sound"
      autoPlay={autoPlay}
      muted
      playsInline
      controls
    />
  )
}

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
      <GuideVideo />
      <ToolSteps compact steps={steps(board)} />
      <ModalNote>
        We do not change your index for you. Never share your NTU password.
      </ModalNote>
    </div>
  </ResponsiveModal>
)

export default SwapGuide
