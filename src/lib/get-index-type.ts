import type { IndexTypeColorKey } from "@/config/appearance-settings"
import { COURSE_TYPE, INDEX_TYPES } from "@/lib/module-constants"

/** The class type NTU's text names, such as "LEC" for "LEC/STUDIO". */
export const getIndexType = (type: string): IndexType =>
  INDEX_TYPES.find((known) => type.includes(known)) ?? "LEC"

/** "LAB" -> "Lab"; a type NTU has not used before stays as it is. */
export const indexTypeName = (type: string): string =>
  INDEX_TYPES.some((known) => type.includes(known))
    ? COURSE_TYPE[getIndexType(type)]
    : type

/** The lower-case key the colour tokens and settings use. */
export const getIndexColorKey = (type: string) =>
  getIndexType(type).toLowerCase() as IndexTypeColorKey
