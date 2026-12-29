import Link from "next/link"
import { redirect } from "next/navigation"
import { CalendarCheck, CalendarClock, CalendarX, FileText, UserPlus } from "lucide-react"
import { REGISTER_HREF, canStartRegistration } from "@/lib/people/registration-shared"
import { HR_REPORT_INDEX } from "@/lib/hr-report-shared"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { AccessNotice } from "@/components/access-notice"
import { PeopleDirectoryList } from "@/components/people/people-directory-list"
import { PeoplePayIndicators } from "@/components/pay/people-pay-indicators"
import { RunSchedulerButton } from "@/components/run-scheduler-button"
import { PersonalDetailsCompletion } from "@/components/people/personal-details-completion"
import { isCalendarConfigured } from "@/lib/google-calendar"
import { canManagePayslips, canSeeApprenticeRota, canUsePayAdmin, isAdminUser } from "@/lib/access-rules"
import { getBarberForUser } from "@/lib/team"
import { loadDirectory } from "@/lib/people-tab"
import { employmentLabelFor, visibleDirectory } from "@/lib/people-tab-shared"

export const dynamic = "force-dynamic"

export default async function PeoplePage() {
  const user = await requireUser()
  const [people, own] = await Promise.all([loadDirectory(), getBarberForUser(user.id)])
  const visible = visibleDirectory(user, people, own?.id ?? null)

  if (visible.length === 0) {
    return (
      <AccessNotice
        user={user}
        meta="People"
        title="No person record linked"
        reason="Your login isn't linked to a person record yet. Ask HR to link it."
      />
    )
  }
  if (visible.length === 1 && visible[0].level === "self") redirect(`/people/${visible[0].id}`)

  const teamAdmin = isAdminUser(user)
  const calendarConnected = isCalendarConfigured()

  return (
    <AppShell user={user}>
      <PageHeader
        meta="People"
        title="People"
        subtitle="Everyone you can see, with their role, site, manager and status. Open a person for their full record."
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        {canStartRegistration(user) && (
          <Link
            href={REGISTER_HREF}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 sm:w-auto sm:self-start"
          >
            <UserPlus className="size-4" aria-hidden="true" /> Register new person
          </Link>
        )}
        {canSeeApprenticeRota(user) && (
          <Link
            href="/people/rota"
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-secondary sm:w-auto sm:self-start"
          >
            <CalendarClock className="size-4" aria-hidden="true" /> Rota by site
          </Link>
        )}
        {canUsePayAdmin(user) && (
          <Link
            href={HR_REPORT_INDEX}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-secondary sm:w-auto sm:self-start"
          >
            <FileText className="size-4" aria-hidden="true" /> HR Report
          </Link>
        )}
        {canManagePayslips(user) && (
          <Link
            href="/people/contracts"
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-secondary sm:w-auto sm:self-start"
          >
            <FileText className="size-4" aria-hidden="true" /> Contract register
          </Link>
        )}

        {canManagePayslips(user) && <PersonalDetailsCompletion />}

        {teamAdmin && (
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-foreground">Cadence automation</p>
                <p className="text-xs text-muted-foreground">
                  1-2-1s and 360s schedule themselves daily for people with a manager assigned. Run it now to catch up immediately.
                </p>
              </div>
              <RunSchedulerButton />
            </div>
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              {calendarConnected ? (
                <CalendarCheck className="size-4 shrink-0" aria-hidden="true" />
              ) : (
                <CalendarX className="size-4 shrink-0" aria-hidden="true" />
              )}
              {calendarConnected
                ? "Google Calendar connected: new 1-2-1s create events on the shared calendar."
                : "Google Calendar not connected: 1-2-1s fall back to emailed .ics invites."}
            </p>
          </div>
        )}

        {canManagePayslips(user) && <PeoplePayIndicators />}

        <PeopleDirectoryList
          people={visible.map((p) => ({
            id: p.id,
            name: p.name,
            role: p.role,
            siteName: p.siteName,
            managerName: p.managerName,
            status: p.status,
            isApprentice: p.isApprentice,
            isSelf: p.level === "self" || p.id === own?.id,
            employmentLabel: employmentLabelFor(p),
            employmentUnevidenced: (p.employment?.kind ?? "unevidenced") === "unevidenced" && !p.employment?.leftPayroll,
            employmentKind: p.employment?.kind ?? null,
          }))}
        />
      </div>
    </AppShell>
  )
}
