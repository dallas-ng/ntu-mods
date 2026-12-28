/**
 * Rule-based intent parser for module search.
 *
 * Turns the phrases students actually type ("easy bde with no exam on friday")
 * into the filters the site already has, and leaves everything else as
 * keywords. Pure and framework-free so `/mods`, the landing pages, the MCP
 * server and WebMCP share one interpretation.
 */

import { MODULE_LABELS, type ModuleLabelId } from "@/lib/module-labels"
import { getTopic } from "@/lib/module-topics"
import { dayName, DAYS, formatAu, shortDayName } from "@/lib/format"

export interface SearchChip {
  id: string
  label: string
}

export interface SearchIntent {
  /** Keywords left after recognised phrases were removed. */
  text: string
  moduleType?: "GLOAD"
  moduleLabels: ModuleLabelId[]
  /** 1 = Monday ... 7 = Sunday. */
  excludeDays: number[]
  au?: number
  topic?: string
  /** Words we cannot measure, kept so the UI can say so. */
  unmeasurable: string[]
  chips: SearchChip[]
}

interface Token {
  raw: string
  lower: string
  consumed: boolean
}

interface Parsed {
  moduleType?: "GLOAD"
  labels: Set<ModuleLabelId>
  days: Set<number>
  au?: number
  topic?: string
  unmeasurable: string[]
}

/** Short forms people type besides "tue" and "thu". */
const OTHER_DAY_NAMES: Record<number, string[]> = {
  2: ["tues"],
  4: ["thur", "thurs"]
}

/** The words that name a day, in lower case: 5 gives "friday" and "fri". */
export const dayWords = (day: number) => [
  dayName(day).toLowerCase(),
  shortDayName(day).toLowerCase(),
  ...(OTHER_DAY_NAMES[day] ?? [])
]

const STOPWORDS = new Set(["with", "and", "on", "modules", "module", "mods"])

const UNMEASURABLE = [
  "low effort",
  "easy",
  "chill",
  "slack",
  "light",
  "fun",
  "interesting"
]

interface Rule {
  length: number
  matches: (tokens: Token[], i: number) => boolean
  apply: (parsed: Parsed, tokens: Token[], i: number) => void
}

function sequence(words: string[], apply: (parsed: Parsed) => void): Rule {
  return {
    length: words.length,
    matches: (tokens, i) =>
      words.every(
        (word, offset) =>
          tokens[i + offset] !== undefined &&
          !tokens[i + offset].consumed &&
          tokens[i + offset].lower === word
      ),
    apply
  }
}

/** One rule per phrase, all sharing the same effect. */
function sequences(
  phrases: string[][],
  apply: (parsed: Parsed) => void
): Rule[] {
  return phrases.map((words) => sequence(words, apply))
}

function normalizeToken(raw: string): string {
  return raw.toLowerCase().replace(/^[^\p{L}\p{N}/]+|[^\p{L}\p{N}/]+$/gu, "")
}

function tokenize(query: string): Token[] {
  return query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((raw) => ({
      raw,
      lower: normalizeToken(raw),
      consumed: false
    }))
}

