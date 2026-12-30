import { siteConfig } from "@/config/site"
import COHORTS from "@/data/api/programme-au/cohorts.json"
import dataUpdates from "@/data/data-updates.json"
import { currentSemester, currentYear } from "@/lib/semesters"

import {
  cardVersion,
  moduleCardData,
  moduleImageAlt,
  moduleImageUrl,
  offeringCardData,
  offeringImageUrl,
  pageCardName,
  type ModuleCardData
} from "@/lib/og/module-card-data"

export {
  cardVersion,
  moduleCardData,
  moduleImageAlt,
  moduleImageUrl,
  offeringCardData,
  offeringImageUrl,
  pageCardName,
  type ModuleCardData
}

/** Raise this when static page cards' design or copy changes. */
const PAGE_CARD_DESIGN = 1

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

/**
 * The card of a page listed in scripts/og/generate.mts, drawn on every build.
 * `v` changes with each data update and each new programme AU document, so chat
 * apps fetch the new numbers.
 */
export const pageImageUrl = (path: string) =>
  `${siteConfig.url}/og/${pageCardName(path)}.png?v=${pageVersion}`
