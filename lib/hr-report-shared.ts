import type { ComplianceIssue, IssueSeverity } from "@/lib/compliance-shared"

export const HR_REPORT_INDEX = "/hr-report"

export type HrLink = { href: string; label: string; detail: string }

/**
 * The per-person report (/hr-report/[barberId]) only exists for people in the
 * apprentice compliance set; for anyone else it returns 404. So link to it only
 * when it will resolve, and send everyone else to the directory summary.
 */
export function hrReportLinkFor(barberId: number, reportableIds: ReadonlySet<number>): HrLink {
  if (reportableIds.has(barberId)) {
    return {
      href: `${HR_REPORT_INDEX}/${barberId}`,
      label: "HR report",
      detail: "Printable record of payslips, weekly pay, confirmation state, hours and compliance.",
    }
  }
  return {
    href: HR_REPORT_INDEX,
    label: "HR report",
    detail: "No pay data recorded for this person. Opens the HR summary for everyone.",
  }
}

export type HrDirectoryPersonInput = {
  id: number
  name: string
  role: string
  siteName: string
  active: boolean
  suspended: boolean
  isApprentice: boolean
  userId: string | null
  managerUserId: string | null
  employmentEvidenced: boolean
}

export type HrCompliancePersonInput = {
  barberId: number
  dateOfBirth: string | null
  apprenticeStartDate: string | null
}

export type HrDirectoryRow = {
  id: number
  name: string
  role: string
  siteName: string
  status: "Active" | "Inactive" | "Suspended"
  isApprentice: boolean
  gaps: string[]
  openIssues: number
  topSeverity: IssueSeverity | null
  reportHref: string | null
}

export type HrDirectorySummary = {
  headcount: { active: number; inactive: number; suspended: number; apprentices: number }
  peopleWithGaps: number
  openIssues: number
  issuesBySeverity: Record<IssueSeverity, number>
  rows: HrDirectoryRow[]
}

const SEVERITY_RANK: Record<IssueSeverity, number> = { high: 0, medium: 1, low: 2 }

export function summariseHrDirectory(
  people: HrDirectoryPersonInput[],
  compliance: HrCompliancePersonInput[],
  issues: Pick<ComplianceIssue, "barberId" | "severity" | "status">[],
  /** Everyone whose per-person report resolves (compliance set ∪ anyone with pay data). */
  reportableIds?: ReadonlySet<number>,
): HrDirectorySummary {
  const complianceById = new Map(compliance.map((c) => [c.barberId, c]))
  const open = issues.filter((i) => i.status === "open")
  const issuesBySeverity: Record<IssueSeverity, number> = { high: 0, medium: 0, low: 0 }
  for (const i of open) issuesBySeverity[i.severity] += 1

  const rows: HrDirectoryRow[] = people.map((p) => {
    const status = p.suspended ? "Suspended" : p.active ? "Active" : "Inactive"
    const gaps: string[] = []
    if (status === "Active") {
      if (!p.managerUserId) gaps.push("No manager")
      if (!p.userId) gaps.push("No login")
      if (!p.employmentEvidenced) gaps.push("Employment type not evidenced")
    }
    const c = complianceById.get(p.id)
    if (c) {
      if (!c.dateOfBirth) gaps.push("No date of birth")
      if (!c.apprenticeStartDate) gaps.push("No apprenticeship start date")
    }
    const mine = open.filter((i) => i.barberId === p.id)
    const topSeverity = mine.reduce<IssueSeverity | null>(
      (top, i) => (top == null || SEVERITY_RANK[i.severity] < SEVERITY_RANK[top] ? i.severity : top),
      null,
    )
    return {
      id: p.id,
      name: p.name,
      role: p.role,
      siteName: p.siteName,
      status,
      isApprentice: p.isApprentice,
      gaps,
      openIssues: mine.length,
      topSeverity,
      reportHref: c || reportableIds?.has(p.id) ? `${HR_REPORT_INDEX}/${p.id}` : null,
    }
  })

  rows.sort((a, b) => {
    const order = { Active: 0, Suspended: 1, Inactive: 2 } as const
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status]
    return b.openIssues - a.openIssues || b.gaps.length - a.gaps.length || a.name.localeCompare(b.name)
  })

  return {
    headcount: {
      active: rows.filter((r) => r.status === "Active").length,
      inactive: rows.filter((r) => r.status === "Inactive").length,
      suspended: rows.filter((r) => r.status === "Suspended").length,
      apprentices: rows.filter((r) => r.status === "Active" && r.isApprentice).length,
    },
    peopleWithGaps: rows.filter((r) => r.gaps.length > 0).length,
    openIssues: open.length,
    issuesBySeverity,
    rows,
  }
}
