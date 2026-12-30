import type { APIRoute } from "astro"
import { cache as workersCache, env } from "cloudflare:workers"

import {
  bodyTooLarge,
  isJsonContentType,
  readTextLimited
} from "@/lib/server/guard"
import { json, jsonError, NOINDEX_HEADER } from "@/lib/server/json"

export const prerender = false

const MAX_BODY_BYTES = 32_768
const MAX_OPS_PER_REQUEST = 100
const MIN_TOKEN_LENGTH = 16
// Cloudflare Cache-Tag rules: printable ASCII without whitespace or commas.
const VALID_TAG = /^[\x21-\x2b\x2d-\x7e]{1,128}$/
// Cloudflare pathPrefixes rules: path starting with "/", no scheme/host/query/fragment/whitespace.
const VALID_PREFIX = /^\/[^\s?#]{0,512}$/
const NO_STORE_HEADERS = {
  ...NOINDEX_HEADER,
  "Cache-Control": "no-store"
} as const

const encoder = new TextEncoder()
const enc = (value: string) => encoder.encode(value)

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length &&
  a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0

async function bearerMatches(
  request: Request,
  expected: string
): Promise<boolean> {
  const header = request.headers.get("authorization") ?? ""
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim())
  if (!match) return false
  const key = await crypto.subtle.importKey(
    "raw",
    enc(expected),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  )
  const [a, b] = await Promise.all(
    [match[1], expected].map((value) =>
      crypto.subtle.sign("HMAC", key, enc(value))
    )
  )
  return sameBytes(new Uint8Array(a), new Uint8Array(b))
}

function parsePurgePayload(raw: string): WorkersCachePurgeOptions | string {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return "Invalid JSON body"
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return "Body must be a JSON object"
  }
  const { tags, pathPrefixes, purgeEverything } = parsed as {
    tags?: unknown
    pathPrefixes?: unknown
    purgeEverything?: unknown
  }
  if (purgeEverything === true) {
    if (tags !== undefined || pathPrefixes !== undefined) {
      return "purgeEverything cannot be combined with tags or pathPrefixes"
    }
    return { purgeEverything: true }
  }

  const cleanTags: string[] = []
  if (tags !== undefined) {
    if (!Array.isArray(tags)) return "tags must be an array"
    for (const tag of tags) {
      if (typeof tag !== "string" || !VALID_TAG.test(tag)) {
        return "Each tag must be printable ASCII without spaces or commas"
      }
      cleanTags.push(tag)
    }
  }

  const cleanPrefixes: string[] = []
  if (pathPrefixes !== undefined) {
    if (!Array.isArray(pathPrefixes)) return "pathPrefixes must be an array"
    for (const prefix of pathPrefixes) {
      if (typeof prefix !== "string" || !VALID_PREFIX.test(prefix)) {
        return "Each pathPrefix must start with / and omit whitespace, ? and #"
      }
      cleanPrefixes.push(prefix)
    }
  }

  const totalOps = cleanTags.length + cleanPrefixes.length
  if (totalOps === 0 || totalOps > MAX_OPS_PER_REQUEST) {
    return `Provide between 1 and ${MAX_OPS_PER_REQUEST} combined tags and pathPrefixes`
  }

  const options: WorkersCachePurgeOptions = {}
  if (cleanTags.length > 0) options.tags = cleanTags
  if (cleanPrefixes.length > 0) options.pathPrefixes = cleanPrefixes
  return options
}

/**
 * Purges Workers Cache entries owned by the default entrypoint using
 * `ctx.cache.purge()`. Authenticated by `CACHE_PURGE_TOKEN` (set as both a
 * Worker secret and a Workers Builds deploy variable).
 */
export async function handleCachePurge(
  request: Request,
  cacheApi?: WorkersCache
): Promise<Response> {
  const token = env.CACHE_PURGE_TOKEN
  if (!token || (!import.meta.env.DEV && token.length < MIN_TOKEN_LENGTH)) {
    return jsonError("Not found", 404, NO_STORE_HEADERS)
  }
  if (!(await bearerMatches(request, token))) {
    return jsonError("Unauthorised", 401, NO_STORE_HEADERS)
  }
  if (!isJsonContentType(request)) {
    return jsonError("Send application/json.", 415, NO_STORE_HEADERS)
  }
  if (bodyTooLarge(request, MAX_BODY_BYTES)) {
    return jsonError("Request too large", 413, NO_STORE_HEADERS)
  }
  const raw = await readTextLimited(request, MAX_BODY_BYTES)
  if (raw === null) {
    return jsonError("Request too large", 413, NO_STORE_HEADERS)
  }
  const payload = parsePurgePayload(raw)
  if (typeof payload === "string") {
    return jsonError(payload, 400, NO_STORE_HEADERS)
  }

  const target = cacheApi ?? workersCache
  if (!target?.purge) {
    return jsonError("Workers Cache purge unavailable", 503, NO_STORE_HEADERS)
  }
  try {
    const result = await target.purge(payload)
    if (!result.success) {
      return json(
        { ok: false, errors: result.errors ?? [] },
        502,
        NO_STORE_HEADERS
      )
    }
    return json(
      {
        ok: true,
        purgeEverything: Boolean(payload.purgeEverything),
        tags: payload.tags?.length ?? 0,
        pathPrefixes: payload.pathPrefixes?.length ?? 0
      },
      200,
      NO_STORE_HEADERS
    )
  } catch (error) {
    console.error("[api/cache-purge] purge failed", error)
    return jsonError("Purge failed", 502, NO_STORE_HEADERS)
  }
}

export const POST: APIRoute = ({ request }) => handleCachePurge(request)
