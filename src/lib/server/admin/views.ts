/** The pages of /cmd. Each loads only its own data. */
export const VIEWS = {
  overview: "Overview",
  data: "Course data",
  system: "System"
}

export type View = keyof typeof VIEWS

/** The view a URL or a form names; anything else is the overview. */
export const viewFrom = (value: unknown): View =>
  value === "data" || value === "system" ? value : "overview"

export function viewUrl(
  view: View,
  params: Record<string, string> = {}
): string {
  const query = new URLSearchParams({
    ...(view === "overview" ? {} : { view }),
    ...params
  }).toString()
  return query ? `/cmd?${query}` : "/cmd"
}
