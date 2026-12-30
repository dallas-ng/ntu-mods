import type { APIRoute } from "astro"

import { moduleOffering } from "@/lib/course-file"
import { offeringCardData } from "@/lib/og/module-card-data"
import { moduleCardResponse } from "@/lib/server/edge/module-card"

export const prerender = false

/** The card of one module in one semester. */
export const GET: APIRoute = ({ params, url, request }) => {
  const { code = "", year = "", semester = "" } = params
  return moduleCardResponse(request, url, code, (course) => {
    const offering = moduleOffering(course, year, semester)
    return offering && offeringCardData(offering)
  })
}
