import Link from "next/link"
import { ChevronRight } from "lucide-react"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { buildNavSections, canSeeHolidayApprovals } from "@/lib/nav"
import { getMyWork } from "@/lib/my-work"
import { getStaffLinksForUser } from "@/lib/staff-links"
import { StaffTools } from "@/components/staff-tools"
import { PersonalTimeCards } from "@/components/personal-time-cards"
import { PersonalDetailsPrompt } from "@/components/personal-details-prompt"

export const metadata = {
  title: "Home · LTZ",
  description: "Everything you can do in LTZ, in one place.",
}

export const dynamic = "force-dynamic"

/**
 * Role-aware front screen after sign-in. Its tiles are the same sections as
 * the main navigation (lib/nav.ts), filtered by the existing access flags.
 */
export default async function StartPage() {
  const user = await requireUser()
  const firstName = user.name.trim().split(/\s+/)[0] || "there"
  const sections = buildNavSections(user)

  // Personal counts only. Team-admin visibility of every pending holiday is
  // oversight (/approvals), not assignment, so it never feeds these numbers.
  const [work, staffLinks] = await Promise.all([
    getMyWork(user).catch(() => null),
    getStaffLinksForUser(user),
  ])

  const assignedCount = (work?.assigned.length ?? 0) + (work?.payslipTasks.length ?? 0)
  const reviewCount = (work?.watch.length ?? 0) + (work?.submissions.length ?? 0)
  const holidayCount = work?.holidays.length ?? 0
  const unroutedCount = work?.unrouted.length ?? 0
  const actionCounts = [
    { label: "assigned to you", value: assignedCount },
    { label: "awaiting your review", value: reviewCount },
    ...(canSeeHolidayApprovals(user) || holidayCount > 0
      ? [{ label: "holiday to approve", value: holidayCount }]
      : []),
    ...(unroutedCount > 0 ? [{ label: "unrouted to assign", value: unroutedCount }] : []),
  ]

  return (
    <AppShell user={user}>
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 md:px-8">
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold text-balance">
            Welcome back, {firstName}
          </h1>
          <p className="text-sm text-muted-foreground">
            Pick up where you need to be.
          </p>
        </header>

        <PersonalDetailsPrompt />
        <PersonalTimeCards />

        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {sections.map((section) => {
            const Icon = section.icon
            const isActions = section.id === "actions"
            const isToday = section.id === "today"
            return (
              <li key={section.id} className={isToday || isActions ? "sm:col-span-1" : undefined}>
                <Link
                  href={section.href}
                  className={
                    isToday
                      ? "group flex h-full items-start gap-4 rounded-xl border border-primary bg-primary p-5 text-primary-foreground transition-opacity hover:opacity-90"
                      : "group flex h-full items-start gap-4 rounded-xl border border-border bg-card p-5 transition-colors hover:border-primary hover:bg-muted"
                  }
                >
                  <span
                    className={
                      isToday
                        ? "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary-foreground/15"
                        : "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
                    }
                  >
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-base font-semibold">{section.title}</span>
                    <span
                      className={
                        isToday
                          ? "text-sm leading-relaxed text-primary-foreground/80"
                          : "text-sm leading-relaxed text-muted-foreground"
                      }
                    >
                      {section.description}
                    </span>
                    {isActions && work && (
                      <span className="mt-2 flex flex-wrap gap-2">
                        {actionCounts.map((c) => (
                          <span
                            key={c.label}
                            className={
                              c.value > 0
                                ? "inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary"
                                : "inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground"
                            }
                          >
                            <span className="font-semibold tabular-nums">{c.value}</span>
                            {c.label}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                  <ChevronRight className="mt-1 h-5 w-5 shrink-0 opacity-60 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </li>
            )
          })}
        </ul>

        <StaffTools links={staffLinks} />
      </div>
    </AppShell>
  )
}
