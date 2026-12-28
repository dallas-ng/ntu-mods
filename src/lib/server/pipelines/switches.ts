import { PIPELINES, type Pipeline } from "@/lib/pipelines"
import { noTable } from "@/lib/server/db/no-table"

export type PipelineAction = "on" | "off" | "run"

export interface PipelineEvent {
  at: number
  pipeline: string
  action: PipelineAction
}

/** The newest on or off event per pipeline. */
export type Switches = Map<string, { on: boolean; at: number }>

// SQLite takes `action` and `at` from the row that MAX(id) picked.
const SWITCHES_SQL = `SELECT pipeline, action, at, MAX(id) FROM pipeline_events
  WHERE action IN ('on', 'off') GROUP BY pipeline`

/**
 * Without the table nothing was ever switched off, so every pipeline is on. Any
 * other error is thrown: a pipeline must not run because its switch is unread.
 */
async function events(query: D1PreparedStatement): Promise<PipelineEvent[]> {
  try {
    return (await query.all<PipelineEvent>()).results ?? []
  } catch (error) {
    if (noTable(error)) return []
    throw error
  }
}

export async function readSwitches(db: D1Database): Promise<Switches> {
  return new Map(
    (await events(db.prepare(SWITCHES_SQL))).map(({ pipeline, action, at }) => [
      pipeline,
      { on: action === "on", at }
    ])
  )
}

/** Every time a pipeline was switched on or off, newest first. */
export const readSwitchLog = (db: D1Database): Promise<PipelineEvent[]> =>
  events(
    db.prepare(
      `SELECT at, pipeline, action FROM pipeline_events
  WHERE action IN ('on', 'off') ORDER BY id DESC LIMIT 200`
    )
  )

/** Off in pipelines/registry.json wins: /cmd cannot turn that back on. */
export const isOn = (pipeline: Pipeline, switches: Switches): boolean =>
  pipeline.enabled && (switches.get(pipeline.id)?.on ?? true)

/** For the Worker's own pipelines, just before they fetch anything. */
export async function isPipelineOn(
  db: D1Database,
  id: string
): Promise<boolean> {
  const pipeline = PIPELINES.find((p) => p.id === id)
  return pipeline !== undefined && isOn(pipeline, await readSwitches(db))
}

/** Pipelines run by hand have no switch: nothing starts them but a person. */
export const hasSwitch = (pipeline: Pipeline): boolean =>
  pipeline.enabled && pipeline.runsOn !== "manual"

export async function recordEvent(
  db: D1Database,
  event: PipelineEvent
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO pipeline_events (at, pipeline, action) VALUES (?1, ?2, ?3)"
    )
    .bind(event.at, event.pipeline, event.action)
    .run()
}

export const recentEvents = (
  db: D1Database,
  limit: number
): Promise<PipelineEvent[]> =>
  events(
    db
      .prepare(
        "SELECT at, pipeline, action FROM pipeline_events ORDER BY id DESC LIMIT ?1"
      )
      .bind(limit)
  )
