import Link from "next/link"
import { redirect } from "next/navigation"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { loadCpdConfirmActions } from "@/lib/cpd-chase"
import { CPD_DELIVERY_HREF, CPD_SUMMARY_LEADERS, STAGE_LABEL, canConfirmCpdSummary, fmtRunDate } from "@/lib/cpd-chase-summary-shared"
import { CpdSummaryConfirmButton } from "@/components/learning/cpd-summary-confirm-button"

export const dynamic = "force-dynamic"

export default async function CpdChaseSummariesPage() {
  const user = await requireUser()
  const email = user.email.toLowerCase()
  const isLeader = CPD_SUMMARY_LEADERS.some((l) => l.email.toLowerCase() === email)
  if (!isLeader && !user.canViewDashboard) redirect("/my-work")

  const { runs, actions } = await loadCpdConfirmActions()
  const ordered = [...runs].reverse()

  return (
    <AppShell user={user}>
      <PageHeader meta="Training" title="CPD chase summaries" subtitle="One summary per chase run for Ravi, Luke and Cosmin, each confirmed by that leader" />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        {ordered.length === 0 ? (
          <p className="text-sm text-muted-foreground leading-relaxed">No chase runs with summaries yet. Summaries start with the 22 Dec 2026 run.</p>
        ) : null}
        {ordered.map((run) => {
          const runActions = actions.filter((a) => a.runDate === run.runDate)
          return (
            <section key={run.runDate} id={run.runDate} className="flex scroll-mt-24 flex-col gap-4 rounded-lg border border-border bg-card p-4 text-card-foreground">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
                <h2 className="text-lg font-semibold text-balance">Run {fmtRunDate(run.runDate)}</h2>
                <p className="text-sm text-muted-foreground">{run.rows.length} chased</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-muted-foreground">
                    <tr>
                      <th className="py-1 pr-4 font-medium">Person</th>
                      <th className="py-1 pr-4 font-medium">Stage</th>
                      <th className="py-1 pr-4 font-medium">What is needed</th>
                      <th className="py-1 font-medium">Since</th>
                    </tr>
                  </thead>
                  <tbody>
                    {run.rows.map((r) => (
                      <tr key={`${r.ref}-${r.stage}`} className="border-t border-border">
                        <td className="py-1 pr-4">{r.name}</td>
                        <td className="py-1 pr-4">{STAGE_LABEL[r.stage]}</td>
                        <td className="py-1 pr-4">{r.whatNeeded}</td>
                        <td className="py-1">{fmtRunDate(r.since)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="flex flex-col gap-2">
                {runActions.map((a) => (
                  <li key={a.key} className="flex flex-col gap-2 border-t border-border pt-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-col">
                      <span className="text-sm font-medium">{a.leader.name}</span>
                      <span className="text-sm text-muted-foreground">
                        {a.confirmedAt
                          ? `Confirmed by ${a.confirmedByName} on ${a.confirmedAt.toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })}`
                          : "Not confirmed yet"}
                      </span>
                    </div>
                    {canConfirmCpdSummary(user.email, a) ? <CpdSummaryConfirmButton actionKey={a.key} /> : null}
                  </li>
                ))}
              </ul>
              <p className="text-sm">
                <Link href={CPD_DELIVERY_HREF} className="underline underline-offset-4">Delivery actions</Link>
                {" · "}
                <Link href="/my-work" className="underline underline-offset-4">My actions</Link>
              </p>
            </section>
          )
        })}
      </div>
    </AppShell>
  )
}
