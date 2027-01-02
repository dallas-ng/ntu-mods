// Prints the SQL that puts a downloaded backup's rows back:
//   npx tsx scripts/vacancy-restore.mts <file> > restore.sql
import fs from "node:fs"
import { pathToFileURL } from "node:url"

import { COLUMNS, unpack } from "../src/lib/vacancy/backup-file.ts"

/** SQL that adds a backup's rows to vacancy_history, and changes no others. */
export function toSql(rows: string[]): string {
  const statements: string[] = []
  for (let i = 0; i < rows.length; i += 500) {
    const values = rows.slice(i, i + 500).map((row) => {
      const [sem, code, index, ...numbers] = row.split(",")
      return `('${sem}','${code}','${index}',${numbers.join(",")})`
    })
    statements.push(
      `INSERT OR IGNORE INTO vacancy_history (${COLUMNS}) VALUES\n${values.join(",\n")};\n`
    )
  }
  return statements.join("")
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [file] = process.argv.slice(2)
  if (!file) throw new Error("Give the backup file to restore.")
  const rows: string[] = []
  for await (const row of unpack(fs.readFileSync(file))) rows.push(row)
  process.stdout.write(toSql(rows))
}
