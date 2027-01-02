import { readFile, writeFile } from "node:fs/promises"
import { parentPort, workerData } from "node:worker_threads"
import { createDocument } from "@mixmark-io/domino"

import { prepareDocument, renderDocument } from "./document.mjs"
import { normaliseMarkdown } from "./normalise.mjs"
import { markdownDocument, markdownFile, readHead } from "./output.mjs"
import { renderPage } from "./pages.mjs"

// One of build-markdown.mjs's workers: writes the Markdown for its share of
// the non-module pages and reports how many it wrote and which to index.
const { pages, site, navigation, pageSources } = workerData
const navigationSet = new Set(navigation)
const pageSourcesMap = new Map(pageSources)
const written = []
const indexed = []

for (const [page, source, lastUpdatedDate] of pages) {
  // Internal 404 shell served by src/worker.ts with status 404; no Markdown.
  if (page === "/not-found") continue
  const url = new URL(page, site)
  const document = createDocument(await readFile(source, "utf8"))
  // Astro emits HTML stubs for redirects. Preserve the ordinary redirect path.
  if (document.querySelector('meta[http-equiv="refresh"]')) continue

  const content = document.querySelector("main") ?? document.body
  const head = readHead(document, page, url)
  const title =
    content.querySelector("h1")?.textContent.trim() || document.title.trim()
  const structuredData = Array.from(
    document.querySelectorAll('script[type="application/ld+json"]'),
    (script) => JSON.parse(script.textContent)
  )
  prepareDocument(content)
  if (
    new URL(head.canonical, site).href === url.href &&
    !document.querySelector('head meta[name="robots"][content*="noindex"]')
  ) {
    indexed.push({
      page,
      url: head.canonical,
      title,
      description: head.description,
      text: content.textContent.replace(/\s+/g, " ").trim()
    })
  }
  const append = []
  const rendered = await renderPage({ page, document, content, url, append })
  const sections =
    rendered === undefined
      ? renderDocument({
          document,
          content,
          url,
          navigation: navigationSet,
          pageSources: pageSourcesMap
        })
      : [rendered]
  const body = normaliseMarkdown(
    [...sections, ...append].filter(Boolean).join("\n\n")
  )
  const markdown = markdownDocument({
    frontmatter: {
      title,
      description: head.description,
      url: head.canonical,
      lastUpdated: head.modifiedTime ?? lastUpdatedDate
    },
    body,
    structuredData
  })
  await writeFile(markdownFile(page), markdown, { flag: "wx" })
  written.push(page)
}

parentPort.postMessage({ written: written.length, indexed })
