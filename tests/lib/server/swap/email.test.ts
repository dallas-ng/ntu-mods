import { describe, expect, it } from "vitest"

import { renderDigest, type DigestItem } from "@/lib/server/swap/email"

const give = { code: "SC2001", index: "10243" }
const get = { code: "SC2001", index: "10244" }
const URL = "https://ntumods.com/index-swap"

describe("outcome emails", () => {
  it("asks with three readable links, above an expired match", () => {
    const { subject, text, html } = renderDigest([
      { kind: "match_expired", give, get },
      { kind: "swap_check", give, get, token: "m.a.sig" }
    ])
    expect(subject).toBe("Did you swap your index?")
    expect(text).toContain(`Yes, we swapped: ${URL}/answer#yes.m.a.sig`)
    expect(text).toContain(`Still arranging: ${URL}/answer#waiting.m.a.sig`)
    expect(text).toContain("we will take it that you swapped.")
    expect(html).toContain(
      `<a href="${URL}/answer#no.m.a.sig">It fell through</a>`
    )
    expect(html).toContain(`<a href="${URL}">${URL}</a>`)
  })

  it("offers an undo, falling back to the page without a token", () => {
    const item: DigestItem = { kind: "match_done", give, get, token: "m.b.sig" }
    expect(renderDigest([item]).html).toContain(
      `<a href="${URL}/answer#undo.m.b.sig">No, it did not happen</a>`
    )
    expect(renderDigest([{ ...item, token: null }]).text).toContain(
      `No, it did not happen: ${URL}\n`
    )
  })

  it("escapes what goes into the html", () => {
    const { html } = renderDigest([
      { kind: "match_done", give, get, token: `"><script>` },
      {
        kind: "match_accepted",
        give,
        get,
        contact: { email: "a@e.ntu.edu.sg", name: "<b>x</b>" }
      }
    ])
    expect(html).not.toMatch(/<script|<b>/)
    expect(html).toContain("#undo.&quot;&gt;&lt;script&gt;")
  })
})
