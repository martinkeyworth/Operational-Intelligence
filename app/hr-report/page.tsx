import Link from "next/link"
import { ChevronRight } from "lucide-react"
import { requirePayAdmin } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { getCompliancePeople, getIssues } from "@/lib/compliance"
import { REVIEW_REQUIRED_NOTE } from "@/lib/compliance-shared"
import { loadDirectory } from "@/lib/people-tab"
import { summariseHrDirectory } from "@/lib/hr-report-shared"
import { getReportableIds } from "@/lib/hr-report"

export const dynamic = "force-dynamic"
export const metadata = { title: "HR Report — People directory", robots: { index: false } }

export default async function HrReportIndexPage() {
  const user = await requirePayAdmin()
  const [people, compliance, issues, reportable] = await Promise.all([
    loadDirectory(),
    getCompliancePeople(),
    getIssues({ status: "open" }),
    getReportableIds(),
  ])
  const summary = summariseHrDirectory(
    people.map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role,
      siteName: p.siteName,
      active: p.active,
      suspended: p.suspended,
      isApprentice: p.isApprentice,
      userId: p.userId,
      managerUserId: p.managerUserId,
      employmentEvidenced: p.employment?.source != null,
    })),
    compliance,
    issues,
    reportable,
  )

  const stats = [
    { label: "Active", value: summary.headcount.active },
    { label: "Apprentices", value: summary.headcount.apprentices },
    { label: "Inactive", value: summary.headcount.inactive },
    { label: "Suspended", value: summary.headcount.suspended },
    { label: "People with gaps", value: summary.peopleWithGaps },
    { label: "Open compliance issues", value: summary.openIssues },
  ]

  return (
    <AppShell user={user}>
      <PageHeader
        meta="People · HR"
        title="HR Report"
        subtitle="Headcount, record gaps and open compliance issues for everyone in the People directory. Open a person for their record or, for anyone with pay data, their printable pay record."
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <p className="rounded-md border border-border bg-secondary px-4 py-3 text-sm leading-relaxed text-foreground">
          {REVIEW_REQUIRED_NOTE}
        </p>

        <section aria-labelledby="hr-headcount" className="flex flex-col gap-2">
          <h2 id="hr-headcount" className="text-sm font-semibold text-foreground">
            Headcount
          </h2>
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            {stats.map((s) => (
              <div key={s.label} className="flex flex-col gap-1 rounded-lg border border-border bg-card p-4">
                <dt className="text-xs text-muted-foreground">{s.label}</dt>
                <dd className="text-xl font-semibold tabular-nums text-foreground">{s.value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Open issues by severity: high {summary.issuesBySeverity.high} · medium {summary.issuesBySeverity.medium} · low{" "}
            {summary.issuesBySeverity.low}.{" "}
            <Link href="/admin/compliance" className="underline underline-offset-4 hover:text-foreground">
              Open HR Compliance
            </Link>
          </p>
        </section>

        <section aria-labelledby="hr-people" className="flex flex-col gap-2">
          <h2 id="hr-people" className="text-sm font-semibold text-foreground">
            People
          </h2>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
            {summary.rows.map((r) => (
              <li key={r.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Link href={`/people/${r.id}`} className="text-sm font-medium text-foreground hover:underline">
                      {r.name}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {r.role}
                      {r.isApprentice ? " · Apprentice" : ""} · {r.siteName} · {r.status}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {r.gaps.length ? `Gaps: ${r.gaps.join(", ")}` : "No record gaps"}
                    {" · "}
                    {r.openIssues
                      ? `${r.openIssues} open issue${r.openIssues === 1 ? "" : "s"} (highest ${r.topSeverity})`
                      : "No open issues"}
                  </p>
                </div>
                {r.reportHref ? (
                  <Link
                    href={r.reportHref}
                    className="inline-flex min-h-11 items-center gap-1 self-start rounded-md border border-border px-3 text-sm text-foreground hover:bg-secondary sm:self-center"
                  >
                    Pay record <ChevronRight className="size-4" aria-hidden="true" />
                  </Link>
                ) : (
                  <span className="text-xs text-muted-foreground sm:self-center">No apprentice pay record</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </AppShell>
  )
}
