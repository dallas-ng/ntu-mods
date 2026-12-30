import { gunzipSync, gzipSync } from "node:zlib"

export const COLUMNS = "sem,code,index_key,at,vacancies,waitlist"
/** No quotes or commas, so a row is safe in a CSV file and in SQL. */
export const ROW = /^[^\s,'"]+,[^\s,'"]+,[^\s,'"]+,\d+,-?\d+,-?\d+$/

/** Each row as a line of the file. */
export const pack = (rows: string[]): Uint8Array =>
  gzipSync([COLUMNS, ...rows, ""].join("\n"))

export function unpack(file: Uint8Array): string[] {
  const [columns, ...rows] = gunzipSync(file).toString().trimEnd().split("\n")
  const wrong = rows.find((row) => !ROW.test(row))
  if (columns !== COLUMNS || wrong !== undefined)
    throw new Error(`Not a vacancy history backup: ${wrong ?? columns}`)
  return rows
}
