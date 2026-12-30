import { initWasm, Resvg } from "@resvg/resvg-wasm"
import wasm from "@resvg/resvg-wasm/index_bg.wasm"

import regular from "@/assets/share-image/inter-400.ttf?inline"
import bold from "@/assets/share-image/inter-700.ttf?inline"
import logo from "@/assets/share-image/logo.png?inline"
import type { SharedSwap } from "@/lib/swap/share"

/** The preview picture of a shared swap, in the style of public/og/*.png. */

const WIDTH = 1200
const HEIGHT = 630

// The dark theme's colours in globals.css.
const PAGE = "#020817"
const CARD = "#0b1220"
const LINE = "#263245"
const TEXT = "#f8fafc"
const MUTED = "#94a3b8"
const BLUE = "#3b82f6"

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

const text = (
  x: number,
  y: number,
  size: number,
  value: string,
  { fill = TEXT, weight = 400 } = {}
) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}">${escape(value)}</text>`

/** An index in a box, as on the marketplace. */
const CHIP = { width: 184, height: 76, gap: 16 }
const chip = (x: number, y: number, index: string, fill: string) =>
  `<rect x="${x}" y="${y}" width="${CHIP.width}" height="${CHIP.height}" rx="14" fill="${fill}"/>
   <text x="${x + CHIP.width / 2}" y="${y + 52}" font-size="${index.length > 7 ? 28 : 40}" font-weight="700" fill="${TEXT}" text-anchor="middle">${escape(index)}</text>`

const WANTS_PER_ROW = 3

export const shareSvg = ({
  have,
  wants,
  title
}: SharedSwap & { title: string }) => {
  const left = 112
  const right = 448
  const rows = Math.ceil(wants.length / WANTS_PER_ROW)
  // One row of indexes sits in the middle of the card, two fill it.
  const top = rows > 1 ? 372 : 398
  const chips = wants.map((want, i) =>
    chip(
      right + (i % WANTS_PER_ROW) * (CHIP.width + CHIP.gap),
      top + Math.floor(i / WANTS_PER_ROW) * (CHIP.height + CHIP.gap),
      want,
      "#1e293b"
    )
  )
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" font-family="Inter">
  <rect width="${WIDTH}" height="${HEIGHT}" fill="${PAGE}"/>
  <image href="${logo}" x="64" y="48" width="56" height="56"/>
  ${text(132, 87, 32, "NTUMods", { weight: 700 })}
  <text x="1136" y="87" font-size="28" fill="${MUTED}" text-anchor="end">Index Marketplace</text>
  ${text(64, 200, 76, have.code, { weight: 700, fill: BLUE })}
  ${text(64, 254, 34, clip(title, 58), { fill: MUTED })}
  <rect x="64" y="296" width="1072" height="270" rx="24" fill="${CARD}" stroke="${LINE}" stroke-width="2"/>
  ${text(left, 350, 28, "I have", { fill: MUTED })}
  ${text(right, 350, 28, wants.length > 1 ? "I want one of" : "I want", { fill: MUTED })}
  ${chip(left, top, have.index, "#1d4ed8")}
  <path d="M340 ${top + 38}h60m-20-20 20 20-20 20" fill="none" stroke="${MUTED}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  ${chips.join("\n  ")}
  ${text(64, 608, 22, "ntumods.com/index-swap", { fill: MUTED })}
</svg>`
}

const bytes = (dataUri: string) =>
  Uint8Array.from(atob(dataUri.slice(dataUri.indexOf(",") + 1)), (c) =>
    c.charCodeAt(0)
  )

let ready: Promise<void> | undefined

export async function sharePng(shared: SharedSwap & { title: string }) {
  await (ready ??= initWasm(wasm))
  const image = new Resvg(shareSvg(shared), {
    font: {
      fontBuffers: [bytes(regular), bytes(bold)],
      defaultFontFamily: "Inter"
    }
  })
  try {
    return image.render().asPng()
  } finally {
    image.free()
  }
}
