import type { APIRoute } from "astro"

import { latestOffering, moduleOffering } from "@/lib/course-file"
import {
  CACHE_TAGS,
  MISS_CACHE_HEADERS,
  moduleCacheTag,
  ON_DEMAND_CACHE_HEADERS,
  withCacheTags
} from "@/lib/edge-cache"
import { MARKDOWN_FOOTER } from "@/lib/markdown-footer"
import {
  markdownFrontmatter,
  type MarkdownMetadata
} from "@/lib/markdown/metadata"
import { renderModuleMarkdown } from "@/lib/markdown/module"
import { MODULE_CODE_INPUT } from "@/lib/module-code"
import { getModuleUrl, getModuleVersionUrl } from "@/lib/module-url"
import { readCourse } from "@/lib/server/edge/built-file"

function markdownResponse(
  metadata: MarkdownMetadata,
  markdown: string,
  status = 200,
  code?: string
) {
  const baseCache =
    status === 200 ? ON_DEMAND_CACHE_HEADERS : MISS_CACHE_HEADERS
  const cacheHeaders =
    code && MODULE_CODE_INPUT.test(code)
      ? withCacheTags(
          baseCache,
          CACHE_TAGS.courseData,
          moduleCacheTag(code),
          CACHE_TAGS.routeModuleMd
        )
      : withCacheTags(baseCache, CACHE_TAGS.routeModuleMd)
  return new Response(
    `${markdownFrontmatter(metadata)}\n\n${markdown.trimEnd()}\n\n---\n\n${MARKDOWN_FOOTER}\n`,
    {
      status,
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        ...cacheHeaders,
        "X-Content-Type-Options": "nosniff",
        "Content-Signal": "search=yes, ai-input=yes, ai-train=no",
        "X-Robots-Tag": "noindex"
      }
    }
  )
}

export const getModuleMarkdown: APIRoute = async ({ params, url, site }) => {
  const raw = params.module ?? ""
  const code = raw.toUpperCase()
  const { year, semester } = params
  if (MODULE_CODE_INPUT.test(code) && (url.search || raw !== code)) {
    const location =
      year && semester
        ? `/mods/${code}/${year}/${semester}.md`
        : `/mods/${code}.md`
    return new Response(null, {
      status: 308,
      headers: {
        Location: location,
        "Cache-Control": "public, max-age=86400",
        "Cache-Tag": CACHE_TAGS.routeModuleMd,
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex"
      }
    })
  }
  const origin = site ?? url.origin
  const course = await readCourse(code)
  const offering =
    course &&
    (year && semester
      ? moduleOffering(course, year, semester)
      : latestOffering(course))
  if (!offering)
    return markdownResponse(
      {
        title: "Module not found",
        description: "The requested NTU module offering could not be found.",
        url: new URL(url.pathname.slice(0, -3), origin).href
      },
      "# Module not found",
      404,
      code
    )

  const { moduleData } = offering
  const canonicalPath =
    year && !offering.canonicalToLatest
      ? getModuleVersionUrl(code, offering.year, offering.semester)
      : getModuleUrl(code)

  return markdownResponse(
    {
      title: `${code} ${moduleData.title}`,
      description:
        moduleData.description ??
        `Module details and class indexes for ${code}.`,
      url: new URL(canonicalPath, origin).href
    },
    renderModuleMarkdown({ ...offering, origin }),
    200,
    code
  )
}
