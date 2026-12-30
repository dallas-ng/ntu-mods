import { gunzipSync } from "node:zlib"

export const COLUMNS = "sem,code,index_key,at,vacancies,waitlist"
/** No quotes or commas, so a row is safe in a CSV file and in SQL. */
export const ROW = /^[^\s,'"]+,[^\s,'"]+,[^\s,'"]+,\d+,-?\d+,-?\d+$/

/** Packs a backup a page at a time, each row as a line of the file. */
export function packer() {
  const gzip = new CompressionStream("gzip")
  const file = new Response(gzip.readable).arrayBuffer()
  const writer = gzip.writable.getWriter()
  const add = (lines: string[]) =>
    writer.write(new TextEncoder().encode(`${lines.join("\n")}\n`))
  void add([COLUMNS])
  return {
    add,
    finish: async () => {
      await writer.close()
      return new Uint8Array(await file)
    }
  }
}

/** A backup's rows one by one, as all of them at once take far more memory. */
export function* unpack(file: Uint8Array): Generator<string, undefined> {
  const text = gunzipSync(file)
  let wanted: string | RegExp = COLUMNS
  let count = 0
  for (let start = 0; start < text.length; count++) {
    const newline = text.indexOf("\n", start)
    const end = newline < 0 ? text.length : newline
    const line = text.toString("utf8", start, end)
    if (typeof wanted === "string" ? line !== wanted : !wanted.test(line))
      throw new Error(`Not a vacancy history backup: ${line}`)
    if (count) yield line
    wanted = ROW
    start = end + 1
  }
  if (count < 2) throw new Error("Not a vacancy history backup: it has no rows")
}
