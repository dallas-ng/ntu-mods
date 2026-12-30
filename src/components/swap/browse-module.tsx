"use client"

import { lazy, Suspense, useState } from "react"

import { heldWant, type Group } from "@/lib/swap/board-view"
import { choiceLabel, wantedTimes } from "@/lib/swap/choices"
import type { BoardOffer, IndexRef } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { textLinkVariants } from "@/components/ui/text-link"
import ShowMore from "@/components/mods/show-more"

import { useIndexTimes } from "./choice-chips"
import IndexPeek from "./index-peek"
import { BUTTON_WIDTH, IndexChips, ON_CARD } from "./index-row"
import { YoursChip } from "./yours-chip"
import { IndexVacancy } from "./index-vacancy"
import type { Picked } from "./swap-dialog"
import { agoLabel, students } from "./utils"

const IndexesDialog = lazy(() => import("./indexes-dialog"))

const OFFERS_SHOWN = 5
const OFFERS_MORE = 10
const WANTS_SHOWN = 8

/** Thin lines that stop short of the card's edges: one table, not strips. */
const LINES = "divide-border border-border mx-5 divide-y border-t"

/** Shared by the column headings and the rows, so they line up. */
const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 md:gap-x-4 md:grid-cols-[14rem_minmax(0,1fr)_5.5rem_5.5rem]"

export interface ModuleContext {
  semester: string
  now: number | null
  plan: Record<string, string>
  /** Module code -> the index their live request for it gives. */
  posted: Map<string, string>
  /** "SC2002 10234" of each index their live requests want. */
  requested: Set<string>
  /** Null when posting is not open. */
  onSwap: ((picked: Picked) => void) | null
  /** Opens My swaps at their request for a module. */
  onMine: (code: string) => void
  /** Opens the full form for a module. */
  onStart: (code: string) => void
  /** Opens it with an index they want, and the one they hold if known. */
  onWant: (want: IndexRef) => void
}

const Wants = ({
  offer,
  label,
  plan,
  semester
}: {
  offer: BoardOffer
  label: string
} & Pick<ModuleContext, "plan" | "semester">) => {
  const [all, setAll] = useState(false)
  const times = useIndexTimes(offer.code, semester)
  // Held first, so the one that matters is never behind "more".
  const held = heldWant(offer, plan)?.index
  const choices = wantedTimes(
    offer.wants.map(([, index]) => index).filter((index) => index !== held),
    times,
    [offer.index, ...(held ? [held] : [])]
  )
  const hidden = all
    ? 0
    : Math.max(0, choices.length + (held ? 1 : 0) - WANTS_SHOWN)

  return (
    // Its label stands in for the column heading on phones.
    <IndexChips label={label} labelClassName="md:hidden">
      {held && (
        <IndexPeek
          code={offer.code}
          index={held}
          semester={semester}
          className="text-primary font-medium">
          {`Your ${held}`}
        </IndexPeek>
      )}
      {choices.slice(0, choices.length - hidden).map((choice) => (
        <IndexPeek
          key={choice.indexes[0]}
          code={offer.code}
          index={choice.indexes[0]}
          indexes={choice.indexes}
          semester={semester}
          mine={plan[offer.code]}>
          {choiceLabel(choice, times, [offer.index, held ?? ""])}
        </IndexPeek>
      ))}
      {hidden > 0 && (
        <button
          type="button"
          className={cn(textLinkVariants({ variant: "action" }), "text-xs")}
          onClick={() => setAll(true)}>
          +{hidden} more
        </button>
      )}
      {/* Wraps with the indexes, so it never narrows them. One is the usual. */}
      {offer.count > 1 && (
        <span className="text-muted-foreground text-xs whitespace-nowrap md:hidden">
          {students(offer.count)}
        </span>
      )}
    </IndexChips>
  )
}

const SwapButton = ({
  offer,
  plan,
  asked,
  onSwap,
  onMine
}: {
  offer: BoardOffer
  /** They posted it or asked for it, so it opens their request instead. */
  asked: boolean
  onSwap: NonNullable<ModuleContext["onSwap"]>
} & Pick<ModuleContext, "plan" | "onMine">) => {
  const want = { code: offer.code, index: offer.index }
  if (!offer.wants.length) return null
  return (
    <Button
      // One width, so they line up.
      variant={asked ? "secondary" : "default"}
      size="sm"
      className={cn(BUTTON_WIDTH, asked && ON_CARD)}
      aria-label={
        asked
          ? `My swaps: your request for ${offer.code} ${offer.index}`
          : `Swap for ${offer.code} ${offer.index}`
      }
      onClick={() =>
        asked
          ? onMine(offer.code)
          : onSwap({
              want,
              have: heldWant(offer, plan),
              options: offer.wants.map(([, index]) => index)
            })
      }>
      {asked ? "My swaps" : "Swap"}
    </Button>
  )
}

