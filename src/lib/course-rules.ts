/**
 * What a course's programme keys ("CSC;;1;F") say about it, for the site, the
 * build and the database scripts. Plain `node` runs this file as is, so it uses
 * relative imports and only types that can be stripped.
 */
import { MODULE_FACULTY } from "./module-constants.ts"

/** A course's school: the last known one in its programme keys, or "". */
export function deriveFaculty(searchKeys: string[]): ModuleFaculty | "" {
  const known = searchKeys
    .flatMap((key) => key.split(";"))
    .filter((part) => Object.hasOwn(MODULE_FACULTY, part))
  return (known.at(-1) as ModuleFaculty | undefined) ?? ""
}

/**
 * A course's categories. Three known oddities are kept, because changing them
 * changes what students see:
 *
 * - Every programme key has four parts, so every course with a key is CORE. The
 *   rule probably meant to look for a study year (1 to 5) in part three.
 * - "USP" gives CNY, not USP.
 * - A key with two markers only counts for the first.
 */
export function deriveCategories(searchKeys: string[]): ModuleType[] {
  const included = new Set<ModuleType>()

  if (searchKeys.some((key) => key.split(";").length === 4))
    included.add("CORE")

  for (const key of searchKeys) {
    if (key.includes("GLOAD")) included.add("GLOAD")
    else if (key.includes("MLOAD")) included.add("MLOAD")
    else if (key.includes("GERP")) included.add("GERP")
    else if (key.includes("CNY")) included.add("CNY")
    else if (key.includes("USP")) included.add("CNY")
  }

  return Array.from(included)
}

/** Whether a programme key is for a study year rather than a list of electives. */
export const isProgrammeYear = (key: string) => /^\d$/.test(key.split(";")[2])
