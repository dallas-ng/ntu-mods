import type { EmailContent } from "./send"

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      })[c]!
  )

/** A choice or a link: its label, then what happens. */
export type EmailLine =
  string | { label?: string; url?: string; result?: string }

const textLine = (line: EmailLine) => {
  if (typeof line === "string") return line
  const { label, url, result } = line
  if (!label) return url ?? ""
  return `${label}${result ? `: ${result}` : ""}${url ? `\n${url}` : ""}`
}

const htmlLine = (line: EmailLine) => {
  if (typeof line === "string") return escape(line)
  const { label, url, result } = line
  const name = escape(label ?? url ?? "")
  const shown = url
    ? `<a href="${escape(url)}">${name}</a>`
    : `<strong>${name}</strong>`
  return result ? `${shown}: ${escape(result)}` : shown
}

/**
 * The one look of our emails, as text and HTML. A block is lines that belong
 * together.
 */
export function renderEmail(
  subject: string,
  blocks: EmailLine[][]
): Required<EmailContent> {
  return {
    subject,
    text: blocks.map((block) => block.map(textLine).join("\n")).join("\n\n"),
    html: `<div style="font-family:sans-serif;font-size:15px;line-height:1.5;color:#111">${blocks
      .map(
        (block) =>
          `<p style="margin:0 0 16px">${block.map(htmlLine).join("<br>")}</p>`
      )
      .join("")}</div>`
  }
}
