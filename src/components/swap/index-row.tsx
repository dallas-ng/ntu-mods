"use client"

import { useMemo } from "react"

import { useAllModules } from "@/hooks/use-all-modules"
import { useCurrentPlan } from "@/hooks/use-current-plan"
import { useSemIndexes } from "@/hooks/use-season-indexes"
import { useStarsOpensAt } from "@/hooks/use-swap-board"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { sgtDay, sgtDayTime } from "@/lib/singapore-time"
import { ownSessions } from "@/lib/own-sessions"
import { clashesWith } from "@/lib/clashes"
import type { IndexRef } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { controlOnCard } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ClassSlots } from "@/components/mods/class-slots"

import { IndexVacancy } from "./index-vacancy"

/** Rows in a card, split by thin lines that stop short of its edges. */
export const CARD_ROWS = "divide-border divide-y *:mx-5"

/**
 * The lesser buttons on a card. In the dark a page-coloured button is a black
 * hole there, so it gets a lighter fill than the card instead.
 */
export const ON_CARD = cn(controlOnCard, "dark:bg-accent dark:hover:bg-input")

/** One width for the short `sm` buttons on cards, less where three do not fit. */
export const BUTTON_WIDTH = "w-22 shrink"

/** A label and its indexes, which wrap beside it and not under it. */
export const IndexChips = ({
  label,
  className,
  labelClassName,
  children
}: {
  label: string
  className?: string
  labelClassName?: string
  children: React.ReactNode
}) => (
  <div className={cn("flex min-w-0 items-baseline gap-2 text-sm", className)}>
    <span className={cn("text-muted-foreground w-18 shrink-0", labelClassName)}>
      {label}
    </span>
    <div className="flex min-w-0 flex-wrap items-baseline gap-1.5 tabular-nums">
      {children}
    </div>
  </div>
)

export const ModuleTitle = ({ code }: { code: string }) => {
  const { modules } = useAllModules()
  const title = useMemo(
    () => modules.find((m) => m.code === code)?.title,
    [modules, code]
  )
  return title ? (
    <span className="text-muted-foreground font-normal">{title}</span>
  ) : null
}

/** The classes that tell an index apart, as on the module page. */
export const IndexClasses = ({
  code,
  index,
  semester,
  unlike
}: IndexRef & {
  semester: string
  /** Leaves out the classes this index has too, so only changes show. */
  unlike?: string
}) => {
  const { indexes, isLoading } = useSemIndexes(semester)
  const all = indexes[code]
  const own = useMemo(() => {
    const same = (all && unlike && all[unlike]) || []
    return (ownSessions(all ?? {})[index] ?? []).filter(
      (a) =>
        !same.some(
          (b) => a.type === b.type && a.day === b.day && a.time === b.time
        )
    )
  }, [all, index, unlike])
  if (isLoading)
    return (
      <div className="flex h-6 items-center">
        <Skeleton className="h-5 w-44" />
      </div>
    )
  if (!own.length)
    return (
      <p className="text-muted-foreground">
        {!all?.[index]?.length
          ? "No classes listed"
          : unlike
            ? "Same times as yours"
            : "Same times as every index"}
      </p>
    )
  return (
    <TooltipProvider delayDuration={200}>
      <ClassSlots index={index} own={own} sessions={all[index]} />
    </TooltipProvider>
  )
}

/** "Clashes with MH1810", or which of several indexes do. Null when none clash. */
export function clashText(
  wanted: string[],
  clashesOf: (index: string) => string[]
): string | null {
  const clashing = wanted.filter((index) => clashesOf(index).length)
  if (!clashing.length) return null
  const modules = [...new Set(clashing.flatMap(clashesOf))].join(", ")
  if (clashing.length === wanted.length) return `Clashes with ${modules}`
  return clashing.length > 3
    ? `${clashing.length} of ${wanted.length} clash with ${modules}`
    : `${clashing.join(", ")} ${clashing.length === 1 ? "clashes" : "clash"} with ${modules}`
}

/** Warns when an index they would get clashes with their timetable. */
export const ClashNote = ({
  code,
  indexes: wanted,
  semester
}: {
  code: string
  indexes: string[]
  semester: string
}) => {
  const { indexes } = useSemIndexes(semester)
  const plan = useCurrentPlan()
  const text = clashText(wanted, (index) =>
    clashesWith(indexes[code]?.[index] ?? [], plan, indexes, code)
  )
  return text ? <p className="text-destructive text-xs">{text}</p> : null
}

const slotsOf = (classes: Index[] = []) =>
  [...new Set(classes.map((c) => `${c.type} ${c.day} ${c.time}`))].sort().join()

/**
 * What to know about the index they get: a clash with their timetable, or the
 * same times as the one they give, which would otherwise look like a mistake.
 */
export const GetNotes = ({
  give,
  get: { code, index },
  semester
}: {
  give: string
  get: IndexRef
  semester: string
}) => {
  const { indexes } = useSemIndexes(semester)
  const ours = indexes[code]?.[give]
  const same = !!ours && slotsOf(ours) === slotsOf(indexes[code][index])
  return (
    <>
      {same && (
        <p className="text-muted-foreground text-xs">
          Same times as {give}. The group, room or weeks can differ.
        </p>
      )}
      <ClashNote code={code} indexes={[index]} semester={semester} />
    </>
  )
}

/**
 * Says when a wanted index can be had without anyone's help, and when we last
 * emailed about one, so someone coming back from that email finds it here.
 */
export const FreeNow = ({
  code,
  indexes,
  semester,
  emailed
}: {
  code: string
  /** The indexes of one choice. */
  indexes: string[]
  semester: string
  emailed?: { index: string; at: number }
}) => {
  const vacancies = useCourseVacancies(code, semester)?.indexes
  const starsOpensAt = useStarsOpensAt()
  const hasRoom = (index: string) => (vacancies?.[index]?.[0] ?? 0) > 0
  const free = indexes.filter(hasRoom)
  if (!free.length && !emailed) return null
  return (
    <>
      {free.length > 0 && (
        <p className="text-success">
          {free.join(", ")}{" "}
          {free.length === 1
            ? "has a vacancy: you can take it"
            : "have vacancies: you can take one"}{" "}
          {starsOpensAt === null
            ? "now"
            : `when the add/drop period starts on ${sgtDay(starsOpensAt)}`}
          , no swap needed.
        </p>
      )}
      {emailed && (
        <p className="text-muted-foreground text-xs">
          We emailed you about a vacancy in {emailed.index} on{" "}
          {sgtDayTime(emailed.at)}.{" "}
          {hasRoom(emailed.index)
            ? "If you get it, cancel this request."
            : vacancies?.[emailed.index]
              ? "It is full again, so we are still looking for a swap."
              : "If you got it, cancel this request."}
        </p>
      )}
    </>
  )
}

/** One index in a card. Classes drop under the number on phones. */
export const IndexRow = ({
  label,
  code,
  index,
  semester,
  children
}: {
  label: string
  code: string
  index: string
  semester: string
  /** Notes under its classes. */
  children?: React.ReactNode
}) => (
  <div className="grid items-center gap-x-4 gap-y-2 py-3 text-sm md:grid-cols-[13rem_minmax(0,1fr)]">
    <div className="flex min-w-0 items-center gap-2">
      <span className="text-muted-foreground w-20 shrink-0">{label}</span>
      <span className="font-semibold tabular-nums">{index}</span>
      <IndexVacancy code={code} index={index} semester={semester} />
    </div>
    <div className="min-w-0 space-y-1">
      <IndexClasses code={code} index={index} semester={semester} />
      {children}
    </div>
  </div>
)
