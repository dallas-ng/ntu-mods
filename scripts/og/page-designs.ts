import { TIMETABLE_STYLE_PRESETS } from "@/config/appearance-settings"
import { getIndexColorKey } from "@/lib/get-index-type"
import {
  BLUE,
  el,
  hsl,
  INK,
  LINE,
  MUTED,
  PANEL,
  PAPER,
  type CardNode
} from "@/lib/og/cards"

import {
  at,
  bold,
  card,
  claudeMark,
  codeLines,
  column,
  glyph,
  GAP,
  HEIGHT,
  openaiMark,
  panel,
  WIDTH,
  type Header
} from "./docs-designs"
import type { TimetableBlock } from "./sample-timetable"
import { SHORT_DAYS } from "@/lib/format"

/** A planned week, unnamed: five days as lanes, over the hours it uses. */
const lanes = (blocks: TimetableBlock[], width: number, height: number) => {
  const gap = 8
  const lane = (width - gap * 4) / 5
  const head = 34
  const from = Math.min(...blocks.map((b) => b.start))
  const to = Math.max(...blocks.map((b) => b.end))
  const y = (minute: number) =>
    head + ((minute - from) / (to - from)) * (height - head - 8)
  return el({ position: "relative", width, height }, [
    ...SHORT_DAYS.slice(1, 6).map((day, i) =>
      at(
        i * (lane + gap),
        0,
        {
          width: lane,
          height,
          justifyContent: "center",
          paddingTop: 6,
          backgroundColor: PANEL,
          borderRadius: 18,
          fontSize: 17,
          color: MUTED
        },
        [day]
      )
    ),
    ...blocks.map((b) =>
      at((b.day - 1) * (lane + gap) + 6, Math.round(y(b.start)), {
        width: lane - 12,
        height: Math.round(y(b.end) - y(b.start)) - 5,
        backgroundColor: hsl(
          TIMETABLE_STYLE_PRESETS.classic.colors[getIndexColorKey(b.type)]
            .border
        ),
        borderRadius: 12
      })
    )
  ])
}

/** Two outlined halves, yours in blue, and an icon between. */
const pair = (
  sides: { title: string; mine: boolean; body: CardNode[] }[],
  paths: string[]
) => {
  const [left, right] = sides.map(({ title, mine, body }) =>
    column(
      {
        width: 480,
        height: HEIGHT,
        padding: 20,
        border: `3px solid ${mine ? BLUE : LINE}`,
        borderRadius: 28
      },
      [bold(title, { marginBottom: 14, marginLeft: 4, fontSize: 28 }), ...body]
    )
  )
  return el({ alignItems: "center", justifyContent: "space-between" }, [
    left,
    el(
      {
        width: 72,
        height: 72,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: BLUE,
        borderRadius: 36
      },
      [glyph(paths, 40, PAPER, 2.5)]
    ),
    right
  ])
}

/**
 * A shared link. Every link has this card, so its classes are left unnamed: a
 * friend must not take an example for the sender's own week.
 */
export const shareCard = (input: Header & { blocks: TimetableBlock[] }) => {
  const body = [lanes(input.blocks, 434, 306)]
  return card(input, [
    pair(
      [
        { title: "Their plan", mine: false, body },
        { title: "Your copy", mine: true, body }
      ],
      ["M5 12h14", "m12 5 7 7-7 7"]
    )
  ])
}

