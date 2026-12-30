import { LATEST_SEMESTER_SQL } from "@/lib/server/db/queries"
import { parseSharePath, type SharedSwap } from "@/lib/swap/share"

/**
 * The swap in a share link, with its module's title. Null unless the module has
 * all of its indexes this semester, so nobody can put their own words in a
 * preview of ours.
 */
export async function readShared(
  data: D1Database | undefined,
  params: Record<string, string | undefined>
): Promise<(SharedSwap & { title: string }) | null> {
  const shared = parseSharePath(params)
  if (!shared || !data) return null
  const indexes = [shared.have.index, ...shared.wants]
  const row = await data
    .prepare(
      `SELECT o.title, (SELECT COUNT(*) FROM class_indexes c
         WHERE c.sem = o.sem AND c.code = o.code
         AND c.index_key IN (SELECT value FROM json_each(?2))) AS n
       FROM offerings o WHERE o.code = ?1 AND o.sem = (${LATEST_SEMESTER_SQL})`
    )
    .bind(shared.have.code, JSON.stringify(indexes))
    .first<{ title: string; n: number }>()
  return row?.n === indexes.length ? { ...shared, title: row.title } : null
}