const OfferRow = ({
  offer,
  semester,
  plan,
  posted,
  requested,
  onSwap,
  onMine
}: Omit<ModuleContext, "now"> & { offer: BoardOffer }) => {
  const has = { code: offer.code, index: offer.index }
  // Others can give the same index, and then the row is not only theirs.
  const yours = posted.get(offer.code) === offer.index
  const asked = requested.has(`${offer.code} ${offer.index}`)
  const others = yours ? offer.count - 1 : 0
  const who = yours && !others ? "You" : "They"

  return (
    <li className={cn(COLUMNS, "items-center gap-y-2 py-3")}>
      <IndexChips label={`${who} have`} labelClassName="md:hidden">
        <span className="font-semibold">
          <IndexPeek {...has} semester={semester} mine={plan[offer.code]} />
        </span>
        <IndexVacancy {...has} semester={semester} />
        {(yours || asked) && (
          <YoursChip>{yours ? "Your post" : "You want this"}</YoursChip>
        )}
      </IndexChips>
      <div className="min-w-0 max-md:order-1 max-md:col-span-2">
        <Wants
          offer={offer}
          label={`${who} want`}
          plan={plan}
          semester={semester}
        />
      </div>
      {/* Beside the indexes, not under one, so both sides share a line. */}
      <p className="text-muted-foreground text-right text-xs max-md:hidden">
        {!yours
          ? students(offer.count)
          : others
            ? `You and ${others} more`
            : "You"}
      </p>
      <div className="flex justify-end">
        {onSwap && (
          <SwapButton
            {...{ offer, plan, onSwap, onMine }}
            asked={yours || asked}
          />
        )}
      </div>
    </li>
  )
}

/** One module's offers and its last swap, mounted while its row is open. */
const BrowseModule = ({
  group,
  ...context
}: ModuleContext & { group: Group }) => {
  const [limit, setLimit] = useState(OFFERS_SHOWN)
  // No button for the sake of one or two rows.
  const shown = group.offers.length <= limit + 2 ? undefined : limit
  const offers = group.offers.slice(0, shown)
  const taken = group.taken[0]

  const [listing, setListing] = useState(false)
  const seeAll = (
    <>
      <button
        type="button"
        className={cn(textLinkVariants({ variant: "muted" }), "shrink-0")}
        onClick={() => setListing(true)}>
        See all indexes
      </button>
      {listing && (
        <Suspense fallback={null}>
          <IndexesDialog
            swaps={{
              code: group.code,
              semester: context.semester,
              mine: context.plan[group.code],
              requested: context.requested,
              onSwap:
                context.onSwap &&
                ((index) => {
                  setListing(false)
                  context.onWant({ code: group.code, index })
                })
            }}
            onClose={() => setListing(false)}
          />
        </Suspense>
      )}
    </>
  )

  // The board takes a minute to show a new request, and drops a matched one.
  const mine = context.posted.get(group.code)
  if (!group.offers.length)
    return (
      <div className="border-border mx-5 flex flex-wrap items-center justify-between gap-3 border-t py-4 text-sm">
        <p className="text-muted-foreground">
          {mine
            ? `You posted a request for ${group.code} ${mine}. Nobody else has yet.`
            : `Nobody has posted a swap for ${group.code} yet.${context.onSwap ? " Post yours and we match you when someone does." : ""}`}
        </p>
        <div className="flex flex-wrap items-center gap-4">
          {seeAll}
          {mine ? (
            <Button
              variant="secondary"
              size="sm"
              className={ON_CARD}
              onClick={() => context.onMine(group.code)}>
              My swaps
            </Button>
          ) : (
            context.onSwap && (
              <Button size="sm" onClick={() => context.onStart(group.code)}>
                New swap request
              </Button>
            )
          )}
        </div>
      </div>
    )

  return (
    <div className={LINES}>
      <div
        aria-hidden
        className={cn(
          COLUMNS,
          "text-muted-foreground py-2 text-xs max-md:hidden"
        )}>
        <span>Has</span>
        <span>Wants</span>
      </div>
      <ul className="divide-border divide-y">
        {offers.map((offer) => (
          <OfferRow key={offer.index} offer={offer} {...context} />
        ))}
      </ul>
      {group.offers.length > offers.length && (
        <ShowMore
          shown={offers.length}
          total={group.offers.length}
          onClick={() => setLimit((n) => n + OFFERS_MORE)}
          className="py-4"
        />
      )}
      <div className="text-muted-foreground flex items-center justify-between gap-4 py-3 text-xs">
        {taken && (
          <p data-taken>
            Last swap: {taken.a.index} for {taken.b.index}
            {context.now !== null &&
              `, ${agoLabel("", taken.at, context.now).trim()}`}
          </p>
        )}
        <span className="ml-auto">{seeAll}</span>
      </div>
    </div>
  )
}

export default BrowseModule
