import Link from "next/link"
import { ChevronLeft, ChevronRight, Download } from "lucide-react"
import { requirePayAdmin } from "@/lib/access"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { buttonVariants } from "@/components/ui/button"
import { ComplianceIssueCard } from "@/components/compliance-issue-card"
import { RaiseIssueForm, RunChecksButton } from "@/components/compliance-controls"
import { getIssues, getWageReconciliation, getWeekCompliance, COMPLIANCE_START_WEEK } from "@/lib/compliance"
import { WageReconciliationPanel } from "@/components/wage-reconciliation-panel"
import { NmwComplianceSummaryCard } from "@/components/nmw/nmw-compliance-summary"
import { loadNmwReport } from "@/lib/nmw/server"
import { summariseForCompliance } from "@/lib/nmw/summary-shared"
import { REVIEW_REQUIRED_NOTE } from "@/lib/compliance-shared"
import { londonToday } from "@/lib/pay-rates"
import { addDaysIso, dayOfWeek, isIsoDate, weekEndingFor } from "@/lib/rota-shared"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"

export const dynamic = "force-dynamic"

const HOURS_LABEL = { confirmed: "Confirmed", draft: "Not confirmed", none: "Not started" } as const

export default async function CompliancePage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string; show?: string }>
}) {
  await requirePayAdmin()
  const params = await searchParams
  const today = londonToday()
  const lastWeek = addDaysIso(weekEndingFor(today), -7)
  const requested = params.week && isIsoDate(params.week) && dayOfWeek(params.week) === 6 ? params.week : null
  const weekEnding = requested && requested <= lastWeek ? requested : lastWeek
  const showClosed = params.show === "closed"

  const [week, issues, reconciliation, nmw] = await Promise.all([
    getWeekCompliance(weekEnding),
    getIssues({ status: showClosed ? "all" : "open" }),
    getWageReconciliation(),
    loadNmwReport(today),
  ])
  const people = week.rows.map((r) => ({ barberId: r.person.barberId, name: r.person.name }))
  const hrefFor = (w: string, show = params.show) => `/admin/compliance?week=${w}${show ? `&show=${show}` : ""}`
  const prev = addDaysIso(weekEnding, -7)
  const next = addDaysIso(weekEnding, 7)

  return (
    <>
      <PageHeader
        meta="HR · Martin, Cosmin & Luke"
        title="HR Compliance"
        subtitle="Apprentice hours, wages, cash, declarations and minimum wage, checked automatically every morning. Each issue needs a person to check it and record what was done."
      >
        <Link href="/admin/compliance/nmw" className={buttonVariants({ variant: "outline" })}>
          Minimum wage check
          <ChevronRight className="size-4" aria-hidden />
        </Link>
        <RunChecksButton />
      </PageHeader>

      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <p className="rounded-md border border-border bg-secondary px-4 py-3 text-sm leading-relaxed text-foreground">
          {REVIEW_REQUIRED_NOTE}
        </p>

        <NmwComplianceSummaryCard
          summary={summariseForCompliance(nmw.people.filter((p) => !p.historicalOnly))}
          windowStart={nmw.windowStart}
          completenessNote={nmw.completenessNote}
        />

        <WageReconciliationPanel rec={reconciliation} />

        <Card className="flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              {prev >= COMPLIANCE_START_WEEK ? (
                <Link href={hrefFor(prev)} aria-label="Previous week" className={buttonVariants({ variant: "ghost", size: "icon" })}>
                  <ChevronLeft className="h-4 w-4" />
                </Link>
              ) : null}
              <h2 className="text-base font-semibold text-foreground">Week ending {fmtDay(weekEnding)}</h2>
              {next <= lastWeek ? (
                <Link href={hrefFor(next)} aria-label="Next week" className={buttonVariants({ variant: "ghost", size: "icon" })}>
                  <ChevronRight className="h-4 w-4" />
                </Link>
              ) : null}
            </div>
            <div className="flex items-center gap-3">
              <p className="text-sm text-muted-foreground">
                Compliant:{" "}
                <span className="text-lg font-semibold text-foreground">
                  {week.compliantPct == null ? "—" : `${week.compliantPct}%`}
                </span>
              </p>
              <a
                href={`/api/hr/export?type=week&week=${weekEnding}`}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                CSV
              </a>
            </div>
          </div>

          {week.rows.length ? (
            <div className="-mx-5 table-scroll px-5">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Apprentice</th>
                    <th className="py-2 pr-3 font-medium">Hours</th>
                    <th className="py-2 pr-3 font-medium">Wage</th>
                    <th className="py-2 pr-3 font-medium">Declarations</th>
                    <th className="py-2 font-medium">Issues</th>
                  </tr>
                </thead>
                <tbody>
                  {week.rows.map((r) => (
                    <tr key={r.person.barberId} className="border-b border-border last:border-0">
                      <td className="py-3 pr-3">
                        <Link href={`/admin/compliance/${r.person.barberId}`} className="font-medium text-foreground underline-offset-4 hover:underline">
                          {r.person.name}
                        </Link>
                        <span className="block text-xs text-muted-foreground">{r.person.siteName}</span>
                      </td>
                      <td className="py-3 pr-3 text-foreground">{HOURS_LABEL[r.hoursStatus]}</td>
                      <td className="py-3 pr-3 text-foreground">
                        {r.wageStatus ?? "—"}
                        {r.balance != null && r.balance > 0 && (
                          <span className="block text-xs text-muted-foreground">{fmtMoney(r.balance)} owed</span>
                        )}
                      </td>
                      <td className="py-3 pr-3 text-foreground">
                        Manager {r.managerDeclared ? "yes" : "no"} · Apprentice {r.apprenticeDeclared ? "yes" : "no"}
                      </td>
                      <td className="py-3">
                        {r.openIssues ? (
                          <span className={`font-semibold ${r.highIssues ? "text-destructive" : "text-foreground"}`}>
                            {r.openIssues} open
                          </span>
                        ) : (
                          <span className="text-muted-foreground">None</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm leading-relaxed text-muted-foreground">
              No apprentices were employed this week. Apprentices appear here once they are marked
              as Apprentice on their Team Area profile. Each apprentice&apos;s name opens their issues
              and full audit trail.
            </p>
          )}
        </Card>

        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-foreground">
              {showClosed ? "All issues" : "Open issues"} <span className="text-muted-foreground">({issues.length})</span>
            </h2>
            <div className="flex items-center gap-2">
              <Link href={hrefFor(weekEnding, showClosed ? "" : "closed")} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                {showClosed ? "Open only" : "Include closed"}
              </Link>
              <a href="/api/hr/export?type=issues" className={buttonVariants({ variant: "outline", size: "sm" })}>
                <Download className="h-4 w-4" aria-hidden="true" />
                CSV
              </a>
            </div>
          </div>
          <RaiseIssueForm people={people} />
          {issues.length ? (
            <ul className="flex flex-col gap-3">
              {issues.map((i) => (
                <ComplianceIssueCard key={i.id} issue={i} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing open. Checks run every morning at 09:00.</p>
          )}
        </section>
      </div>
    </>
  )
}
