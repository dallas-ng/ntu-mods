// @vitest-environment jsdom
import { act, createElement, Profiler } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useKeyboard } from "@/components/ui/drawer"

class VisualViewportStub {
  height = 500
  offsetTop = 0
  listeners = new Map<string, Set<() => void>>()

  addEventListener = vi.fn((type: string, callback: () => void) => {
    const set = this.listeners.get(type) ?? new Set()
    set.add(callback)
    this.listeners.set(type, set)
  })

  removeEventListener = vi.fn((type: string, callback: () => void) => {
    this.listeners.get(type)?.delete(callback)
  })

  emit(type: string) {
    for (const callback of this.listeners.get(type) ?? []) callback()
  }

  listenerCount(type: string) {
    return this.listeners.get(type)?.size ?? 0
  }
}

function KeyboardProbe() {
  const kb = useKeyboard()
  return createElement("span", {
    "data-kb": kb ? `${kb.inset}:${kb.height}` : "none"
  })
}

describe("useKeyboard", () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  let viewport: VisualViewportStub
  let pendingFrames: Map<number, FrameRequestCallback>
  let nextFrameId: number
  let requestFrame: ReturnType<typeof vi.fn>
  let cancelFrame: ReturnType<typeof vi.fn>

  const flushFrames = () => {
    const frames = [...pendingFrames.entries()]
    pendingFrames.clear()
    act(() => {
      for (const [, callback] of frames) callback(performance.now())
    })
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal("innerHeight", 768)
    viewport = new VisualViewportStub()
    vi.stubGlobal("visualViewport", viewport)
    pendingFrames = new Map()
    nextFrameId = 0
    requestFrame = vi.fn((callback: FrameRequestCallback) => {
      const id = ++nextFrameId
      pendingFrames.set(id, callback)
      return id
    })
    cancelFrame = vi.fn((id: number) => {
      pendingFrames.delete(id)
    })
    vi.stubGlobal("requestAnimationFrame", requestFrame)
    vi.stubGlobal("cancelAnimationFrame", cancelFrame)
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  const mount = () => {
    let commits = 0
    act(() => {
      root.render(
        createElement(
          Profiler,
          { id: "keyboard", onRender: () => commits++ },
          createElement(KeyboardProbe)
        )
      )
    })
    return {
      commits: () => commits,
      value: () =>
        container.querySelector("span")?.getAttribute("data-kb") ?? null
    }
  }

  it("does not re-render on unchanged resize or scroll events", () => {
    const probe = mount()
    expect(probe.value()).toBe("268:500")
    const afterMount = probe.commits()

    // The first flush may render once before React's state bailout applies;
    // repeated events with the same dimensions must not keep committing.
    act(() => viewport.emit("resize"))
    flushFrames()
    const afterFirst = probe.commits()
    expect(afterFirst).toBeLessThanOrEqual(afterMount + 1)
    expect(requestFrame).toHaveBeenCalledTimes(1)

    for (let i = 0; i < 3; i++) {
      act(() => {
        viewport.emit("resize")
        viewport.emit("scroll")
      })
      flushFrames()
    }

    expect(probe.value()).toBe("268:500")
    expect(probe.commits()).toBe(afterFirst)
  })

  it("coalesces event bursts within a frame into one state update", () => {
    const probe = mount()
    const afterMount = probe.commits()

    viewport.height = 400
    viewport.offsetTop = 20
    act(() => {
      viewport.emit("resize")
      viewport.emit("scroll")
      viewport.emit("resize")
      viewport.emit("scroll")
    })
    expect(requestFrame).toHaveBeenCalledTimes(1)

    flushFrames()

    expect(probe.value()).toBe("348:400")
    expect(probe.commits()).toBe(afterMount + 1)
    expect(requestFrame).toHaveBeenCalledTimes(1)
  })

  it("cancels a pending frame and removes listeners on cleanup", () => {
    mount()
    expect(viewport.listenerCount("resize")).toBe(1)
    expect(viewport.listenerCount("scroll")).toBe(1)

    act(() => viewport.emit("resize"))
    expect(requestFrame).toHaveBeenCalledTimes(1)

    act(() => root.unmount())

    expect(cancelFrame).toHaveBeenCalledTimes(1)
    expect(pendingFrames.size).toBe(0)
    expect(viewport.listenerCount("resize")).toBe(0)
    expect(viewport.listenerCount("scroll")).toBe(0)
    expect(viewport.removeEventListener).toHaveBeenCalledWith(
      "resize",
      expect.any(Function)
    )
    expect(viewport.removeEventListener).toHaveBeenCalledWith(
      "scroll",
      expect.any(Function)
    )
  })
})
