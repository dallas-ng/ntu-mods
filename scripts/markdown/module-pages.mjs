// Markdown for /mods/CODE module pages (~4,420 pages). Offering pages
// (/mods/CODE/YEAR/SEMESTER) are written directly by scripts/offering-worker.mjs.
//
// Everything comes from the module data and the same helpers the Astro pages
// use: the body from renderModuleMarkdown, and the frontmatter's title,
// description, canonical URL and JSON-LD from module-meta/json-ld. No HTML is
// read and no DOM is parsed. Runs in worker threads; see build-markdown.mjs.

import { readFileSync, writeFileSync } from "node:fs"

import { latestOffering } from "../../src/lib/course-file.ts"
import { breadcrumbListJsonLd, courseJsonLd } from "../../src/lib/json-ld.ts"
import { renderModuleMarkdown } from "../../src/lib/markdown/module.ts"
import { buildModuleMeta } from "../../src/lib/module-meta.ts"
import { getModuleUrl, MODULE_PAGE_PATH } from "../../src/lib/module-url.ts"
import { isCurrentSemester } from "../../src/lib/semester-terms.ts"

import { normaliseMarkdown } from "./normalise.mjs"
import { markdownDocument, markdownFile } from "./output.mjs"

export function renderModulePage(page, { site, lastUpdated }) {
  const url = new URL(page, site)
  const [, code] = MODULE_PAGE_PATH.exec(page)
  const offering = latestOffering(
    JSON.parse(
      readFileSync(`dist/client/data/api/courses/${code}.json`, "utf8")
    )
  )
  const { moduleData, year, semester } = offering

  const canonicalPath = getModuleUrl(code)

  const structuredData = [
    isCurrentSemester(year, semester) && moduleData.description?.trim()
      ? courseJsonLd({
          code,
          title: moduleData.title,
          description: moduleData.description,
          credits: moduleData.au
        })
      : null,
    breadcrumbListJsonLd([
      { name: "Mods", href: "/mods" },
      { name: `${code} ${moduleData.title}`, href: canonicalPath }
    ])
  ].filter(Boolean)

  const body = renderModuleMarkdown({ ...offering, origin: url.origin })
  const markdown = markdownDocument({
    frontmatter: {
      title: `${code} ${moduleData.title}`,
      description:
        moduleData.description ?? buildModuleMeta(code, moduleData).description,
      url: new URL(canonicalPath, site).href,
      lastUpdated
    },
    body: normaliseMarkdown(body),
    structuredData
  })
  writeFileSync(markdownFile(page), markdown, { flag: "wx" })
}
