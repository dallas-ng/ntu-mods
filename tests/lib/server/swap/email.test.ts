import { describe, expect, it } from "vitest"

import { renderDigest, type DigestItem } from "@/lib/server/swap/email"

const give = { code: "SC2001", index: "10243" }
const get = { code: "SC2001", index: "10244" }
const URL = "https://ntumods.com/index-swap"

const contact = { email: "a@e.ntu.edu.sg", name: "Sam" }

describe("swap emails", () => {
  it("says what accepting, declining and doing nothing lead to", () => {
    const { subject, text, html } = renderDigest([
      {
        kind: "match_proposed",
        give,
        get,
        theyAccepted: true,
        answerBy: Date.UTC(2027, 0, 12, 7)
      }
    ])
    expect(subject).toBe("A swap match is waiting for your answer")
    expect(text).toContain("answer by 12 Jan, 3:00 pm")
    expect(text).toContain("already accepted")
    for (const choice of [
      "If you accept",
      "If you decline",
      "If you do nothing"
    ])
      expect(html).toContain(`<strong>${choice}</strong>: `)
    expect(text).toContain("it counts as not accepted")
    expect(text).toContain("your request is paused")
    expect(html).toContain(`<a href="${URL}?tab=mine">`)
  })

  it("gives the contact with a link and a result for every outcome", () => {
    const item: DigestItem = {
      kind: "match_accepted",
      give,
      get,
      contact,
      token: "m.a.sig"
    }
    const { text, html } = renderDigest([item])
    for (const [answer, label] of [
      ["yes", "We swapped"],
      ["waiting", "Still arranging"],
      ["no", "It fell through"],
      ["noreply", "They never replied"]
    ])
      expect(html).toContain(
        `<a href="${URL}/answer#${answer}.m.a.sig">${label}</a>: `
      )
    expect(text).toContain("Sam, a@e.ntu.edu.sg")
    expect(text).toContain("after 48 hours we take it that you swapped")
    expect(renderDigest([{ ...item, token: null }]).html).not.toContain(
      "/answer"
    )
  })

  it("says a vacancy needs no swap and what to do next", () => {
    const { text } = renderDigest([
      { kind: "vacancy_open", ...get, vacancies: 1 }
    ])
    expect(text).toContain("has 1 vacancy. You can change to it in STARS now")
    expect(text).toContain("cancel your swap request")
    expect(text).toContain("at most once a day")
  })

  it("escapes what goes into the html", () => {
    const { html } = renderDigest([
      {
        kind: "match_accepted",
        give,
        get,
        contact: { ...contact, name: "<b>x</b>" },
        token: `"><script>`
      }
    ])
    expect(html).not.toMatch(/<script|<b>/)
    expect(html).toContain("#yes.&quot;")
  })
})
