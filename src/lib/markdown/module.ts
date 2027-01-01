import { MODULE_CATEGORY } from "@/lib/module-constants"
import { shownCategories } from "@/lib/module-labels"
import { getModuleUrl, getModuleVersionUrl } from "@/lib/module-url"
import {
  OFFERING_LABEL,
  formatAcademicYear,
  formatSemesterLong,
  termNameLong
} from "@/lib/semesters"
import type { DbExam, DbModule } from "@/lib/server/db/types"

import { escapeMarkdown, markdownTable } from "./format"
import { dayName, formatAu, formatExam } from "@/lib/format"
import { additionalInfo } from "@/lib/course-fields"
import { semesterStatus } from "@/lib/semester-terms"

/**
 * "Not Available As BDE/UE To Programme" -> "Not available as BDE/UE to
 * programme".
 */
const sentenceCase = (label: string) =>
  label.replace(/ [A-Z](?=[a-z])/g, (start) => start.toLowerCase())

interface ModuleMarkdownData {
  moduleData: DbModule
  indexes: Record<string, Index[]>
  exam: DbExam | null
  year: string
  semester: string
  /** The offering /mods/CODE shows, which can be this one. */
  latest: { year: string; semester: string }
  otherSemesters?: { year: string; semester: string }[]
  origin: string | URL
}

/** Says so when the offering is not the current semester's, else "". */
function offeringNote(
  { year, semester, latest }: ModuleMarkdownData,
  modulePage: string
) {
  const status = semesterStatus(year, semester)
  if (status === "current") return ""
  if (year === latest.year && semester === latest.semester)
    return `Not offered in the current semester. ${OFFERING_LABEL[status]}: ${formatSemesterLong(year, semester)}.`
  const kind = status === "past" ? "Historical" : "Upcoming"
  return `${kind} offering. See the [module page](${modulePage}) for the latest information.`
}

export function renderModuleMarkdown(data: ModuleMarkdownData) {
  const {
    year: offeringYear,
    semester: offeringSemester,
    otherSemesters = [],
    origin,
    moduleData,
    indexes,
    exam
  } = data
  const { code } = moduleData
  const period = termNameLong(offeringSemester)
  const details = [
    ["Academic units", formatAu(moduleData.au)],
    ["Grade type", moduleData.gradeType],
    [
      "Categories",
      shownCategories(moduleData)
        .map((category) => MODULE_CATEGORY[category])
        .join(", ")
    ],
    ["Prerequisites", [...new Set(moduleData.prerequisite?.flat())].join(", ")],
    ...additionalInfo({ ...moduleData, extras: undefined }).map(
      ({ label, value }) => [sentenceCase(label), value]
    ),
    ["Exam", exam && formatExam(exam)],
    ...Object.entries(moduleData.extras ?? {})
  ].flatMap(([label, value]) =>
    value
      ? [
          `- ${escapeMarkdown(label ?? "")}: ${escapeMarkdown(value).replace(/\s+/g, " ")}`
        ]
      : []
  )
  const classes = Object.entries(indexes).flatMap(([index, slots]) =>
    slots.length
      ? slots.map((slot) => [
          index,
          slot.type,
          slot.group,
          dayName(slot.day),
          slot.time,
          slot.venue,
          slot.remarks
        ])
      : [[index, "", "", "", "", "", ""]]
  )
  const otherOfferings =
    otherSemesters.map(
      ({ year, semester }) =>
        `- [${formatAcademicYear(year)}, ${termNameLong(semester)}](${new URL(getModuleVersionUrl(code, year, semester), origin).href})`
    ) ?? []

  return [
    `# ${code} ${escapeMarkdown(moduleData.title)}`,
    `${formatAcademicYear(offeringYear, "full")} ${period}`,
    offeringNote(data, new URL(getModuleUrl(code), origin).href),
    moduleData.description && escapeMarkdown(moduleData.description),
    details.join("\n"),
    "## Available indexes",
    classes.length
      ? markdownTable(
          ["Index", "Type", "Group", "Day", "Time", "Venue", "Remarks"],
          classes
        )
      : "NTU's class schedule lists no indexes for this semester.",
    otherOfferings.length &&
      `## Other offerings\n\n${otherOfferings.join("\n")}`
  ]
    .filter(Boolean)
    .join("\n\n")
}
