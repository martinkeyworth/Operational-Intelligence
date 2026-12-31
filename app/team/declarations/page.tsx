import Link from "next/link"
import { AccessNotice, NO_APPRENTICES_REASON } from "@/components/access-notice"
import { canManagePay, requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { DeclarationForm } from "@/components/declaration-form"
import { DeclarationAnswersView } from "@/components/declaration-answers"
import { resolveBarberForUser } from "@/lib/team"
import { getHoursPeople, getHoursPerson, getHoursRow } from "@/lib/hours"
import { weekEndingFor } from "@/lib/rota-shared"
import { COMPLIANCE_START_WEEK } from "@/lib/compliance"
import { payWeekWorkingStatus, type WorkingWeekDay } from "@/lib/working-week-shared"
import { londonToday } from "@/lib/pay-rates"
import { fmtDay } from "@/lib/pay-shared"
import { getDeclarations, visibleDeclarations } from "@/lib/declarations"
import { declarationDueDate } from "@/lib/declarations-shared"
import { declarationWeeks } from "@/lib/hr-tasks"

export const dynamic = "force-dynamic"

export default async function DeclarationsPage({
  searchParams,
}: {
  searchParams: Promise<{ barber?: string; week?: string }>
}) {
  const user = await requireUser()
  const params = await searchParams
  const today = londonToday()
  const isHr = canManagePay(user)

  const [manageable, ownBarber] = await Promise.all([
    getHoursPeople(user),
    resolveBarberForUser({ id: user.id, name: user.name, email: user.email }),
  ])
  const own = ownBarber ? await getHoursPerson(ownBarber.id) : null
  const viewable = [...(own ? [own] : []), ...manageable.filter((p) => p.barberId !== own?.barberId)]
  if (!viewable.length) {
    return <AccessNotice user={user} meta="Weekly declarations" title="No apprentices to show" reason={NO_APPRENTICES_REASON} />
  }

  const selected = viewable.find((p) => p.barberId === Number(params.barber)) ?? viewable[0]
  const isOwn = own?.barberId === selected.barberId
  const role = isOwn ? "apprentice" : "manager"
  const viewer = isOwn ? "apprentice" : isHr && selected.managerUserId !== user.id ? "hr" : "manager"

  const currentWeek = weekEndingFor(today)
  const currentHours = await getHoursRow(selected.barberId, currentWeek)
  const currentComplete =
    currentWeek >= COMPLIANCE_START_WEEK &&
    payWeekWorkingStatus(currentWeek, (currentHours?.days as WorkingWeekDay[] | null | undefined) ?? null, today).complete
  const weeks = [...(currentComplete ? [currentWeek] : []), ...declarationWeeks(today)]
  const weekEnding = weeks.includes(params.week ?? "") ? (params.week as string) : weeks[0]

  const state = weekEnding ? await getDeclarations(selected.barberId, weekEnding) : null
  const visible = state ? visibleDeclarations(state, viewer) : null
  const mine = state ? (role === "apprentice" ? state.apprentice : state.manager) : null
  // HR who isn't the line manager reviews; they don't submit the manager's declaration.
  const canSubmit = !!weekEnding && !mine && (isOwn || selected.managerUserId === user.id || isHr)

  return (
    <AppShell user={user}>
      <PageHeader
        meta="Weekly declarations"
        title={isOwn ? "Your weekly declaration" : selected.name}
        subtitle="A few yes/no questions each week, answered separately by the apprentice and their manager. Due by 23:59 on the Sunday after the week ends."
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        {viewable.length > 1 && (
          <nav aria-label="Choose apprentice" className="-mx-5 table-scroll px-5">
            <ul className="flex gap-2">
              {viewable.map((p) => (
                <li key={p.barberId}>
                  <Link
                    href={`/team/declarations?barber=${p.barberId}${weekEnding ? `&week=${weekEnding}` : ""}`}
                    aria-current={p.barberId === selected.barberId ? "page" : undefined}
                    className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-4 text-sm font-medium ${
                      p.barberId === selected.barberId
                        ? "bg-primary text-primary-foreground"
                        : "bg-secondary text-secondary-foreground"
                    }`}
                  >
                    {p.barberId === own?.barberId ? "Me" : p.name}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}

        {!weekEnding ? (
          <Card className="p-5 text-sm leading-relaxed text-muted-foreground">
            Declarations start with the week ending {fmtDay("2026-10-17")}. You&apos;ll be emailed when the first one is
            due.
          </Card>
        ) : (
          <>
            <nav aria-label="Choose week" className="-mx-5 table-scroll px-5">
              <ul className="flex gap-2">
                {weeks.map((w) => (
                  <li key={w}>
                    <Link
                      href={`/team/declarations?barber=${selected.barberId}&week=${w}`}
                      aria-current={w === weekEnding ? "page" : undefined}
                      className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-4 text-sm font-medium ${
                        w === weekEnding ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground"
                      }`}
                    >
                      w/e {fmtDay(w)}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>

            <Card className="flex flex-col gap-5 p-5">
              <div className="flex flex-col gap-1">
                <h2 className="text-base font-semibold text-foreground">Week ending {fmtDay(weekEnding)}</h2>
                <p className="text-sm text-muted-foreground">
                  Due 23:59 on {fmtDay(declarationDueDate(weekEnding))}
                  {today > declarationDueDate(weekEnding) && !mine && (
                    <span className="ml-2 font-semibold text-destructive">Overdue</span>
                  )}
                </p>
              </div>

              {canSubmit && viewer !== "hr" && (
                <DeclarationForm barberId={selected.barberId} weekEnding={weekEnding} role={role} />
              )}

              {visible?.manager && (
                <DeclarationAnswersView
                  record={visible.manager}
                  title="Manager's answers"
                  compareTo={visible.apprentice}
                />
              )}
              {visible?.apprentice && (
                <DeclarationAnswersView
                  record={visible.apprentice}
                  title="Apprentice's answers"
                  compareTo={visible.manager}
                />
              )}
              {visible?.otherHidden && (
                <p className="text-sm text-muted-foreground">
                  The other person has submitted. Their answers appear once you&apos;ve submitted yours.
                </p>
              )}
              {viewer === "hr" && !state?.manager && !state?.apprentice && (
                <p className="text-sm text-muted-foreground">Nothing submitted for this week yet.</p>
              )}
            </Card>
          </>
        )}
      </div>
    </AppShell>
  )
}
