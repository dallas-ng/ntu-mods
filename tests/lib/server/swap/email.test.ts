import { describe, expect, it } from "vitest"

import { renderDigest, type DigestItem } from "@/lib/server/swap/email"

const give = { code: "SC2001", index: "10243" }
const get = { code: "SC2001", index: "10244" }
const URL = "https://ntumods.com/index-marketplace"

const contact = { email: "a@e.ntu.edu.sg", telegram: null, name: "Sam" }

const times = {
  askAt: Date.UTC(2027, 0, 12, 7),
  answerBy: Date.UTC(2027, 0, 13, 7)
}

describe("swap emails", () => {
  it("says what accepting, declining and doing nothing lead to", () => {
    const { subject, text, html } = renderDigest(
      [
        {
          kind: "match_proposed",
          give,
          get,
          theyAccepted: true,
          answerBy: Date.UTC(2027, 0, 12, 7)
        }
      ],
      null
    )
    expect(subject).toBe("Accept or decline your match: SC2001 10243 for 10244")
    expect(text).toContain("answer by 12 Jan, 3:00 pm")
    expect(text).toContain("already accepted")
    for (const choice of [
      "If you accept",
      "If you decline",
      "If you do not answer in time"
    ])
      expect(html).toContain(`<strong>${choice}</strong>: `)
    expect(text).toContain("it counts as not accepted")
    expect(text).toContain("your request is paused")
    expect(html).toContain(`<a href="${URL}?tab=mine">`)
  })

  it("gives the contact with a link and a result for every outcome", () => {
    const item: Extract<DigestItem, { kind: "match_accepted" }> = {
      kind: "match_accepted",
      give,
      get,
      contact,
      emailHidden: false,
      token: "m.a.sig",
      ...times
    }
    const { text, html } = renderDigest([item], null)
    for (const [answer, label] of [
      ["yes", "Yes, we swapped"],
      ["waiting", "Still arranging"],
      ["no", "We did not swap"],
      ["noreply", "They never replied"]
    ])
      expect(html).toContain(
        `<a href="${URL}/answer#${answer}.m.a.sig">${label}</a>: `
      )
    expect(text).toContain("Sam, a@e.ntu.edu.sg")
    expect(text).toContain(
      "If neither of you answers by 13 Jan, 3:00 pm: we assume you swapped"
    )
    expect(renderDigest([{ ...item, token: null }], null).html).not.toContain(
      "/answer"
    )
    expect(text).not.toContain("Emailing them shows")
    expect(renderDigest([{ ...item, emailHidden: true }], null).text).toContain(
      "Emailing them shows it to them"
    )
    const telegram = renderDigest(
      [{ ...item, contact: { name: "Sam", telegram: "sam_ntu", email: null } }],
      null
    )
    expect(telegram.text).toContain("Sam, @sam_ntu on Telegram")
    expect(telegram.html).toContain(`<a href="https://t.me/sam_ntu">`)
  })

  it("says a vacancy needs no swap and what to do next", () => {
    const { subject, text } = renderDigest(
      [{ kind: "vacancy_open", ...get, vacancies: 1 }],
      null
    )
    expect(subject).toBe("SC2001 10244 has a vacancy")
    expect(text).toContain(
      "has 1 vacancy. It is one you want, so you can take it now, no swap needed"
    )
    expect(text).toContain("cancel your request in My swaps")
    expect(text).toContain("at most once a day")
  })

  it("puts several vacancies of one module in one block set", () => {
    const { subject, text } = renderDigest(
      [
        { kind: "vacancy_open", code: "SC2001", index: "10244", vacancies: 2 },
        { kind: "vacancy_open", code: "SC2001", index: "10245", vacancies: 1 }
      ],
      null
    )
    expect(subject).toBe("2 SC2001 indexes you want have vacancies")
    expect(text).toContain(
      "These indexes you want have vacancies, so you can take one now, no swap needed. We cannot hold them for you, so they may go quickly."
    )
    expect(text).toContain("SC2001: 10244 (2 vacancies), 10245 (1 vacancy)")
    expect(text.match(/If you get it/g)).toHaveLength(1)
    expect(text.match(/at most once a day/g)).toHaveLength(1)
  })

  it("names only the count when vacancies span modules", () => {
    const { subject, text } = renderDigest(
      [
        { kind: "vacancy_open", code: "SC2001", index: "10244", vacancies: 1 },
        { kind: "vacancy_open", code: "SC2002", index: "10001", vacancies: 3 },
        { kind: "vacancy_open", code: "SC2001", index: "10245", vacancies: 1 }
      ],
      Date.UTC(2027, 0, 10, 16)
    )
    expect(subject).toBe("3 indexes you want have vacancies")
    expect(text).toContain("SC2001: 10244 (1 vacancy), 10245 (1 vacancy)")
    expect(text).toContain("SC2002: 10001 (3 vacancies)")
    expect(text).toContain(
      "These indexes you want have vacancies, so you can take one when the add/drop period starts on 11 Jan, no swap needed."
    )
    expect(text.match(/at most once a day/g)).toHaveLength(1)
  })

  it("gives the date add/drop starts when a vacancy comes before it", () => {
    const { text } = renderDigest(
      [{ kind: "vacancy_open", ...get, vacancies: 1 }],
      Date.UTC(2027, 0, 10, 16)
    )
    expect(text).toContain(
      "take it when the add/drop period starts on 11 Jan, no swap needed"
    )
  })

  it("escapes what goes into the html", () => {
    const { html } = renderDigest(
      [
        {
          kind: "match_accepted",
          give,
          get,
          contact: { ...contact, name: "<b>x</b>" },
          emailHidden: false,
          token: `"><script>`,
          ...times
        }
      ],
      null
    )
    expect(html).not.toContain("<script>")
    expect(html).not.toContain("<b>")
    expect(html).toContain("#yes.&quot;")
  })
})
