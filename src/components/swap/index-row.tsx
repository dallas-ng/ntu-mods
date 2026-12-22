"use client"

import { useMemo } from "react"

import { useAllModules } from "@/hooks/use-all-modules"
import { useSeasonIndexes } from "@/hooks/use-season-indexes"
import { useCourseVacancies } from "@/hooks/use-vacancies"
import { ownSessions } from "@/lib/common-lecture"
import type { IndexRef } from "@/lib/swap/types"
import { Skeleton } from "@/components/ui/skeleton"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ClassSlots } from "@/components/mods/class-slots"

import { IndexVacancy } from "./index-vacancy"
import { sgtDayTime } from "./utils"

/** Rows in a card, split as on the exam list. */
export const CARD_ROWS = "divide-background divide-y-2"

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
  semester
}: IndexRef & { semester: string }) => {
  const [year, term] = semester.split("_")
  const { indexes, isLoading } = useSeasonIndexes(year, term)
  const all = indexes[code]
  const own = useMemo(() => ownSessions(all ?? {})[index] ?? [], [all, index])
  if (isLoading)
    return (
      <div className="flex h-6 items-center">
        <Skeleton className="h-5 w-44" />
      </div>
    )
  if (!own.length)
    return (
      <p className="text-muted-foreground">
        {all?.[index]?.length
          ? "Same times as every index"
          : "No classes listed"}
      </p>
    )
  return (
    <TooltipProvider delayDuration={200}>
      <ClassSlots index={index} own={own} sessions={all[index]} />
    </TooltipProvider>
  )
}

/**
 * Says when a wanted index can be had in STARS without anyone's help, and when
 * we emailed about it, so someone coming back from that email finds it here.
 */
export const FreeNow = ({
  code,
  index,
  semester,
  emailedAt = null
}: IndexRef & { semester: string; emailedAt?: number | null }) => {
  const counts = useCourseVacancies(code, semester)?.indexes[index]
  const free = !!counts && counts[0] > 0
  if (!free && emailedAt === null) return null
  return (
    <>
      {free && (
        <p className="text-success">
          Has a vacancy: change to it in STARS now, no swap needed.
        </p>
      )}
      {emailedAt !== null && (
        <p className="text-muted-foreground text-xs">
          We emailed you about a vacancy on {sgtDayTime(emailedAt)}.{" "}
          {free
            ? "If you get it, cancel this request."
            : counts
              ? "It is full again, so we are still looking for a swap."
              : "If you got it, cancel this request."}
        </p>
      )}
    </>
  )
}

/**
 * One index in a card: what it is to the student, its number, its classes and
 * an action. Classes drop under the number on phones.
 */
export const IndexRow = ({
  as: Tag = "div",
  label,
  code,
  index,
  semester,
  note,
  children
}: {
  as?: "div" | "li"
  label: string
  code: string
  index: string
  semester: string
  /** A line under the classes. */
  note?: React.ReactNode
  children?: React.ReactNode
}) => (
  <Tag className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-5 py-3 text-sm md:grid-cols-[13rem_minmax(0,1fr)_auto]">
    <div className="flex min-w-0 items-center gap-2">
      <span className="text-muted-foreground w-20 shrink-0">{label}</span>
      <span className="font-semibold tabular-nums">{index}</span>
      <IndexVacancy code={code} index={index} semester={semester} />
    </div>
    <div className="min-w-0 space-y-1 max-md:order-last max-md:col-span-2">
      <IndexClasses code={code} index={index} semester={semester} />
      {note}
    </div>
    <div className="flex items-center gap-1">{children}</div>
  </Tag>
)
