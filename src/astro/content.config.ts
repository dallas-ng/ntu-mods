import { fileURLToPath } from "node:url"
import { defineCollection } from "astro:content"
import { z } from "astro/zod"
import { glob, type Loader } from "astro/loaders"

import { fillArticle } from "../lib/server/article-data"

/**
 * `glob` with the course data filled into each file as it is read. Astro keeps
 * an entry while its digest is the same, so the digest is of the filled text: a
 * data update then renders the article again.
 */
function filledGlob(options: Parameters<typeof glob>[0]): Loader {
  const loader = glob(options)
  return {
    ...loader,
    load: (context) => {
      // Astro passes this to `glob` but leaves it out of the public type.
      const { entryTypes: types } = context as typeof context & {
        entryTypes: Map<string, EntryType>
      }
      return loader.load({
        ...context,
        generateDigest: (data) =>
          context.generateDigest(
            typeof data === "string" ? fillArticle(data) : data
          ),
        entryTypes: new Map(
          [...types].map(([extension, type]) => [
            extension,
            {
              ...type,
              getEntryInfo: (file: EntryFile) =>
                type.getEntryInfo({
                  ...file,
                  contents: fillArticle(file.contents, file.fileUrl.pathname)
                })
            }
          ])
        )
      } as typeof context)
    }
  }
}

interface EntryFile {
  contents: string
  fileUrl: URL
}

interface EntryType {
  getEntryInfo: (file: EntryFile) => unknown
}

const articles = defineCollection({
  loader: filledGlob({
    pattern: ["*.md", "!_*.md"],
    base: fileURLToPath(new URL("../../content/articles", import.meta.url))
  }),
  // Strict, so a misspelt field fails instead of being ignored.
  schema: z.strictObject({
    title: z.string().min(1),
    /** The share image's title, when the one before the colon is too long. */
    shortTitle: z.string().max(26).optional(),
    description: z.string().min(1),
    /** The line on article cards. `description` is for search results. */
    summary: z.string().min(1).max(90),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    updated: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    /**
     * The semester whose data fills the article: "current", or one such as
     * "2026_2" that never moves on. See lib/server/article-data.ts.
     */
    semester: z.string().optional(),
    author: z.string().default("NTUMods"),
    category: z.string().default("General"),
    tags: z
      .union([z.array(z.string()), z.string()])
      .optional()
      .transform((value) => {
        if (!value) return []
        if (Array.isArray(value)) return value
        return value
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean)
      }),
    /**
     * Slugs of hand-picked related articles for "More articles", most relevant
     * first. Tag and category matches fill any remaining places.
     */
    related: z.array(z.string()).optional().default([]),
    thumbnail: z.string().optional().default(""),
    thumbnailAlt: z.string().optional()
  })
})

export const collections = { articles }
