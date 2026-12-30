import { readOffered } from "@/lib/server/swap/course"
import { wantedIndexes } from "@/lib/swap/choices"
import { parseSharePath } from "@/lib/swap/share"

/**
 * The swap in a share link, with its module. Null unless the module has all of
 * its indexes this semester, so nobody can put their own words in a preview of
 * ours.
 */
export async function readShared(params: Record<string, string | undefined>) {
  const shared = parseSharePath(params)
  if (!shared) return null
  const { have, wants } = shared
  const offering = await readOffered(have.code, [
    have.index,
    ...wantedIndexes(wants)
  ])
  return offering && { ...shared, offering }
}
