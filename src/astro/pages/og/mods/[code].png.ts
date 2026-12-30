import type { APIRoute } from "astro"

import { latestOffering } from "@/lib/course-file"
import { moduleCardData } from "@/lib/og/module-card-data"
import { moduleCardResponse } from "@/lib/server/edge/module-card"

export const prerender = false

/** A module's card, from its latest offering. */
export const GET: APIRoute = ({ params, url, request }) =>
  moduleCardResponse(request, url, params.code ?? "", (course) =>
    moduleCardData(latestOffering(course))
  )
