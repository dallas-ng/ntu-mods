import { siteConfig } from "@/config/site"
import COHORTS from "@/data/api/programme-au/cohorts.json"
import dataUpdates from "@/data/data-updates.json"
import type { ModuleCardInput } from "@/lib/og/cards"
import {
  formatSemesterSlash,
  currentSemester,
  currentYear
} from "@/lib/semesters"
import type { DbExam, DbModule } from "@/lib/server/db/types"
import { hashCode } from "@/lib/vacancy/schedule"
import { semesterStatus } from "@/lib/semester-terms"

/** Raise this when the module card's design changes, so apps fetch it again. */
const MODULE_CARD_DESIGN = 1
/** The same for the page cards: their design, or text written in the code. */
const PAGE_CARD_DESIGN = 1

export type ModuleCardData = Omit<ModuleCardInput, "logo">

interface CardOffering {
  moduleData: DbModule
  year: string
  semester: string
  exam: DbExam | null
  indexes: Record<string, Index[]>
}

/** What a module's card shows, from its latest offering. */
export function moduleCardData(offering: CardOffering): ModuleCardData {
  const { moduleData, year, semester, exam, indexes } = offering
  const status = semesterStatus(year, semester)
  const label = formatSemesterSlash(year, semester)
  return {
    code: moduleData.code,
    title: moduleData.title,
    au: moduleData.au,
    // One line of text, and never more than the emptiest card has room for.
    description: (moduleData.description ?? "")
      .replace(/[\s\p{Cc}]+/gu, " ")
      .trim()
      .slice(0, 700),
    prerequisites: (moduleData.prerequisite ?? []).flat(),
    lastOffered: status === "past" ? label : null,
    exam,
    indexes,
    // Left out of every other card, so those keep their URL.
    ...(status === "upcoming" && { nextOffered: label })
  }
}

/** One semester's card: that semester's classes and exam, even an old one's. */
export const offeringCardData = (offering: CardOffering): ModuleCardData => ({
  ...moduleCardData(offering),
  lastOffered: null,
  nextOffered: undefined,
  semester: formatSemesterSlash(offering.year, offering.semester)
})

export const cardVersion = (data: ModuleCardData) =>
  hashCode(JSON.stringify([MODULE_CARD_DESIGN, data])).toString(36)

/**
 * The module's card, drawn by src/astro/pages/og/mods/[code].png.ts. Chat apps
 * keep an image for as long as its URL stays the same, so `v` changes with what
 * the card shows.
 */
export function moduleImageUrl(data: ModuleCardData) {
  return `${siteConfig.url}/og/mods/${data.code}.png?v=${cardVersion(data)}`
}

/** The same for one semester: src/astro/pages/og/mods/[code]/[year]/. */
export function offeringImageUrl(offering: CardOffering) {
  const { year, semester } = offering
  const data = offeringCardData(offering)
  return `${siteConfig.url}/og/mods/${data.code}/${year}/${semester}.png?v=${cardVersion(data)}`
}

export const moduleImageAlt = ({ code, title }: DbModule) =>
  `${code} ${title} on NTUMods`

const pageVersion = [
  currentYear,
  currentSemester,
  dataUpdates[0]?.date,
  // Programme AU is published by hand, without a data update entry.
  COHORTS.map((cohort) => cohort.updatedOn)
    .sort()
    .at(-1),
  PAGE_CARD_DESIGN
].join("-")

/** "/topics/film" -> "topics-film", the file name `pnpm og` writes. */
export const pageCardName = (path: string) => path.slice(1).replaceAll("/", "-")

/**
 * The card of a page listed in scripts/og/generate.mts, drawn on every build.
 * `v` changes with each data update and each new programme AU document, so chat
 * apps fetch the new numbers.
 */
export const pageImageUrl = (path: string) =>
  `${siteConfig.url}/og/${pageCardName(path)}.png?v=${pageVersion}`
