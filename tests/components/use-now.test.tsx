// @vitest-environment jsdom
import { act } from "react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { expect, it } from "vitest"

import { useNow } from "@/components/swap/use-now"

const Clock = () => <time>{useNow()}</time>

it("has the time straight after hydration, not on the first tick", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement("div")
  host.innerHTML = renderToString(<Clock />)
  const before = Date.now()
  const root = await act(async () => hydrateRoot(host, <Clock />))
  expect(Number(host.textContent)).toBeGreaterThanOrEqual(before)
  await act(async () => root.unmount())
})
