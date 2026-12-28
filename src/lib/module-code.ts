/**
 * What an NTU module code looks like, and what its prefix and level are, for
 * the site and the build.
 *
 * Plain `node` runs this file as is, so it uses only types that can be
 * stripped.
 */

/**
 * Letters, a level digit, then two to four more characters: SC1003, E1102L,
 * AAA08A, AAE18F, CS9A17. Every code NTU has published since AY2014 matches,
 * and none of the free text in its prerequisite lists does. Use this to find a
 * code inside longer text, and MODULE_CODE_RE to check a whole value.
 */
export const MODULE_CODE_PATTERN = "[A-Z]{1,6}\\d[A-Z\\d]{2,4}"

/** A whole value that is one module code. */
export const MODULE_CODE_RE = new RegExp(`^${MODULE_CODE_PATTERN}$`)

/**
 * What a request may give as a module code. Looser than MODULE_CODE_RE, so a
 * mistyped code is answered "no such module" and only junk is refused.
 */
export const MODULE_CODE_INPUT = /^[A-Z0-9]{2,12}$/

/** The same before it is trimmed and made upper case, as an AI tool takes it. */
export const MODULE_CODE_RAW_INPUT = /^\s*[A-Za-z0-9]{2,12}\s*$/

/** Letters before the digits ("SC1003" -> "SC"); "#" if none. */
export const getModulePrefix = (code: string): string =>
  /^[A-Z]+/.exec(code)?.[0] ?? "#"

/** The first digit ("SC1003" -> "1", "AAA08A" -> "0"); "" if none. */
export const getModuleLevel = (code: string): string =>
  /\d/.exec(code)?.[0] ?? ""

/** Every level a module has been offered at. */
export const MODULE_LEVELS = [
  "0",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9"
] as const

export type ModuleLevel = (typeof MODULE_LEVELS)[number]

/** Modules under their code prefix, each list in code order. */
export function groupByPrefix<T extends { code: string }>(
  modules: Iterable<T>
): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const module of modules) {
    const prefix = getModulePrefix(module.code)
    const group = groups.get(prefix)
    if (group) group.push(module)
    else groups.set(prefix, [module])
  }
  for (const group of groups.values()) group.sort(byCode)
  return groups
}

const byCode = (a: { code: string }, b: { code: string }) =>
  a.code < b.code ? -1 : a.code > b.code ? 1 : 0

/** How many related modules a module page links to. */
export const RELATED_LIMIT = 9

/**
 * The modules a module page links to: the first ones with the same prefix, in
 * code order. A module alone under its prefix (AAB20D) gets the ones that share
 * its first two letters. `groups` is what `groupByPrefix` returned.
 */
export function relatedModules<T extends { code: string }>(
  groups: Map<string, T[]>,
  code: string
): T[] {
  const firstOthers = (modules: T[]) =>
    modules.filter((module) => module.code !== code).slice(0, RELATED_LIMIT)
  const prefix = getModulePrefix(code)
  const same = firstOthers(groups.get(prefix) ?? [])
  if (same.length) return same
  const similar = [...groups].filter(([other]) =>
    other.startsWith(prefix.slice(0, 2))
  )
  return firstOthers(similar.flatMap(([, modules]) => modules).sort(byCode))
}
