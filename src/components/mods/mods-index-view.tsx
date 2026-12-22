"use client"

import { CalendarDays, Table2 } from "lucide-react"

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"

export type IndexView = "table" | "timetable"

/** The viewer's choice, kept per browser. ModsModulePage.astro reads it too. */
const STORAGE_KEY = "mods-index-view"

export function savedIndexView(): IndexView {
  try {
    return localStorage.getItem(STORAGE_KEY) === "timetable"
      ? "timetable"
      : "table"
  } catch {
    return "table"
  }
}

/** Table or timetable, for a list of a module's indexes. Saves the choice. */
export const IndexViewTabs = ({
  view,
  onChange,
  panelId
}: {
  view: IndexView
  onChange: (view: IndexView) => void
  /** The panels are `<panelId>-table` and `<panelId>-timetable`. */
  panelId: string
}) => (
  <Tabs
    value={view}
    onValueChange={(next) => {
      const value: IndexView = next === "timetable" ? "timetable" : "table"
      onChange(value)
      try {
        localStorage.setItem(STORAGE_KEY, value)
      } catch {
        // The choice just does not persist.
      }
    }}
    className="w-full sm:w-64">
    <TabsList className="grid w-full grid-cols-2">
      <TabsTrigger value="table" aria-controls={`${panelId}-table`}>
        <Table2 className="size-4" aria-hidden />
        Table
      </TabsTrigger>
      <TabsTrigger value="timetable" aria-controls={`${panelId}-timetable`}>
        <CalendarDays className="size-4" aria-hidden />
        Timetable
      </TabsTrigger>
    </TabsList>
  </Tabs>
)
