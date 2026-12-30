"use client"

import { useState } from "react"
import { ChevronDown, ChevronUp } from "lucide-react"

import { additionalInfo } from "@/lib/course-fields"
import type { DbModule } from "@/lib/server/db/types"

import { ROW_CLASS } from "./mods-info-table"

interface Props {
  module: DbModule
}

const ModsExpandableFields = ({ module }: Props) => {
  const [expanded, setExpanded] = useState(false)

  const rows = additionalInfo(module)
  const count = rows.filter(({ value }) => value).length

  if (count === 0) return null

  return (
    <div className="bg-muted overflow-hidden rounded-2xl">
      <button
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="hover:bg-accent flex w-full items-center justify-between px-5 py-3.5 transition-colors">
        <span className="flex items-center gap-2 text-sm font-semibold">
          Additional information
          <span className="bg-muted text-muted-foreground flex size-5 items-center justify-center rounded-full text-xs font-medium">
            {count}
          </span>
        </span>
        {expanded ? (
          <ChevronUp className="text-muted-foreground size-4" />
        ) : (
          <ChevronDown className="text-muted-foreground size-4" />
        )}
      </button>

      {expanded && (
        <dl className="space-y-3 border-t p-5 text-sm">
          {rows.map(({ label, value }) => (
            <div key={label} className={ROW_CLASS}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words">{value ?? "None"}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

export default ModsExpandableFields
