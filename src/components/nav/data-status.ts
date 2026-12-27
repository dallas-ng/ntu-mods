"use client"

import { useEffect, useState } from "react"

import { getAllAcademicYearCalendars } from "@/lib/academic-calendar"
import { formatDayMonth } from "@/lib/calendar-format"
import { statusFile } from "@/lib/data-files"
import { formatUpdatedRelative } from "@/lib/freshness"
import { calendarStatus } from "@/lib/semester-now"
import { parseSemesterCode, termNameShort } from "@/lib/semesters"
import { singaporeToday } from "@/lib/singapore-time"
import { useDataFile } from "@/hooks/use-data-file"

/**
 * The status once loaded, null before then or on failure. Only mount it where
 * the numbers are on screen: menus mount their content on open, so the file is
 * fetched the first time one is looked at.
 */
export function useDataStatus() {
  const { data, failed } = useDataFile(statusFile)
  return { status: data ?? null, failed }
}

export const formatCount = (value: number) => value.toLocaleString("en-US")

const semesterShortFor = (code: string) => {
  const parsed = parseSemesterCode(code)
  return termNameShort(parsed?.semester ?? code)
}

/**
 * Where `today` falls in NTU's published calendar, as one line: "Teaching week
 * 5", "Recess week", "S1 exams", "S2 starts 11 Jan". Null when no calendar
 * covers it. Same source as /calendar (calendarStatus).
 */
export const semesterWeekLabel = (today: string): string | null => {
  const status = calendarStatus(getAllAcademicYearCalendars(), today)
  switch (status.kind) {
    case "teaching":
      return `Teaching week ${status.week}`
    case "recess":
      return "Recess week"
    case "exams":
      return `${semesterShortFor(status.semester)} exams`
    case "between":
      return status.next
        ? `${semesterShortFor(status.next.semester)} starts ${formatDayMonth(status.next.start)}`
        : null
  }
}

/**
 * Where the semester is today ("Teaching week 5"), set after mount so the
 * server render and the first client render agree.
 */
export function useSemesterWeek() {
  const [week, setWeek] = useState<string | null>(null)
  useEffect(() => setWeek(semesterWeekLabel(singaporeToday())), [])
  return week
}

/**
 * "Updated today", "Updated yesterday" or "Updated 3 days ago" for a YYYY-MM-DD
 * date, counted in Singapore calendar days. Set after mount, like
 * useSemesterWeek.
 */
export function useUpdatedLabel(isoDate: string | undefined) {
  const [label, setLabel] = useState<string | null>(null)
  useEffect(() => {
    if (!isoDate) return setLabel(null)
    setLabel(formatUpdatedRelative(isoDate, singaporeToday()))
  }, [isoDate])
  return label
}
