/// <reference types="astro/client" />

// Added by the inline integration in astro.config.mjs; see
// src/astro/lib/interaction-directive.ts and scroll-directive.ts.
declare namespace Astro {
  interface ClientDirectives {
    "client:interaction"?: boolean
    "client:scroll"?: boolean | string
  }
}

// Deliberately minimal and hand-written rather than pulling in
// @cloudflare/workers-types — that package redeclares global Response/fetch/
// Request, which collides with the "dom" lib the client React code relies on
// through this same tsconfig.json.
// Only the surface actually used is declared. Bind parameters are `unknown`
// rather than a D1 value union because every call site passes strings.
interface D1Result<T> {
  results?: T[]
  meta?: { changes: number }
}

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  first<T>(): Promise<T | null>
  all<T>(): Promise<D1Result<T>>
  run(): Promise<{ meta: { changes: number } }>
}

interface D1Database {
  prepare(query: string): D1PreparedStatement
  batch(statements: D1PreparedStatement[]): Promise<D1Result<unknown>[]>
}

/** The private R2 bucket that holds the weekly vacancy history backups. */
interface BackupBucket {
  list(options: { prefix: string }): Promise<{
    objects: { key: string }[]
  }>
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>
  head(key: string): Promise<{ key: string } | null>
  put(key: string, value: Uint8Array): Promise<unknown>
  delete(key: string): Promise<void>
}

interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

// Cloudflare Email Service, the send_email binding.
interface SendEmailBinding {
  send(message: {
    to: string
    from: { email: string; name?: string }
    subject: string
    text: string
    html?: string
  }): Promise<{ messageId: string }>
}

interface AnalyticsEngineDataset {
  writeDataPoint(point: {
    indexes?: string[]
    blobs?: string[]
    doubles?: number[]
  }): void
}

interface WorkersCachePurgeOptions {
  tags?: string[]
  pathPrefixes?: string[]
  purgeEverything?: boolean
}

interface WorkersCachePurgeResult {
  success: boolean
  errors?: { code: number; message: string }[]
}

interface WorkersCache {
  purge(options: WorkersCachePurgeOptions): Promise<WorkersCachePurgeResult>
  invalidate(
    options: WorkersCachePurgeOptions
  ): Promise<WorkersCachePurgeResult>
}

interface WorkerEnv {
  ASSETS: {
    fetch(input: string | URL | Request): Promise<Response>
  }
  // Source of truth for module data. Optional because it is absent in local
  // dev runs that have no remote binding configured.
  DB?: D1Database
  RESEND_KEY?: string
  // Where pipeline alerts are sent. A secret: the repository is public.
  ALERT_EMAIL?: string
  // Workers Rate Limiting bindings; absent in local dev.
  MODULE_API_LIMITER?: RateLimiter
  FEEDBACK_LIMITER?: RateLimiter
  VIEWS_LIMITER?: RateLimiter
  WALK_LIMITER?: RateLimiter
  MCP_LIMITER?: RateLimiter
  COURSE_VACANCIES_LIMITER?: RateLimiter
  ADMIN_LOGIN_LIMITER?: RateLimiter
  SWAP_AUTH_LIMITER?: RateLimiter
  SWAP_LIMITER?: RateLimiter
  // Index swap (docs/deployment.md). Its own database because it holds
  // personal data. Absent until created, and in previews.
  SWAPS_DB?: D1Database
  // Private bucket for the weekly vacancy history backup. Never give it a
  // public address. Absent in previews.
  BACKUPS?: BackupBucket
  // Signs sign-in codes. Sign-in is off without it.
  SWAP_SECRET?: string
  // Not bound in wrangler.jsonc yet; index swap sign-in is not ready without it.
  EMAIL?: SendEmailBinding
  TURNSTILE_SECRET_KEY?: string
  TURNSTILE_SITE_KEY?: string
  // The bot's login credentials from @BotFather. Telegram is not offered
  // without both.
  TELEGRAM_CLIENT_ID?: string
  TELEGRAM_CLIENT_SECRET?: string
  // Any value stops the swap job and every swap change. A secret.
  INDEX_SWAP_DISABLED?: string
  CARD_LIMITER?: RateLimiter
  // Password and session HMAC secret for /cmd. Admin is disabled when either
  // is unset, or in production when the password is under 16 characters.
  ADMIN_PASSWORD?: string
  ADMIN_SESSION_SECRET?: string
  // Shared secret authenticating POST /api/cache-purge from scripts/deploy.mjs.
  CACHE_PURGE_TOKEN?: string
  // Fine-grained read-only GitHub token (PAT) for /cmd's workflow and pull
  // request reads; without it requests are anonymous (60 an hour).
  GITHUB_READ_TOKEN?: string
  // Fine-grained token with write access to Actions only, to start pipelines on
  // time and for "Run now" on /cmd. Without it GitHub starts them, hours late.
  GITHUB_RUN_TOKEN?: string
  // Any value turns /mcp off (503). A secret, so deploys keep it.
  MCP_DISABLED?: string
  // Any value stops the vacancy sweep. A secret, like
  // MCP_DISABLED, so deploys keep it.
  VACANCY_SWEEP_DISABLED?: string
  PUBLIC_POSTHOG_TOKEN?: string
  // Usage counts (src/lib/server/metrics.ts). Absent in local dev and previews.
  API_METRICS?: AnalyticsEngineDataset
  API_METRICS_DISABLED?: string
  // Service binding to the ntu-mods-archive worker. Absent in previews and
  // local dev, in which case requests fall through to Astro.
  ARCHIVE?: {
    fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
  }
}

// The Workers edge cache; lib.dom's CacheStorage has no `default`.
interface CacheStorage {
  readonly default: Cache
}

declare module "cloudflare:workers" {
  export const env: WorkerEnv
  export const cache: WorkersCache | undefined
  export function waitUntil(promise: Promise<unknown>): void
}

interface ImportMetaEnv {
  readonly PUBLIC_POSTHOG_TOKEN: string
  /** Hash of public/data/api at build time; see astro.config.mjs. */
  readonly PUBLIC_DATA_VERSION?: string
  /** Git commit SHA at build time for MCP analytics; see astro.config.mjs. */
  readonly SERVER_BUILD?: string
  /** Hash of course vacancy response code for caches.default versioning. */
  readonly VACANCY_CACHE_VERSION?: string
  /** True only while `astro build` prerenders pages; see astro.config.mjs. */
  readonly PRERENDERING: boolean
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
