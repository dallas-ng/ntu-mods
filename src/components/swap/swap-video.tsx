import { cn } from "@/lib/utils"
import { useHydrated } from "@/hooks/use-hydrated"
import { useTheme } from "@/hooks/use-theme"

/**
 * What an index swap is and why to want one, for someone new to it. Silent,
 * with its text in the picture. Its last frame runs into its first. Only
 * downloaded once this hydrates.
 */
const SwapVideo = ({ className }: { className?: string }) => {
  const hydrated = useHydrated()
  const { resolvedTheme } = useTheme()
  const src = hydrated
    ? `/landing/index-marketplace-guide-${resolvedTheme}`
    : undefined
  return (
    <video
      // A new element for each file: React does not mute one it hydrates, and
      // browsers only autoplay muted video.
      key={src}
      className={cn(
        "bg-muted aspect-video w-full rounded-lg border",
        className
      )}
      src={src && `${src}.mp4`}
      poster={src && `${src}.webp`}
      aria-label="A student swaps an 8.30am class for one in the afternoon, in 25 seconds without sound"
      autoPlay={
        hydrated &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      }
      loop
      muted
      playsInline
      controls
    />
  )
}

export default SwapVideo
