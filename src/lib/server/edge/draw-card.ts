import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm"
import { env } from "cloudflare:workers"
import layoutWasm from "satori/layout.wasm"

import type { CardNode } from "@/lib/og/cards"
import { cardFonts, initRenderer, renderCard } from "@/lib/og/render"

async function asset(origin: string, path: string) {
  const res = await env.ASSETS.fetch(`${origin}${path}`)
  if (!res.ok) {
    void res.body?.cancel()
    throw new Error(`${path} HTTP ${res.status}`)
  }
  return res.arrayBuffer()
}

async function loadAssets(origin: string) {
  const [medium, bold, logo] = await Promise.all([
    asset(origin, "/og/fonts/inter-500.ttf"),
    asset(origin, "/og/fonts/inter-700.ttf"),
    asset(origin, "/logo.png"),
    initRenderer(layoutWasm, resvgWasm)
  ])
  return {
    fonts: cardFonts(medium, bold),
    logo: `data:image/png;base64,${Buffer.from(logo).toString("base64")}`
  }
}

let assets: ReturnType<typeof loadAssets> | undefined

/** Draws a social card in the Worker, as a PNG response. */
export async function drawCard(
  origin: string,
  cacheHeaders: Record<string, string>,
  card: (logo: string) => CardNode
) {
  try {
    assets ??= loadAssets(origin)
    const { fonts, logo } = await assets
    const png = await renderCard(card(logo), fonts)
    return new Response(png as BodyInit, {
      headers: { "Content-Type": "image/png", ...cacheHeaders }
    })
  } catch (error) {
    assets = undefined // try the files again on the next request
    throw error
  }
}
