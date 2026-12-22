"use client"

import { useMemo, useState } from "react"

import { useAllModules } from "@/hooks/use-all-modules"
import { latestSemester, latestYear } from "@/lib/semesters"
import { isSwapOpen } from "@/lib/swap/phase"
import type {
  BoardOffer,
  IndexRef,
  SwapBoard,
  TakenSwap
} from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { cardVariants, chipBase, controlOnCard } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { SearchField } from "@/components/ui/search-field"
import { Skeleton } from "@/components/ui/skeleton"
import { textLinkVariants } from "@/components/ui/text-link"
import { SectionHeading } from "@/components/header"

import { IndexVacancy } from "./index-vacancy"
import { useNow } from "./use-now"
import { agoLabel } from "./utils"

interface Group {
  code: string
  offers: BoardOffer[]
  taken: TakenSwap[]
}

/** Offers and taken swaps by module, filtered by a module code or index. */
function groupBoard(board: SwapBoard, query: string): Group[] {
  const q = query.trim().toUpperCase()
  const hit = ({ code, index }: IndexRef) =>
    !q ||
    code.includes(q) ||
    index.includes(q) ||
    `${code} ${index}`.includes(q)
  const groups = new Map<string, Group>()
  const group = (code: string) => {
    let found = groups.get(code)
    if (!found) groups.set(code, (found = { code, offers: [], taken: [] }))
    return found
  }
  for (const offer of board.offers)
    if (hit(offer) || offer.wants.some(([code, index]) => hit({ code, index })))
      group(offer.code).offers.push(offer)
  for (const taken of board.recentlyTaken)
    if (hit(taken.a) || hit(taken.b)) group(taken.a.code).taken.push(taken)
  return [...groups.values()].sort((a, b) => a.code.localeCompare(b.code))
}

const OfferRow = ({
  offer,
  semester,
  takenAt,
  now,
  onHave
}: {
  offer: BoardOffer
  semester: string
  takenAt: number | null
  now: number | null
  /** Null when posting is not open. */
  onHave: ((have: IndexRef, want: IndexRef) => void) | null
}) => {
  const want = { code: offer.code, index: offer.index }
  const [first] = offer.wants

  return (
    <li className="space-y-2 py-3">
      <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-medium">
          {offer.index} · {offer.count} offering
        </span>
        <IndexVacancy {...want} semester={semester} />
      </p>
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Wants</span>
        {offer.wants.map(([code, index, count]) => (
          <span
            key={`${code}:${index}`}
            className={cn(
              chipBase,
              "bg-background inline-flex items-center gap-1 text-xs"
            )}>
            {code !== offer.code && `${code} `}
            {index} ({count})
            <IndexVacancy
              code={code}
              index={index}
              semester={semester}
              prefix="· "
            />
          </span>
        ))}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs">
          {now !== null &&
            [
              agoLabel("Updated", offer.updatedAt, now),
              takenAt !== null && agoLabel("Last taken", takenAt, now)
            ]
              .filter(Boolean)
              .join(" · ")}
        </p>
        {onHave &&
          first &&
          (offer.wants.length === 1 ? (
            <Button
              variant="outline"
              size="sm"
              className={controlOnCard}
              onClick={() => onHave({ code: first[0], index: first[1] }, want)}>
              I have one of these
            </Button>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className={controlOnCard}>
                  I have one of these
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {offer.wants.map(([code, index]) => (
                  <DropdownMenuItem
                    key={`${code}:${index}`}
                    onSelect={() => onHave({ code, index }, want)}>
                    I have {code} {index}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ))}
      </div>
    </li>
  )
}

export const BrowseSkeleton = () => (
  <div className="space-y-3" aria-label="Loading swaps">
    {[0, 1, 2].map((i) => (
      <div key={i} className={cn(cardVariants(), "space-y-3 p-4")}>
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-5 w-64 max-w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    ))}
  </div>
)

const Browse = ({
  board,
  failed,
  onRetry,
  onHave,
  onPost
}: {
  board: SwapBoard | null
  failed: boolean
  onRetry: () => void
  onHave: (have: IndexRef, want: IndexRef) => void
  onPost: () => void
}) => {
  const [query, setQuery] = useState("")
  const { modules } = useAllModules()
  const now = useNow()
  const titles = useMemo(
    () => new Map(modules.map((m) => [m.code, m.title])),
    [modules]
  )
  const groups = useMemo(
    () => (board ? groupBoard(board, query) : []),
    [board, query]
  )

  if (!board)
    return failed ? (
      <Alert variant="destructive">
        <AlertDescription>
          Could not load swaps.
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </AlertDescription>
      </Alert>
    ) : (
      <BrowseSkeleton />
    )

  const semester = board.semester ?? `${latestYear}_${latestSemester}`
  const open = isSwapOpen(board.phase)

  return (
    <div className="space-y-4">
      <SearchField
        aria-label="Search swaps by module code or index"
        placeholder="Module code or index"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {groups.length === 0 &&
        (query ? (
          <p className="text-muted-foreground text-sm" aria-live="polite">
            Nothing matches “{query}”.{" "}
            <button
              type="button"
              className={textLinkVariants({ variant: "action" })}
              onClick={() => setQuery("")}>
              Clear search
            </button>
          </p>
        ) : (
          <div
            className={cn(cardVariants(), "space-y-3 p-5 text-center text-sm")}>
            <p className="text-muted-foreground">No swaps posted yet.</p>
            {open && (
              <Button size="sm" onClick={onPost}>
                Post yours
              </Button>
            )}
          </div>
        ))}
      {groups.map((group) => (
        <section key={group.code} className={cn(cardVariants(), "px-4 py-3")}>
          <SectionHeading as="h3">
            <a
              href={`/mods/${group.code}`}
              className={textLinkVariants({ variant: "subtle" })}>
              {group.code}
            </a>{" "}
            <span className="text-muted-foreground text-sm font-normal">
              {titles.get(group.code)}
            </span>
          </SectionHeading>
          <ul className="divide-y">
            {group.offers.map((offer) => (
              <OfferRow
                key={offer.index}
                offer={offer}
                semester={semester}
                takenAt={board.stats[offer.code]?.[offer.index]?.[4] ?? null}
                now={now}
                onHave={open ? onHave : null}
              />
            ))}
            {group.taken.map((taken) => (
              <li
                key={`${taken.at}:${taken.a.index}:${taken.b.index}`}
                data-taken
                className="text-muted-foreground flex flex-wrap justify-between gap-x-3 py-3 text-sm">
                <span>
                  {taken.a.index} and{" "}
                  {taken.b.code !== taken.a.code && `${taken.b.code} `}
                  {taken.b.index}
                </span>
                {now !== null && (
                  <span className="text-xs">
                    {agoLabel("Taken", taken.at, now)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

export default Browse
