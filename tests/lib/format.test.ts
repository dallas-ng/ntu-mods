import { describe, expect, it } from "vitest"

import {
  compareCodePoints,
  dayName,
  formatAu,
  formatDisplayDateShort,
  formatDisplayDateWeekday,
  formatExam,
  formatExamTime,
  formatLongDate,
  formatShortDate,
  parseDisplayDateUtc,
  shortDayName
} from "@/lib/format"

describe("formatShortDate", () => {
  it("formats an ISO date with fixed month names", () => {
    expect(formatShortDate("2026-09-03")).toBe("3 Sep 2026")
    expect(formatShortDate("2026-01-31")).toBe("31 Jan 2026")
    expect(formatLongDate("2026-09-03")).toBe("3 September 2026")
  })

  it("keeps the written day even when a time and offset follow", () => {
    expect(formatShortDate("2026-09-03T07:00:00+08:00")).toBe("3 Sep 2026")
  })

  it("returns unparseable input unchanged", () => {
    expect(formatShortDate("soon")).toBe("soon")
    expect(formatShortDate("2026-13-01")).toBe("2026-13-01")
  })
})

describe("display date helpers", () => {
  it("parses and formats DD Month YYYY dates in UTC without locale drift", () => {
    expect(parseDisplayDateUtc("23 November 2026")).toBe(Date.UTC(2026, 10, 23))
    expect(formatDisplayDateWeekday("23 November 2026")).toBe("Monday")
    expect(formatDisplayDateWeekday("2 December 2026")).toBe("Wednesday")
    expect(formatDisplayDateShort("23 November 2026")).toBe("23 Nov")
    expect(formatDisplayDateShort("23 November 2026", true)).toBe("23 Nov 2026")
    expect(formatDisplayDateShort("2 December 2026", true)).toBe("2 Dec 2026")
  })

  it("handles invalid dates cleanly", () => {
    expect(Number.isNaN(parseDisplayDateUtc("31 February 2026"))).toBe(true)
    expect(Number.isNaN(parseDisplayDateUtc("TBC"))).toBe(true)
    expect(formatDisplayDateWeekday("31 February 2026")).toBe("")
    expect(formatDisplayDateWeekday("TBC")).toBe("")
    expect(formatDisplayDateShort("TBC")).toBe("TBC")
  })

  it("orders digraph codes deterministically regardless of host locale", () => {
    const codes = ["ZZ1001", "CH1104", "CS2008", "AAE18C", "AD1101"]
    expect([...codes].sort(compareCodePoints)).toEqual([
      "AAE18C",
      "AD1101",
      "CH1104",
      "CS2008",
      "ZZ1001"
    ])
  })
})

describe("formatAu", () => {
  it("drops an empty decimal and keeps a real one", () => {
    expect([0, 3, 1.5, 0.1 + 0.2].map(formatAu)).toEqual([
      "0",
      "3",
      "1.5",
      "0.3"
    ])
  })
})

describe("day names", () => {
  it.each([
    [1, "Monday", "Mon"],
    [7, "Sunday", "Sun"],
    [0, "", ""],
    [8, "", ""],
    [null, "", ""]
  ])("names day %s", (day, long, short) => {
    expect(dayName(day)).toBe(long)
    expect(shortDayName(day)).toBe(short)
  })
})

describe("exam text", () => {
  const exam = {
    date: "27 April 2027",
    start_time: "1.00 pm",
    end_time: "3.00 pm"
  }

  // Browsers save this text to notice a moved exam, so it must not change.
  it("keeps the saved form", () => {
    expect(formatExam(exam)).toBe("27 April 2027, 1.00 pm - 3.00 pm")
  })

  it("gives the time alone", () => {
    expect(formatExamTime(exam)).toBe("1.00 pm to 3.00 pm")
  })
})
