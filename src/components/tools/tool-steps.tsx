import type { ReactNode } from "react"

import { cn } from "@/lib/utils"
import { cardVariants } from "@/components/ui/card"

// The numbered "how it works" cards under a tool's upload prompt. `compact` puts
// them in one card, for a page that starts with them.
export function ToolSteps({
  steps,
  compact = false
}: {
  steps: { title: string; body: ReactNode }[]
  compact?: boolean
}) {
  if (compact)
    return (
      <ol
        className={cn(
          cardVariants(),
          "grid gap-x-8 gap-y-4 p-5 sm:grid-cols-3"
        )}>
        {steps.map((step, i) => (
          <li key={step.title} className="flex gap-3 text-sm">
            <span className="bg-background text-muted-foreground flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
              {i + 1}
            </span>
            <div className="space-y-0.5">
              <p className="leading-6 font-medium">{step.title}</p>
              <p className="text-muted-foreground">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
    )
  return (
    <ol className="grid gap-4 sm:grid-cols-3">
      {steps.map((step, i) => (
        <li key={step.title} className={cn(cardVariants(), "space-y-2 p-5")}>
          <span className="bg-background text-muted-foreground flex size-6 items-center justify-center rounded-full text-xs font-semibold">
            {i + 1}
          </span>
          <p className="text-sm font-medium">{step.title}</p>
          <p className="text-muted-foreground text-sm leading-relaxed">
            {step.body}
          </p>
        </li>
      ))}
    </ol>
  )
}
