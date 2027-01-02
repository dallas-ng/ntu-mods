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
    },
    abort: async () => {
      await writer.abort().catch(() => {})
      await file.catch(() => {})
    }
  }
}

/** A backup's rows one by one, as all of them at once take far more memory. */
export async function* unpack(
  input: ReadableStream<Uint8Array> | Uint8Array
): AsyncGenerator<string, undefined> {
  let source: ReadableStream<Uint8Array>
  if (input instanceof Uint8Array) {
    const bytes = input
    source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes)
        controller.close()
      }
    })
  } else source = input
  const reader = source.pipeThrough(new DecompressionStream("gzip")).getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let wanted: string | RegExp = COLUMNS
  let count = 0
  let ended = false
  const check = (line: string) => {
    if (typeof wanted === "string" ? line !== wanted : !wanted.test(line))
      throw new Error(`Not a vacancy history backup: ${line}`)
    wanted = ROW
    return count++ ? line : undefined
  }
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let newline: number
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        const row = check(line)
        if (row !== undefined) yield row
      }
    }
    buffer += decoder.decode()
    if (buffer.length > 0) {
      const row = check(buffer)
      if (row !== undefined) yield row
    }
    ended = true
    if (count < 2)
      throw new Error("Not a vacancy history backup: it has no rows")
  } finally {
    if (!ended) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