const RULES: Rule[] = [
  // Days: "not on Friday", "no Friday", "Friday free", "free Friday", and
  // "on Friday" as in "no exam on Friday".
  ...DAYS.slice(1).flatMap((_, i) =>
    dayWords(i + 1).flatMap((name) =>
      [
        ["not", "on", name],
        ["no", name],
        [name, "free"],
        ["free", name],
        ["on", name]
      ].map((words) => sequence(words, (parsed) => parsed.days.add(i + 1)))
    )
  ),
  // Labels and module type.
  ...sequences([["bde"], ["bdes"], ["broadening"]], (parsed) => {
    parsed.moduleType = "GLOAD"
  }),
  ...sequences(
    [
      ["no", "exam"],
      ["no", "exams"],
      ["without", "exam"],
      ["without", "exams"],
      ["exam", "free"],
      ["exams", "free"],
      ["no", "final"],
      ["no", "finals"]
    ],
    (parsed) => parsed.labels.add("noExam")
  ),
  ...sequences(
    [
      ["no", "prereq"],
      ["no", "prereqs"],
      ["no", "prerequisite"],
      ["no", "prerequisites"]
    ],
    (parsed) => parsed.labels.add("noPrerequisites")
  ),
  ...sequences([["pass/fail"], ["pass", "fail"]], (parsed) =>
    parsed.labels.add("passFail")
  ),
  // Topics that map to a landing page. Other topic words stay as keywords.
  ...sequences([["language"], ["languages"]], (parsed) => {
    parsed.topic = "languages"
  }),
  ...sequences([["sport"], ["sports"]], (parsed) => {
    parsed.topic = "sports"
  }),
  // Words we cannot turn into a filter.
  ...UNMEASURABLE.map((phrase) =>
    sequence(phrase.split(" "), (parsed) => {
      parsed.unmeasurable.push(phrase)
    })
  ),
  // AU, either "3 au" or "4au".
  {
    length: 2,
    matches: (tokens, i) =>
      tokens[i + 1] !== undefined &&
      !tokens[i].consumed &&
      !tokens[i + 1].consumed &&
      /^[1-9]$/.test(tokens[i].lower) &&
      tokens[i + 1].lower === "au",
    apply: (parsed, tokens, i) => {
      parsed.au = Number(tokens[i].lower)
    }
  },
  {
    length: 1,
    matches: (tokens, i) =>
      !tokens[i].consumed && /^[1-9]au$/.test(tokens[i].lower),
    apply: (parsed, tokens, i) => {
      parsed.au = Number(tokens[i].lower.replace("au", ""))
    }
  }
]

const SORTED_RULES = [...RULES].sort((a, b) => b.length - a.length)

export function parseSearchIntent(query: string): SearchIntent {
  const tokens = tokenize(query)
  const parsed: Parsed = {
    labels: new Set(),
    days: new Set(),
    unmeasurable: []
  }

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].consumed) continue
    for (const rule of SORTED_RULES) {
      if (!rule.matches(tokens, i)) continue
      rule.apply(parsed, tokens, i)
      for (let offset = 0; offset < rule.length; offset++) {
        tokens[i + offset].consumed = true
      }
      i += rule.length - 1
      break
    }
  }

  const intentParsed = Boolean(
    parsed.moduleType ||
    parsed.labels.size > 0 ||
    parsed.days.size > 0 ||
    parsed.au ||
    parsed.topic ||
    parsed.unmeasurable.length > 0
  )

  const text = tokens
    .filter(
      (token) =>
        !token.consumed && !(intentParsed && STOPWORDS.has(token.lower))
    )
    .map((token) => token.raw)
    .join(" ")
    .trim()

  const moduleLabels = MODULE_LABELS.map((label) => label.id).filter((id) =>
    parsed.labels.has(id)
  )
  const excludeDays = [...parsed.days].sort((a, b) => a - b)
  const unmeasurable = [...new Set(parsed.unmeasurable)]

  const chips: SearchChip[] = []
  if (parsed.moduleType === "GLOAD") {
    chips.push({ id: "bde", label: "BDE" })
  }
  for (const { id, label } of MODULE_LABELS) {
    if (parsed.labels.has(id)) chips.push({ id, label })
  }
  for (const day of excludeDays) {
    const label = dayName(day)
    chips.push({ id: `notOn${label}`, label: `Not on ${label}` })
  }
  if (parsed.au) {
    chips.push({ id: `au${parsed.au}`, label: `${formatAu(parsed.au)} AU` })
  }
  if (parsed.topic) {
    const topic = getTopic(parsed.topic)
    chips.push({
      id: `topic-${parsed.topic}`,
      label: topic?.name ?? parsed.topic
    })
  }

  return {
    text,
    ...(parsed.moduleType ? { moduleType: parsed.moduleType } : {}),
    moduleLabels,
    excludeDays,
    ...(parsed.au ? { au: parsed.au } : {}),
    ...(parsed.topic ? { topic: parsed.topic } : {}),
    unmeasurable,
    chips
  }
}
