import { MODULE_CODE_RE } from "@/lib/module-code"
import { MODULE_LABELS } from "@/lib/module-labels"
import type { DbExam, DbModule } from "@/lib/server/db/types"
import { cn } from "@/lib/utils"
import { cardVariants } from "@/components/ui/card"
import { TextLink } from "@/components/ui/text-link"
import { ModuleLabelChips } from "@/components/mods/module-label-chips"
import { formatAu, formatExam } from "@/lib/format"

interface Props {
  module: DbModule
  exam?: DbExam | null
  /** By code, the courses with a page. Prerequisites outside it stay plain text. */
  pages?: Record<string, string>
}

/** Each prerequisite code once, linked when it has a page. */
function prerequisiteLinks(
  prerequisite: DbModule["prerequisite"],
  pages?: Record<string, string>
) {
  const codes = [...new Set(prerequisite?.flat())]
  if (codes.length === 0) return "None"
  return codes.map((code, i) => (
    <span key={code}>
      {MODULE_CODE_RE.test(code) && (!pages || pages[code]) ? (
        <TextLink href={`/mods/${code}`}>{code}</TextLink>
      ) : (
        code
      )}
      {i < codes.length - 1 && ", "}
    </span>
  ))
}

export const ROW_CLASS =
  "grid grid-cols-1 gap-0.5 sm:grid-cols-[9rem_1fr] sm:gap-4"

/**
 * The page gets the raw record, not AllModule, so the labels are rebuilt from
 * it. `noExam` is deliberately left off: a null exam row here could also mean
 * NTU has not released the timetable yet, and only the build knows which. That
 * label still shows on /mods, where the flag is precomputed.
 */
const moduleLabelsFor = ({ prerequisite, gradeType }: DbModule) =>
  MODULE_LABELS.filter(({ id }) =>
    id === "noPrerequisites"
      ? prerequisite === undefined
      : id === "passFail" && gradeType === "Pass/Fail"
  )

const ModsInfoTable = ({ module, exam, pages }: Props) => {
  const labels = moduleLabelsFor(module)

  return (
    <div className="space-y-3">
      <dl className={cn(cardVariants(), "space-y-3 p-5 text-sm")}>
        <div className={ROW_CLASS}>
          <dt className="text-muted-foreground">AUs</dt>
          <dd>{formatAu(module.au)} AU</dd>
        </div>

        <div className={ROW_CLASS}>
          <dt className="text-muted-foreground">Grade Type</dt>
          <dd className="min-w-0 break-words">{module.gradeType ?? "None"}</dd>
        </div>

        <div className={ROW_CLASS}>
          <dt className="text-muted-foreground">Prerequisite</dt>
          <dd className="min-w-0 break-words">
            {prerequisiteLinks(module.prerequisite, pages)}
          </dd>
        </div>

        {labels.length > 0 && (
          <div className={ROW_CLASS}>
            <dt className="text-muted-foreground">Labels</dt>
            <dd className="min-w-0 space-y-1.5">
              <ModuleLabelChips labels={labels} tooltip={false} />
              <ul className="text-muted-foreground space-y-0.5 text-xs">
                {labels.map((label) => (
                  <li key={label.id}>
                    <span className="text-foreground">{label.label}:</span>{" "}
                    {label.description}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        )}

        <div className={ROW_CLASS}>
          <dt className="text-muted-foreground">Exam</dt>
          <dd>{exam ? formatExam(exam) : "None"}</dd>
        </div>
      </dl>

      {exam && (
        <p className="text-muted-foreground px-1 text-xs text-pretty">
          The Exam information shown may be subject to changes. Students are to
          check the finalised exam timetable with exam seat information, which
          will be available at the &apos;Examination Seating Arrangement&apos;
          webpage, 2 weeks before start of examination.
        </p>
      )}
    </div>
  )
}

export default ModsInfoTable
