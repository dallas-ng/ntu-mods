import { siteConfig } from "@/config/site"
import type { ModuleCardInput } from "@/lib/og/cards"
import { semesterStatus } from "@/lib/semester-terms"
import { formatSemesterSlash } from "@/lib/semesters"
import type { DbExam, DbModule } from "@/lib/server/db/types"
import { hashCode } from "@/lib/hash-code"

/** Raise this when the module card's design changes, so apps fetch it again. */
const MODULE_CARD_DESIGN = 1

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

/** "/topics/film" -> "topics-film", the file name `pnpm og` writes. */
export const pageCardName = (path: string) => path.slice(1).replaceAll("/", "-")
