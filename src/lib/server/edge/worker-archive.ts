import { ARCHIVE_CACHE_HEADERS } from "@/lib/edge-cache"
import { TERM_PATTERN } from "@/lib/semester-terms"
import {
  ASSET_NOT_FOUND_HEADERS,
  notFoundResponse
} from "@/lib/server/edge/worker-not-found"

export const ARCHIVE_OFFERING_PATH = new RegExp(
  `^/mods/[A-Z0-9]+/\\d{4}/(?:${TERM_PATTERN})(?:\\.md)?$`
)
export const ARCHIVE_ASSET_PATH = /^\/_astro\//

export function shouldProxyToArchive(
  method: string,
  pathname: string
): boolean {
  if (method !== "GET" && method !== "HEAD") return false
  return (
    ARCHIVE_OFFERING_PATH.test(pathname) || ARCHIVE_ASSET_PATH.test(pathname)
  )
}

export async function proxyArchiveRequest(
  request: Request,
  pathname: string,
  archive: NonNullable<WorkerEnv["ARCHIVE"]>
): Promise<{ response?: Response; fallback: boolean }> {
  const isOfferingPath = ARCHIVE_OFFERING_PATH.test(pathname)
  let res: Response | undefined
  let err: unknown
  try {
    res = await archive.fetch(request, {
      signal: AbortSignal.timeout(10_000)
    })
    if (res.ok || res.status === 304) {
      const headers = new Headers(res.headers)
      headers.set("X-Archive-Hit", "1")
      if (res.ok && isOfferingPath) {
        for (const [name, value] of Object.entries(ARCHIVE_CACHE_HEADERS)) {
          headers.set(name, value)
        }
      }
      return {
        response: new Response(res.status === 304 ? null : res.body, {
          status: res.status,
          statusText: res.statusText,
          headers
        }),
        fallback: false
      }
    }
  } catch (error) {
    err = error
  }
  void res?.body?.cancel?.()
  // Static assets are served before the Worker, so a missing /_astro/* file is
  // final; do not repeat the lookup inside Astro.
  if (res?.status === 404 && ARCHIVE_ASSET_PATH.test(pathname)) {
    return {
      response: notFoundResponse(request.method, ASSET_NOT_FOUND_HEADERS),
      fallback: false
    }
  }
  if (isOfferingPath) {
    const log = err || (res && res.status >= 500) ? console.error : console.warn
    log(
      JSON.stringify({
        archiveFallback: true,
        pathname,
        status: res?.status ?? "error",
        error: err ? String(err) : undefined
      })
    )
  }
  return { fallback: true }
}
