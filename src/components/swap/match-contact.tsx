"use client"

import type { IndexRef, MyMatch } from "@/lib/swap/types"
import { buttonVariants } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"

/** The other student's details, while both have accepted. */
export const MatchContact = ({
  contact,
  give,
  get
}: {
  contact: NonNullable<MyMatch["contact"]>
  give: IndexRef
  get: IndexRef
}) => {
  const subject = `Index swap: ${give.code} ${give.index} for ${get.code} ${get.index}`
  return (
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
  )
}
