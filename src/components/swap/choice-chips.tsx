"use client"

import { useMemo } from "react"

import { useSemIndexes } from "@/hooks/use-season-indexes"
import { choiceLabels, indexTimes, type Choice } from "@/lib/swap/choices"

import IndexPeek from "./index-peek"

/** When each index of a module is, for naming choices. */
export function useIndexTimes(code: string, semester: string) {
  const { indexes } = useSemIndexes(semester)
  const all = indexes[code]
  return useMemo(() => indexTimes(all ?? {}), [all])
}

/** A request's choices, best first: "Any Thu 1230-1420" or an index. */
export const ChoiceChips = ({
  code,
  choices,
  have,
  semester
}: {
  code: string
  choices: Choice[]
  /** The index they give. */
  have: string
  semester: string
}) => {
  const labels = choiceLabels(choices, useIndexTimes(code, semester), have)
  return choices.map(({ indexes }, i) => (
    <IndexPeek
      key={indexes[0]}
      code={code}
      index={indexes[0]}
      indexes={indexes}
      semester={semester}
      mine={have}>
      {labels[i]}
    </IndexPeek>
  ))
}
