"use client"

import { useRef } from "react"
import { Share2 } from "lucide-react"

import { track } from "@/lib/analytics"
import { BASE_URL } from "@/lib/constants"
import { choicesOf } from "@/lib/swap/choices"
import { sharePath } from "@/lib/swap/share"
import type { MyRequest } from "@/lib/swap/types"
import { toast } from "@/lib/toast"
import { CopyButton } from "@/components/ui/copy-button"

import { ON_CARD } from "./index-row"
import { SWAP_TOAST } from "./utils"

/** Copies the link to a request. Icon only on a card, `label` elsewhere. */
export const ShareButton = ({
  request: { have, wants },
  label
}: {
  request: MyRequest
  label?: string
}) => {
  const url = `${BASE_URL}${sharePath({ have, wants: choicesOf(wants) })}`
  // Pressing it again is not another share.
  const shared = useRef(false)
  return (
    <CopyButton
      value={url}
      label={label}
      icon={<Share2 />}
      variant="outline"
      {...(label
        ? { size: "default" }
        : {
            size: "icon-sm",
            className: ON_CARD,
            "aria-label": "Copy link to share",
            title: "Copy link to share"
          })}
      onCopied={() => {
        toast.success("Link copied", SWAP_TOAST)
        if (shared.current) return
        shared.current = true
        track("index_swap_shared", { module_code: have.code })
      }}
      onCopyError={() => toast.error("Could not copy the link", SWAP_TOAST)}
    />
  )
}
