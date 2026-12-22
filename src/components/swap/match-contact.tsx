"use client"

import type { IndexRef, MyMatch } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { buttonVariants } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"

import { swapLabel } from "./utils"

/** The other student's details, while both have accepted. */
export const MatchContact = ({
  contact,
  give,
  get,
  primary = false,
  className
}: {
  contact: NonNullable<MyMatch["contact"]>
  give: IndexRef
  get: IndexRef
  /** Emailing them is the main thing to do here. */
  primary?: boolean
  className?: string
}) => {
  const subject = `Index Marketplace: ${swapLabel(give, get)}`
  return (
    <div
      className={cn(
        "bg-background flex flex-wrap items-center justify-between gap-3 rounded-lg p-3",
        className
      )}>
      <p className="text-sm break-all">
        {contact.name && (
          <span className="block font-medium">{contact.name}</span>
        )}
        {contact.email}
      </p>
      <div className="ml-auto flex gap-2">
        <CopyButton label value={contact.email} variant="outline" />
        <a
          className={buttonVariants({
            variant: primary ? "default" : "outline",
            size: "xs"
          })}
          href={`mailto:${contact.email}?subject=${encodeURIComponent(subject)}`}>
          Email them
        </a>
      </div>
    </div>
  )
}
