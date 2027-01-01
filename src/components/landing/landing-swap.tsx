import { SWAP_PATH } from "@/lib/swap/config"
import { Button } from "@/components/ui/button"
import SwapVideo from "@/components/swap/swap-video"

/** In place of the timetable showcase while Index Marketplace is open. */
const LandingSwap = () => (
  <aside
    aria-labelledby="landing-swap-heading"
    className="bg-muted rounded-3xl p-5 md:p-6">
    <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p
          id="landing-swap-heading"
          className="text-xl leading-tight font-bold tracking-tight md:text-2xl">
          Got the wrong index?
        </p>
        <p className="mt-2 text-sm md:text-base">
          Swap it with a student who wants yours.
        </p>
      </div>
      <Button size="lg" className="shrink-0" asChild>
        <a href={SWAP_PATH} data-swap-source="home_video">
          Find a swap
        </a>
      </Button>
    </div>
    <SwapVideo className="bg-background rounded-2xl" />
  </aside>
)

export default LandingSwap
