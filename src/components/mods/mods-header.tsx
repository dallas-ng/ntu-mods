import {
  OFFERING_LABEL,
  formatAcademicYear,
  termNameLong
} from "@/lib/semesters"
import type { DbModule } from "@/lib/server/db/types"

import Breadcrumbs from "../breadcrumbs"
import Header from "../header"
import { semesterStatus } from "@/lib/semester-terms"

interface Props {
  module: DbModule
  /** The offering the page shows. */
  year: string
  semester: string
}

const ModsHeader = ({ module, year, semester }: Props) => {
  const label = OFFERING_LABEL[semesterStatus(year, semester)]

  return (
    <div className="space-y-3">
      <Breadcrumbs
        breadcrumbs={[
          { label: "Mods", href: "/mods" },
          {
            label: module.code,
            href: `/mods/${module.code}`
          }
        ]}
      />
      <Header
        title={`${module.code} ${module.title}`}
        subtitle={`${label}: ${formatAcademicYear(year, "full")} ${termNameLong(semester)}`}
      />
    </div>
  )
}

export default ModsHeader