/** The Index Marketplace: two students who each hold what the other wants. */
export const swapPageCard = (
  input: Header & { code: string; indexes: [string, string] }
) => {
  const [mine, theirs] = input.indexes
  const row = (label: string, index: string) =>
    panel(
      {
        height: 146,
        padding: "0 28px",
        justifyContent: "center",
        borderRadius: 20
      },
      [
        el({ fontSize: 24, color: MUTED }, label),
        el({ alignItems: "baseline", marginTop: 4 }, [
          bold(index, { fontSize: 56 }),
          el({ marginLeft: 18, fontSize: 28, color: MUTED }, input.code)
        ])
      ]
    )
  const body = (labels: [string, string], have: string, want: string) => [
    column({ height: 306, justifyContent: "space-between" }, [
      row(labels[0], have),
      row(labels[1], want)
    ])
  ]
  return card(input, [
    pair(
      [
        {
          title: "You",
          mine: true,
          body: body(["Have", "Want"], mine, theirs)
        },
        {
          title: "Another student",
          mine: false,
          body: body(["Has", "Wants"], theirs, mine)
        }
      ],
      ["M8 3 4 7l4 4", "M4 7h16", "m16 21 4-4-4-4", "M20 17H4"]
    )
  ])
}

/** The questions on the /faq card, by id. The first is open. */
export const FAQ_CARD_IDS = [
  "live-vacancies",
  "walking-between-classes",
  "export-timetable",
  "data-tracking"
]

/** The FAQ page, with its first question open. */
export const faqCard = (
  input: Header & { open: [string, string]; closed: string[] }
) => {
  const question = (text: string, open: boolean) =>
    el({ alignItems: "center", justifyContent: "space-between" }, [
      bold(text, { fontSize: 29 }),
      glyph([open ? "m18 15-6-6-6 6" : "m6 9 6 6 6-6"], 32, MUTED, 2.5)
    ])
  return card(input, [
    column({ height: HEIGHT, justifyContent: "space-between" }, [
      panel(
        {
          height: 158,
          padding: "0 27px",
          justifyContent: "center",
          border: `3px solid ${BLUE}`
        },
        [
          question(input.open[0], true),
          el(
            {
              display: "block",
              lineClamp: 2,
              width: 1010,
              marginTop: 8,
              fontSize: 24,
              lineHeight: 1.35,
              color: MUTED
            },
            input.open[1]
          )
        ]
      ),
      ...input.closed.map((text) =>
        panel(
          {
            height: 70,
            padding: "0 30px",
            justifyContent: "center",
            borderRadius: 20
          },
          [question(text, false)]
        )
      )
    ])
  ])
}

/** A text file, and the assistants that read it. */
export const readersCard = (input: Header & { file: string; text: string }) => {
  const FILE = 776
  const TILE = (HEIGHT - GAP) / 2
  const left = WIDTH - TILE
  const wire = (y: number) =>
    el({}, undefined, "path", {
      d: `M${FILE} ${HEIGHT / 2}C${FILE + 60} ${HEIGHT / 2} ${left - 60} ${y} ${left} ${y}`,
      stroke: BLUE,
      strokeWidth: 4,
      fill: "none"
    })
  const tile = (logo: CardNode, name: string, top: number) =>
    at(left, top, {}, [
      panel(
        {
          width: TILE,
          height: TILE,
          padding: 0,
          alignItems: "center",
          justifyContent: "center"
        },
        [logo, el({ marginTop: 18, fontSize: 26 }, name)]
      )
    ])
  return card(input, [
    el({ position: "relative", width: WIDTH, height: HEIGHT }, [
      el(
        { position: "absolute", left: 0, top: 0 },
        [wire(TILE / 2), wire(HEIGHT - TILE / 2)],
        "svg",
        { width: WIDTH, height: HEIGHT, viewBox: `0 0 ${WIDTH} ${HEIGHT}` }
      ),
      at(0, 0, {}, [
        column(
          {
            width: FILE,
            height: HEIGHT,
            backgroundColor: PANEL,
            borderRadius: 24,
            overflow: "hidden"
          },
          [
            el(
              {
                height: 60,
                alignItems: "center",
                padding: "0 30px",
                borderBottom: `2px solid ${LINE}`,
                fontSize: 24,
                color: MUTED
              },
              input.file
            ),
            column({ padding: "20px 30px" }, codeLines(input.text, 23, INK))
          ]
        )
      ]),
      tile(claudeMark(76), "Claude", 0),
      tile(openaiMark(76), "ChatGPT", TILE + GAP)
    ])
  ])
}
