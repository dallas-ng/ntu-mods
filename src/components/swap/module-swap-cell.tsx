"use client"

import { useSwapBoard } from "@/hooks/use-swap-board"
import { Skeleton } from "@/components/ui/skeleton"
import { TextLink } from "@/components/ui/text-link"

import { useNow } from "./use-now"
import { agoLabel, swapHref } from "./utils"

/** One index's swaps on the module page. */
const ModuleSwapCell = ({
  code,
  index,
  semester
}: {
  code: string
  index: string
  semester: string
}) => {
  const { board, failed } = useSwapBoard()
  const now = useNow()

  if (!board && !failed)
    return (
      <div aria-label="Loading swaps">
        <div className="flex h-6 items-center">
          <Skeleton className="h-4 w-36" />
        </div>
        <div className="flex h-4 items-center">
          <Skeleton className="h-3 w-28" />
        </div>
      </div>
    )

  const stats =
    board?.semester === semester ? board.stats[code]?.[index] : undefined
  const [offering = 0, wanted = 0, , updatedAt, takenAt] = stats ?? []
  const details =
    stats && now !== null
      ? [
          updatedAt ? agoLabel("Updated", updatedAt, now) : null,
          takenAt ? agoLabel("Last taken", takenAt, now) : null
        ].filter((d): d is string => d !== null)
      : []

  return (
    <div>
      <div className="flex h-6 items-center gap-2 whitespace-nowrap">
        <span>
          {offering || wanted
            ? `${offering} offering · ${wanted} want it`
            : "None yet"}
        </span>
        <TextLink href={swapHref({ want: { code, index } })}>Swap</TextLink>
      </div>
      <p className="text-muted-foreground min-h-4 text-xs">
        {details.map((detail, i) => (
          <span key={detail} className="max-sm:block sm:whitespace-nowrap">
            {i > 0 && <span className="max-sm:hidden"> · </span>}
            {detail}
          </span>
        ))}
      </p>
    </div>
  )
}

export default ModuleSwapCell
