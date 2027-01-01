import {
  INDEX_TYPE_COLOR_KEYS,
  INDEX_TYPE_LABELS
} from "@/config/appearance-settings"
import { getIndexTypeStyle } from "@/lib/get-index-type-style"
import { cn } from "@/lib/utils"

/** The read-only key under the timetable: which colour belongs to which type. */
const TimetableLegend = () => {
  return (
    <ul className="grid w-fit list-none grid-cols-3 items-center justify-end gap-x-2 gap-y-1 p-0 md:w-auto md:grid-cols-6">
      {INDEX_TYPE_COLOR_KEYS.map((key) => {
        const label = INDEX_TYPE_LABELS[key]

        return (
          <li key={key} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn(
                "h-[10px] w-[15px] rounded-full",
                getIndexTypeStyle(label).background
              )}
            />
            <span className="text-xs">{label}</span>
          </li>
        )
      })}
    </ul>
  )
}

export default TimetableLegend
