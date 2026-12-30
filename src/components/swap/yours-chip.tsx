import { cn } from "@/lib/utils"
import { chipBase } from "@/components/ui/card"

/**
 * Says how a row concerns the student. A label only: the button is beside it.
 * On its own because module pages use it without the rest of the marketplace.
 */
export const YoursChip = ({ children }: { children: React.ReactNode }) => (
  <span
    className={cn(
      chipBase,
      "bg-foreground text-background text-xs font-medium whitespace-nowrap"
    )}>
    {children}
  </span>
)
