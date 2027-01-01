import { cn } from "@/lib/utils"
import { cardVariants } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

export const MySwapsSkeleton = () => (
  <div data-loading role="status" aria-label="Loading your swaps">
    <div className={cn(cardVariants(), "space-y-3 p-5")}>
      <Skeleton className="h-5 w-48" />
      <Skeleton className="h-5 w-64 max-w-full" />
      <Skeleton className="h-9 w-full" />
    </div>
  </div>
)
