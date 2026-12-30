import { shortDayName } from "@/lib/format"
import { ownSessions } from "@/lib/own-sessions"
import { parseHour, parseTimeNumber } from "@/lib/parse-time"

import type { IndexRef, WantRef } from "./types"

/**
 * One entry of a request's ranked list: any index at a time, or the indexes
 * they named. Those in one choice are wanted equally.
 */
export interface Choice {
  /** "Any index at this time" and not these ones only. */
  any: boolean
  indexes: string[]
}

export const one = (index: string): Choice => ({ any: false, indexes: [index] })

export const wantedIndexes = (choices: Choice[]) =>
  choices.flatMap(({ indexes }) => indexes)

/** A want without a choice, as sent before there were any, is its own. */
export const choiceNumber = ({ choice }: WantRef, position: number) =>
  choice ?? position + 1

/** Wants as the server keeps them, favourite first, as choices. */
export function choicesOf(wants: WantRef[]): Choice[] {
  const choices = new Map<number, Choice>()
  wants.forEach((want, i) => {
    const key = choiceNumber(want, i)
    const choice = choices.get(key)
    if (choice) choice.indexes.push(want.index)
    else choices.set(key, { any: !!want.any, indexes: [want.index] })
  })
  return [...choices.values()]
}

/** And back. A plain list of indexes needs no choice numbers. */
export function wantsOf(code: string, choices: Choice[]): WantRef[] {
  const plain = choices.every((c) => !c.any && c.indexes.length === 1)
  return choices.flatMap(({ any, indexes }, i) =>
    indexes.map((index): IndexRef | WantRef =>
      plain ? { code, index } : { code, index, choice: i + 1, any }
    )
  )
}

export const sameChoices = (a: Choice[], b: Choice[]) => {
  const text = (choices: Choice[]) =>
    JSON.stringify(
      choices.map(({ any, indexes }) => [any, [...indexes].sort()])
    )
  return text(a) === text(b)
}

/** Without these indexes, and without any choice that leaves empty. */
export const withoutIndexes = (
  choices: Choice[],
  gone: string[],
  /** Named by hand now, so what is left of a time is these ones only. */
  named = false
): Choice[] =>
  choices
    .map((choice) => {
      const indexes = choice.indexes.filter((i) => !gone.includes(i))
      return indexes.length === choice.indexes.length
        ? choice
        : { any: choice.any && !named, indexes }
    })
    .filter(({ indexes }) => indexes.length > 0)

/**
 * When each index of a module has the classes that tell it apart: "Thu
 * 1230-1420", or "Tue 0830-0920 + Thu 1230-1420". "" when it has none of its
 * own. Indexes with the same text are at the same time.
 */
export function indexTimes(
  indexes: Record<string, Index[]>
): Map<string, string> {
  return new Map(
    Object.entries(ownSessions(indexes)).map(([index, own]) => [
      index,
      [
        ...new Set(
          own.map((s) =>
            s.day ? `${shortDayName(s.day)} ${s.time}` : "Online"
          )
        )
      ].join(" + ")
    ])
  )
}

/** Every index at the same time as this one, itself included. */
export const sameTime = (times: Map<string, string>, index: string) => {
  const time = times.get(index)
  return time === undefined
    ? [index]
    : [...times].filter(([, other]) => other === time).map(([key]) => key)
}

/**
 * Plain indexes, as the board has them, with those that make up a whole time
 * put together. `aside` are indexes of that time nobody needs to want here.
 */
export function wantedTimes(
  wanted: string[],
  times: Map<string, string>,
  aside: string[]
): Choice[] {
  const done = new Set<string>()
  return wanted.flatMap((index) => {
    if (done.has(index)) return []
    const all = sameTime(times, index).filter((i) => !aside.includes(i))
    if (all.length < 2 || !all.every((i) => wanted.includes(i)))
      return [one(index)]
    all.forEach((i) => done.add(i))
    return [{ any: true, indexes: all }]
  })
}

/** "10061", "10061 or 10062", "10061, 10062 or 10063". */
export const orList = (items: string[]) =>
  items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`

/**
 * "Any Thu 1230-1420", "Any other Thu 1230-1420" when the rest of that time is
 * named elsewhere (their own index, or another choice), or "84581 or 84582".
 */
export function choiceLabel(
  { any, indexes }: Choice,
  times: Map<string, string>,
  elsewhere: string[] = []
): string {
  const time = times.get(indexes[0])
  // Several classes make a long time, so a few numbers say it better.
  const long = time?.includes(" + ") && indexes.length <= 3
  if (!any || time === undefined || long) return orList(indexes)
  const other = sameTime(times, indexes[0]).some(
    (index) => !indexes.includes(index) && elsewhere.includes(index)
  )
  return `Any ${other ? "other " : ""}${time || "index"}`
}

/** One label each, for a request that gives `have`. */
export const choiceLabels = (
  choices: Choice[],
  times: Map<string, string>,
  have = ""
) => {
  const all = [have, ...wantedIndexes(choices)]
  return choices.map((choice) => choiceLabel(choice, times, all))
}

const LINK = /^(?:to|-|and|at)$/

/**
 * Whether a class starts in the first hour typed and ends by the second, as in
 * "10 to 12" or "2-4pm". Classes run 0800 to 2230, so 1 to 7 are afternoon.
 */
function withinHours(slot: Index, hours: number[]) {
  const { startTime, endTime } = parseTimeNumber(slot)
  const [from, until] = hours.map((h) => (h < 8 ? h + 12 : h))
  return (
    Math.floor(startTime / 100) === from &&
    (until === undefined || endTime < (until + 1) * 100)
  )
}

/**
 * How an index matches what was typed: by its "number", by its "time" (or group
 * or venue), or null. Every word has to fit, so "thu 1230" and "thursday 10 to
 * 12" both work.
 */
export function searchIndex(
  index: string,
  classes: Index[],
  query: string
): "number" | "time" | null {
  const text = query
    .trim()
    .toLowerCase()
    // "10-12" is two hours, and "1230-1420" one time.
    .replace(/\b(\d{1,2}(?:am|pm)?)\s*-\s*(\d{1,2}(?:am|pm)?)\b/g, "$1 $2")
  const words = text.split(/\s+/).filter((word) => word && !LINK.test(word))
  if (!words.length) return "time"
  const key = index.toLowerCase()
  const hours: number[] = []
  const rest = words.filter((word) => {
    const hour = parseHour(word)
    if (Number.isNaN(hour)) return true
    hours.push(hour)
    return false
  })
  const fits = classes.some(
    (c) =>
      (!hours.length || withinHours(c, hours)) &&
      rest.every((word) =>
        [
          shortDayName(c.day).toLowerCase() === word.slice(0, 3) &&
          word.length > 2
            ? word
            : "",
          c.time,
          c.group,
          c.venue,
          c.type
        ].some((field) => field?.toLowerCase().includes(word))
      )
  )
  if (fits) return "time"
  return words.length === 1 && key.includes(words[0]) ? "number" : null
}
