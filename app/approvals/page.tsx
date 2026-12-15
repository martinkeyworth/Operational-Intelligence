import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { requireUser } from "@/lib/access"
import { canSeeHolidayApprovals } from "@/lib/access-rules"
import { getPendingHolidayApprovals, getUpcomingApprovedHolidays } from "@/lib/team"
import { AppShell } from "@/components/app-shell"
import { ApprovalsList } from "./approvals-list"

export const metadata: Metadata = {
  title: "Holiday approvals · Less Than Zero",
}

export default async function ApprovalsPage() {
  const user = await requireUser()
  if (!canSeeHolidayApprovals(user)) redirect("/start")
  // Team admins (company + dashboard) can decide any request; everyone else
  // only sees their own direct reports' pending holiday.
  const isTeamAdmin = user.isCompany && user.canViewDashboard
  const [pending, approved] = await Promise.all([
    getPendingHolidayApprovals(user.id, isTeamAdmin),
    getUpcomingApprovedHolidays(user.id, isTeamAdmin),
  ])

  return (
    <AppShell user={user}>
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-2xl flex-col gap-3 px-5 py-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Less Than Zero · Holiday approvals
          </p>
          <div>
            <h1 className="text-lg font-semibold text-foreground">
              Holiday approvals
            </h1>
            <p className="text-pretty text-sm text-muted-foreground">
              {isTeamAdmin
                ? "Every pending holiday request across the group."
                : "Holiday requested by the people you manage. Our policy is one month's notice — short-notice requests are flagged as exceptions."}
            </p>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-2xl px-5 py-6">
        <ApprovalsList items={pending} approved={approved} />
      </div>
    </AppShell>
  )
}
