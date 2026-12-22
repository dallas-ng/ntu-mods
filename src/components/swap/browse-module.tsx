"use client"

import { useState } from "react"
import { Bell } from "lucide-react"

import { useSeasonIndexes } from "@/hooks/use-season-indexes"
import { mergeVenues } from "@/lib/common-lecture"
import { heldWant, holds, type Group } from "@/lib/swap/board-view"
import type { BoardOffer, IndexRef, MyWatch, SwapBoard } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button, buttonVariants } from "@/components/ui/button"
import { chipBase, controlOnCard } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { TextLink, textLinkVariants } from "@/components/ui/text-link"
import ShowMore from "@/components/mods/show-more"
import { IndexCommandItem } from "@/components/timetable/index-option"

import { WatchButton } from "./form-parts"
import { IndexVacancy } from "./index-vacancy"
import { agoLabel, swapHref } from "./utils"

const OFFERS_SHOWN = 5
const OFFERS_MORE = 10
const WANTS_SHOWN = 4
const TAKEN_SHOWN = 3

export interface ModuleContext {
  semester: string
  stats: SwapBoard["stats"]
  now: number | null
  plan: Record<string, string>
  /** Null until signed in and onboarded. */
  watches: MyWatch[] | null
  /** Null when posting is not open. */
  onHave: ((have: IndexRef, want: IndexRef) => void) | null
}

/** Mounted only while its popover is open, which is when the file is fetched. */
const IndexClasses = ({
  code,
  index,
  semester
}: IndexRef & { semester: string }) => {
  const [year, term] = semester.split("_")
  const { indexes, isLoading } = useSeasonIndexes(year, term)
  const classes = mergeVenues(indexes[code]?.[index] ?? [])

  return (
    <div className="space-y-3 text-sm">
      {isLoading ? (
        <Skeleton className="h-10 w-full" />
      ) : classes.length ? (
        classes.map((c, i) => <IndexCommandItem key={i} index={c} />)
      ) : (
        <p className="text-muted-foreground">No classes listed.</p>
      )}
      <TextLink href={`/mods/${code}`} className="inline-block">
        View module
      </TextLink>
    </div>
  )
}

const Wants = ({
  offer,
  semester,
  plan
}: {
  offer: BoardOffer
  semester: string
  plan: Record<string, string>
}) => {
  const [all, setAll] = useState(false)
  // Held first, so the one that matters is never behind "more".
  const held = ([code, index]: BoardOffer["wants"][number]) =>
    holds(plan, { code, index })
  const wants = [...offer.wants].sort(
    (a, b) => Number(held(b)) - Number(held(a))
  )
  const hidden = all ? 0 : Math.max(0, wants.length - WANTS_SHOWN)

  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">Wants</span>
      {wants.slice(0, wants.length - hidden).map((want) => {
        const [code, index, count] = want
        return (
          <span
            key={`${code}:${index}`}
            className={cn(
              chipBase,
              "inline-flex items-center gap-1",
              held(want) ? "bg-primary-subtle text-primary" : "bg-background"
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
        )
      })}
      {hidden > 0 && (
        <button
          type="button"
          className={cn(chipBase, "bg-background hover:text-primary")}
          onClick={() => setAll(true)}>
          +{hidden} more
        </button>
      )}
    </p>
  )
}

const HaveButton = ({
  offer,
  plan,
  onHave
}: {
  offer: BoardOffer
  plan: Record<string, string>
  onHave: NonNullable<ModuleContext["onHave"]>
}) => {
  const want = { code: offer.code, index: offer.index }
  const mine = heldWant(offer, plan)
  const [first] = offer.wants

  if (mine)
    return (
      <Button size="sm" onClick={() => onHave(mine, want)}>
        Swap mine
      </Button>
    )
  if (!first) return null
  if (offer.wants.length === 1)
    return (
      <Button
        variant="outline"
        size="sm"
        className={controlOnCard}
        onClick={() => onHave({ code: first[0], index: first[1] }, want)}>
        I have one of these
      </Button>
    )
  return (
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
  )
}

const OfferRow = ({
  offer,
  semester,
  stats,
  now,
  plan,
  watches,
  onHave
}: ModuleContext & { offer: BoardOffer }) => {
  const want = { code: offer.code, index: offer.index }
  const takenAt = stats[offer.code]?.[offer.index]?.[4] ?? null

  return (
    <li className="grid grid-cols-[1fr_auto] gap-2 py-3 md:grid-cols-[7rem_1fr_auto] md:gap-3">
      <div>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <Popover>
            <PopoverTrigger
              aria-label={`Classes for ${offer.code} ${offer.index}`}
              className={cn(
                textLinkVariants({ variant: "subtle" }),
                "font-medium tabular-nums"
              )}>
              {offer.index}
            </PopoverTrigger>
            <PopoverContent align="start" className="p-3">
              <IndexClasses {...want} semester={semester} />
            </PopoverContent>
          </Popover>
          <IndexVacancy {...want} semester={semester} />
        </p>
        <p className="text-muted-foreground text-xs">{offer.count} offering</p>
      </div>
      <div className="col-span-2 row-start-2 min-w-0 space-y-1 md:col-span-1 md:col-start-2 md:row-start-1">
        <Wants offer={offer} semester={semester} plan={plan} />
        <p className="text-muted-foreground min-h-4 text-xs">
          {now !== null &&
            [
              agoLabel("Updated", offer.updatedAt, now),
              takenAt !== null && agoLabel("Last taken", takenAt, now)
            ]
              .filter(Boolean)
              .join(" · ")}
        </p>
      </div>
      <div className="flex items-start justify-end gap-2 md:col-start-3">
        {watches ? (
          <WatchButton target={want} watches={watches} source="swap_page" />
        ) : (
          <a
            href={swapHref({ want })}
            aria-label={`Vacancy email for ${offer.code} ${offer.index}`}
            className={buttonVariants({ variant: "ghost", size: "icon-xs" })}>
            <Bell className="text-muted-foreground" />
          </a>
        )}
        {onHave && <HaveButton offer={offer} plan={plan} onHave={onHave} />}
      </div>
    </li>
  )
}

/** One module's offers and recent swaps, mounted while its row is open. */
const BrowseModule = ({
  group,
  ...context
}: ModuleContext & { group: Group }) => {
  const [limit, setLimit] = useState(OFFERS_SHOWN)
  // No button for the sake of one or two rows.
  const shown = group.offers.length <= limit + 2 ? undefined : limit
  const offers = group.offers.slice(0, shown)

  return (
    <>
      <ul className="divide-y">
        {offers.map((offer) => (
          <OfferRow key={offer.index} offer={offer} {...context} />
        ))}
        {group.taken.slice(0, TAKEN_SHOWN).map((taken) => (
          <li
            key={`${taken.at}:${taken.a.index}:${taken.b.index}`}
            data-taken
            className="text-muted-foreground flex flex-wrap items-baseline justify-between gap-x-3 py-3">
            <span>
              {taken.a.index} swapped with{" "}
              {taken.b.code !== taken.a.code && `${taken.b.code} `}
              {taken.b.index}
            </span>
            {context.now !== null && (
              <span className="text-xs">
                {agoLabel("Taken", taken.at, context.now)}
              </span>
            )}
          </li>
        ))}
      </ul>
      {group.offers.length > offers.length && (
        <ShowMore
          shown={offers.length}
          total={group.offers.length}
          onClick={() => setLimit((n) => n + OFFERS_MORE)}
          className="pt-3"
        />
      )}
    </>
  )
}

export default BrowseModule
