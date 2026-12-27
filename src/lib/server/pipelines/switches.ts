import { PIPELINES, type Pipeline } from "@/lib/pipelines"

export type PipelineAction = "on" | "off" | "run" | "publish"

export interface PipelineEvent {
  at: number
  pipeline: string
  action: PipelineAction
  detail: string | null
}

/** The newest on or off event per pipeline. */
export type Switches = Map<string, { on: boolean; at: number }>

// SQLite takes `action` and `at` from the row that MAX(id) picked.
const SWITCHES_SQL = `SELECT pipeline, action, at, MAX(id) FROM pipeline_events
  WHERE action IN ('on', 'off') GROUP BY pipeline`

export async function readSwitches(db: D1Database): Promise<Switches> {
  const { results = [] } = await db.prepare(SWITCHES_SQL).all<PipelineEvent>()
  return new Map(
    results.map(({ pipeline, action, at }) => [
      pipeline,
      { on: action === "on", at }
    ])
  )
}

/** Every time a pipeline was switched on or off, newest first. */
export async function readSwitchLog(db: D1Database): Promise<PipelineEvent[]> {
  const { results = [] } = await db
    .prepare(
      `SELECT at, pipeline, action, detail FROM pipeline_events
  WHERE action IN ('on', 'off') ORDER BY id DESC LIMIT 200`
    )
    .all<PipelineEvent>()
  return results
}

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
      "INSERT INTO pipeline_events (at, pipeline, action, detail) VALUES (?1, ?2, ?3, ?4)"
    )
    .bind(event.at, event.pipeline, event.action, event.detail)
    .run()
}

export async function recentEvents(
  db: D1Database,
  limit: number
): Promise<PipelineEvent[]> {
  const { results = [] } = await db
    .prepare(
      "SELECT at, pipeline, action, detail FROM pipeline_events ORDER BY id DESC LIMIT ?1"
    )
    .bind(limit)
    .all<PipelineEvent>()
  return results
}
