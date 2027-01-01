import { deadlineRuleSummary } from "@/lib/site-closures-shared"
import Link from "next/link"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { getCurrentOperatingWeek } from "@/lib/data"
import { getSubmissionStatus, submissionHref } from "@/lib/submissions"
import { groupThisWeek, thisWeekVisible, type WeekState } from "@/lib/hubs-shared"
import { isHrUser } from "@/lib/access-rules"
import { PayOversightCard } from "@/components/pay/pay-oversight-card"
import { MyWeeklyPay } from "@/components/pay/my-weekly-pay"

export const metadata = {
  title: "This week · LTZ Governance",
  description: "What has been submitted and confirmed this week, and what is still outstanding.",
}

const STATE_LABEL: Record<WeekState, string> = {
  done: "Done",
  "awaiting-confirmation": "Awaiting sign-off",
  outstanding: "Awaited",
  overdue: "Overdue",
}

const STATE_CLASS: Record<WeekState, string> = {
  done: "bg-muted text-muted-foreground",
  "awaiting-confirmation": "bg-secondary text-secondary-foreground",
  outstanding: "border border-border text-foreground",
  overdue: "bg-destructive text-destructive-foreground",
}

export default async function ThisWeekPage() {
  const user = await requireUser()
  const week = await getCurrentOperatingWeek()
  const status = await getSubmissionStatus(week)
  const siteIds = [...new Set([...(user.managedSiteIds ?? []), ...(user.siteManagerSiteIds ?? [])])]
  const visible = thisWeekVisible(status.items, {
    email: user.email,
    canViewDashboard: !!user.canViewDashboard,
    siteIds,
  })
  const groups = groupThisWeek(visible, status.pastDeadline)
  const done = visible.filter((i) => i.submitted).length

  return (
    <AppShell user={user}>
      <PageHeader
        meta={status.weekLabel}
        title="This week"
        subtitle={
          visible.length === 0
            ? "No weekly submissions are yours to track."
            : `${done} of ${visible.length} in${status.pastDeadline ? " · all site deadlines passed" : ` · due ${deadlineRuleSummary()}`}.`
        }
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <MyWeeklyPay user={{ id: user.id, name: user.name }} />
        {isHrUser(user) && <PayOversightCard />}
        {groups.map((g) => (
          <section key={g.category} aria-labelledby={`wk-${g.category}`} className="rounded-lg border border-border bg-card">
            <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
              <h2 id={`wk-${g.category}`} className="text-base font-semibold text-foreground">
                {g.category}
              </h2>
              <span className="font-mono text-sm tabular-nums text-muted-foreground">
                {g.done}/{g.total}
              </span>
            </header>
            <ul className="flex flex-col divide-y divide-border">
              {g.items.map((i) => (
                <li key={i.key}>
                  <Link
                    href={submissionHref(i, week)}
                    className="flex flex-col gap-2 px-4 py-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="text-sm font-medium text-foreground">{i.label}</span>
                      <span className="text-xs text-muted-foreground">{i.detail}</span>
                    </span>
                    <span className="flex shrink-0 flex-wrap items-center gap-2">
                      {i.chased && <span className="text-xs text-muted-foreground">Chasing</span>}
                      <span className={`w-fit rounded-md px-2 py-0.5 text-xs font-medium ${STATE_CLASS[i.state]}`}>
                        {STATE_LABEL[i.state]}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </AppShell>
  )
}
