import registry from "../../pipelines/registry.json"

/** One entry of pipelines/registry.json, the list of every data pipeline. */
export interface Pipeline {
  id: string
  name: string
  source: string
  /** Off here is off everywhere; /cmd cannot turn it back on. */
  enabled: boolean
  runsOn: "github" | "worker" | "manual"
  workflow: string | null
  /** Cron in UTC, or null when something else starts it. */
  schedule: string | null
  /** Alert when the last good run is older than this. */
  maxAgeHours: number | null
  command: string[] | null
  approval: "pull-request" | "merged-data" | "none"
  /** The branch its pull requests come from. */
  branch: string | null
  hosts: string[]
  writes: string[]
  tables: string[]
}

export const PIPELINES = registry.pipelines as Pipeline[]
