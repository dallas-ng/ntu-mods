import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { parentPort, workerData } from "node:worker_threads"

import { moduleOffering } from "../src/lib/course-file.ts"
import {
  breadcrumbListJsonLd,
  courseInstanceJsonLd
} from "../src/lib/json-ld.ts"
import { renderModuleMarkdown } from "../src/lib/markdown/module.ts"
import { getModuleUrl, getModuleVersionUrl } from "../src/lib/module-url.ts"
import {
  escapeAttr,
  escapeHtml,
  getOfferingHeadMeta,
  renderOfferingBodyHtml
} from "../src/lib/render-offering-html.ts"
import { termNameLong } from "../src/lib/semester-terms.ts"
import { formatAcademicYear } from "../src/lib/semesters.ts"

import { normaliseMarkdown } from "./markdown/normalise.mjs"
import { markdownDocument } from "./markdown/output.mjs"

// One of build-offering-pages.mjs's workers. Each course's file holds all of its
// semesters, so it is read once and stamped into HTML and Markdown for each of
// the offerings wanted.
const {
  courses,
  coursesDir,
  outDir,
  site,
  htmlOrigin,
  lastUpdated,
  literals,
  slots
} = workerData

const createdDirs = new Set()
let written = 0

for (const [code, offerings] of courses) {
  const course = JSON.parse(readFileSync(join(coursesDir, `${code}.json`)))

  for (const { year, semester } of offerings) {
    const page = `/mods/${code}/${year}/${semester}`
    const offering = moduleOffering(course, year, semester)
    if (!offering) throw new Error(`Missing module data for ${page}`)
    const { moduleData, canonicalToLatest } = offering
    const meta = getOfferingHeadMeta(offering)
    const bodyHtml = renderOfferingBodyHtml(offering)
    const values = [
      escapeHtml(meta.title),
      escapeAttr(meta.title),
      escapeAttr(meta.description),
      escapeAttr(new URL(meta.canonical, htmlOrigin).toString()),
      escapeAttr(`${meta.markdownFor}.md`),
      bodyHtml,
      escapeAttr(meta.ogImage),
      escapeAttr(meta.ogImageAlt)
    ]
    let html = literals[0]
    for (let i = 0; i < slots.length; i++) {
      html += values[slots[i]] + literals[i + 1]
    }

    const htmlPath = join(outDir, "mods", code, year, `${semester}.html`)
    const htmlDir = dirname(htmlPath)
    if (!createdDirs.has(htmlDir)) {
      mkdirSync(htmlDir, { recursive: true })
      createdDirs.add(htmlDir)
    }
    writeFileSync(htmlPath, html)

    // Markdown matches scripts/markdown/module-pages.mjs byte for byte.
    const url = new URL(page, site)
    const semLabel = `${formatAcademicYear(year, "full")} ${termNameLong(semester)}`
    const canonicalPath = canonicalToLatest
      ? getModuleUrl(code)
      : getModuleVersionUrl(code, year, semester)
    const structuredData = [
      breadcrumbListJsonLd([
        { name: "Mods", href: "/mods" },
        { name: code, href: getModuleUrl(code) },
        { name: semLabel, href: getModuleVersionUrl(code, year, semester) }
      ]),
      canonicalToLatest
        ? null
        : courseInstanceJsonLd({
            code,
            year,
            semester,
            name: `${moduleData.title} (${semLabel})`
          })
    ].filter(Boolean)
    const markdownBody = renderModuleMarkdown({
      ...offering,
      origin: url.origin
    })
    const markdown = markdownDocument({
      frontmatter: {
        title: `${code} ${moduleData.title}`,
        description:
          moduleData.description ??
          `Module details and class indexes for ${code}.`,
        url: new URL(canonicalPath, site).href,
        lastUpdated: lastUpdated.get(page)
      },
      body: normaliseMarkdown(markdownBody),
      structuredData
    })
    writeFileSync(
      join(outDir, "mods", code, year, `${semester}.md`),
      markdown,
      { flag: "wx" }
    )

    written += 1
  }
}

parentPort.postMessage(written)
