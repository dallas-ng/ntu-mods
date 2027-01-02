import { readSession } from "@/lib/server/db/read-session"
import { DAY_MS } from "@/lib/swap/config"
import { isSwapOpen, swapWindow } from "@/lib/swap/phase"
import type { BoardOffer, IndexSwapStats, SwapBoard } from "@/lib/swap/types"

import { currentPhase, currentSwap, isMissingTable } from "./semester"
import { rowsOf } from "./sql"

/** The public board: counts only, no id, name or address. */

const TAKEN_DAYS_MS = 7 * DAY_MS

async function readSemester(db: D1Database, sem: string, now: number) {
  const results = await db.batch([
    db
      .prepare(
        `SELECT have_code AS code, have_index AS "index", COUNT(*) AS count,
           MAX(updated_at) AS updatedAt
         FROM requests WHERE sem = ?1 AND status = 'open'
         GROUP BY have_code, have_index ORDER BY have_code, have_index`
      )
      .bind(sem),
    db
      .prepare(
        `SELECT r.have_code AS haveCode, r.have_index AS haveIndex, w.code,
           w.index_key AS "index", COUNT(*) AS count
         FROM requests r JOIN request_wants w ON w.request_id = r.id
         WHERE r.sem = ?1 AND r.status = 'open'
         GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, count DESC, 3, 4`
      )
      .bind(sem),
    db
      .prepare(
        "SELECT code, index_key, taken, updated_at, taken_at FROM index_stats WHERE sem = ?1"
      )
      .bind(sem),
    db
      .prepare(
        `SELECT a_code, a_index, b_code, b_index, at FROM taken_swaps
         WHERE sem = ?1 AND at > ?2 ORDER BY at DESC, id DESC LIMIT 50`
      )
      .bind(sem, now - TAKEN_DAYS_MS)
  ])
  return {
    offers: rowsOf<Omit<BoardOffer, "wants">>(results[0]),
    wants: rowsOf<{
      haveCode: string
      haveIndex: string
      code: string
      index: string
      count: number
    }>(results[1]),
    stats: rowsOf<{
      code: string
      index_key: string
      taken: number
      updated_at: number
      taken_at: number | null
    }>(results[2]),
    taken: rowsOf<{
      a_code: string
      a_index: string
      b_code: string
      b_index: string
      at: number
    }>(results[3])
  }
}

export async function readBoard(
  db: D1Database | undefined,
  now: number
): Promise<SwapBoard> {
  const current = currentSwap(now)
  const board = (sem: string | null): SwapBoard => {
    const window = sem ? swapWindow(sem) : null
    return {
      semester: sem,
      phase: currentPhase(window, now),
      opensAt: window?.opensAt ?? null,
      addDropAt: window?.addDropAt ?? null,
      closesAt: window?.closesAt ?? null,
      offers: [],
      recentlyTaken: [],
      stats: {}
    }
  }
  const empty = { ...board(current.sem), semester: null }
  if (!db) return empty
  const reader = readSession(db)

  let sem = current.sem
  let read
  try {
    read = await readSemester(reader, sem, now)
    // Off season, show the last semester that had any swaps.
    if (!read.stats.length && !isSwapOpen(current.phase)) {
      const last = await reader
        .prepare("SELECT MAX(sem) AS sem FROM index_stats")
        .first<{ sem: string | null }>()
      if (last?.sem) {
        sem = last.sem
        read = await readSemester(reader, sem, now)
      }
    }
  } catch (error) {
    if (isMissingTable(error)) return empty
    throw error
  }

  const result = board(sem)
  const offers = new Map(
    read.offers.map((offer) => [
      `${offer.code} ${offer.index}`,
      { ...offer, wants: [] } as BoardOffer
    ])
  )
  const wanted = new Map<string, number>()
  for (const want of read.wants) {
    offers
      .get(`${want.haveCode} ${want.haveIndex}`)
      ?.wants.push([want.code, want.index, want.count])
    const key = `${want.code} ${want.index}`
    wanted.set(key, (wanted.get(key) ?? 0) + want.count)
  }
  result.offers = [...offers.values()]
  for (const row of read.stats) {
    const key = `${row.code} ${row.index_key}`
    const stats: IndexSwapStats = [
      offers.get(key)?.count ?? 0,
      wanted.get(key) ?? 0,
      row.taken,
      row.updated_at,
      row.taken_at
    ]
    ;(result.stats[row.code] ??= {})[row.index_key] = stats
  }
  result.recentlyTaken = read.taken.map((t) => ({
    a: { code: t.a_code, index: t.a_index },
    b: { code: t.b_code, index: t.b_index },
    at: t.at
  }))
  return result
}
