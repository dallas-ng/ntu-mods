"use client"

import type { IndexRef, MyMatch } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { buttonVariants } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"

import { ON_CARD } from "./index-row"
import { swapLabel } from "./utils"

/** The other student's details, while both have accepted. */
export const MatchContact = ({
  contact,
  give,
  get,
  primary = false
}: {
  contact: NonNullable<MyMatch["contact"]>
  give: IndexRef
  get: IndexRef
  /** Emailing them is the main thing to do here. */
  primary?: boolean
}) => {
  const subject = `Index Marketplace: ${swapLabel(give, get)}`
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm break-all">
        {contact.name && (
          <span className="block font-medium">{contact.name}</span>
        )}
        {contact.email}
      </p>
      <div className="ml-auto flex gap-2">
        <CopyButton
          label
          value={contact.email}
          variant="outline"
          className={ON_CARD}
        />
        <a
          className={cn(
            buttonVariants({
              variant: primary ? "default" : "outline",
              size: "xs"
            }),
            !primary && ON_CARD
          )}
          href={`mailto:${contact.email}?subject=${encodeURIComponent(subject)}`}>
          Email them
        </a>
      </div>
    </div>
  )
}
