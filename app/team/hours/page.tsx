import Link from "next/link"
import { AccessNotice, HOURS_HR_ONLY_REASON, NO_APPRENTICES_REASON } from "@/components/access-notice"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { canManagePay, requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { PersonPicker } from "@/components/person-picker"
import { HoursEditor } from "@/components/hours-editor"
import { HoursReopen } from "@/components/hours-reopen"
import { WageSummary } from "@/components/wage-summary"
import { resolveBarberForUser } from "@/lib/team"
import { londonToday } from "@/lib/pay-rates"
import { canRecordHoursFor, getHoursPeople, getHoursPerson, getHoursWeek, isEmployedOn } from "@/lib/hours"
import { getWageView } from "@/lib/wages"
import { addDaysIso, dayOfWeek, fmtMins, fmtShortDay, isIsoDate, weekDates, weekEndingFor } from "@/lib/rota-shared"
import { dayKindLabel, dayPaidMinutes } from "@/lib/hours-shared"
import { fmtDay } from "@/lib/pay-shared"

export const dynamic = "force-dynamic"

export default async function HoursPage({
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
  if (viewable.length === 0) {
    return isHr ? (
      <AccessNotice user={user} meta="Apprentice hours" title="No apprentices to show" reason={NO_APPRENTICES_REASON} />
    ) : (
      <AccessNotice user={user} meta="Apprentice hours" title="HR only" reason={HOURS_HR_ONLY_REASON} />
    )
  }

  if (!params.barber && !own && viewable.length > 1) {
    return (
      <AppShell user={user}>
        <PageHeader meta="Apprentice hours" title="Choose an apprentice" subtitle="Pick whose weekly hours you want to view or confirm." />
        <PersonPicker people={viewable} hrefFor={(id) => `/team/hours?barber=${id}`} />
      </AppShell>
    )
  }
  const selected = viewable.find((p) => p.barberId === Number(params.barber)) ?? viewable[0]
  const isOwnView = own?.barberId === selected.barberId
  const canEdit = !isOwnView && canRecordHoursFor(user, selected)

  const currentWeek = weekEndingFor(today)
  const requested = params.week && isIsoDate(params.week) && dayOfWeek(params.week) === 6 ? params.week : null
  // Default to last week: that's the one waiting to be confirmed.
  const weekEnding = requested && requested <= currentWeek ? requested : addDaysIso(currentWeek, -7)

  const [week, wage] = await Promise.all([
    getHoursWeek(selected, weekEnding),
    getWageView(selected.barberId, weekEnding),
  ])
  const confirmed = week.record?.status === "confirmed"
  const hrefFor = (w: string) => `/team/hours?barber=${selected.barberId}&week=${w}`
  const employedDates = weekDates(weekEnding).filter((d) => isEmployedOn(selected, d))
  // Apprentices only see hours once their manager has confirmed them.
  const showSheet = !isOwnView || confirmed

  return (
    <AppShell user={user}>
      <PageHeader
        meta={isOwnView ? "My hours & pay" : "Apprentice hours"}
        title={isOwnView ? "Your hours" : selected.name}
        subtitle={`${selected.siteName} · Hours worked each Sunday to Saturday, confirmed by HR. Wages are due 7 days after the week ends.`}
      />

      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        {viewable.length > 1 && (
          <nav aria-label="Choose apprentice" className="-mx-5 table-scroll px-5">
            <ul className="flex gap-2">
              {viewable.map((p) => {
                const active = p.barberId === selected.barberId
                return (
                  <li key={p.barberId}>
                    <Link
                      href={`/team/hours?barber=${p.barberId}&week=${weekEnding}`}
                      aria-current={active ? "page" : undefined}
                      className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-4 text-sm font-medium ${
                        active ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground"
                      }`}
                    >
                      {p.barberId === own?.barberId ? "Me" : p.name}
                      {!p.active && " (left)"}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </nav>
        )}

        <section className="flex flex-col gap-4" aria-labelledby="week-heading">
          <div className="flex items-center justify-between gap-2">
            <Link
              href={hrefFor(addDaysIso(weekEnding, -7))}
              className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-border text-foreground"
              aria-label="Previous week"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
            <div className="flex flex-col items-center gap-0.5 text-center">
              <h2 id="week-heading" className="text-sm font-semibold text-foreground">
                Week ending {fmtDay(weekEnding)}
              </h2>
              <span className="text-xs text-muted-foreground">
                {confirmed
                  ? `Confirmed by ${week.record?.confirmedByName}`
                  : week.record
                    ? "Draft — not confirmed yet"
                    : "Not started — pre-filled from the rota"}
              </span>
            </div>
            {weekEnding < currentWeek ? (
              <Link
                href={hrefFor(addDaysIso(weekEnding, 7))}
                className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-border text-foreground"
                aria-label="Next week"
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </Link>
            ) : (
              <span className="h-11 w-11" aria-hidden="true" />
            )}
          </div>

          {week.record?.reopenReason && !confirmed && (
            <p className="rounded-lg border border-border bg-secondary px-4 py-3 text-sm leading-relaxed text-secondary-foreground">
              Reopened by {week.record.reopenedByName}: {week.record.reopenReason}
            </p>
          )}

          {!showSheet ? (
            <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
              HR hasn&apos;t confirmed your hours for this week yet.
            </p>
          ) : canEdit && !confirmed ? (
            <HoursEditor
              key={`${selected.barberId}-${weekEnding}-${week.record?.updatedAt ?? "new"}`}
              barberId={selected.barberId}
              weekEnding={weekEnding}
              initialDays={week.days}
              initialNote={week.record?.note ?? null}
              contractedHours={week.contractedHours}
              under18={week.under18}
              canConfirm={weekEnding <= today}
              employedDates={employedDates}
            />
          ) : (
            <div className="flex flex-col gap-3">
              <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
                {week.days.map((d) => (
                  <li key={d.date} className="flex flex-col gap-1 px-4 py-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-medium text-foreground">{fmtShortDay(d.date)}</span>
                      <span className="font-mono text-sm font-semibold text-foreground">
                        {d.kind === "worked" ? `${d.start}–${d.end}` : dayKindLabel(d.kind)}
                      </span>
                    </div>
                    {dayPaidMinutes(d) > 0 && (
                      <span className="text-xs text-muted-foreground">
                        {d.kind === "worked" && `${d.breakMins}m break · `}
                        {d.extraMins > 0 && `${fmtMins(d.extraMins)} extra · `}
                        {fmtMins(dayPaidMinutes(d))} paid
                      </span>
                    )}
                    {d.note && <span className="text-xs text-muted-foreground">{d.note}</span>}
                  </li>
                ))}
              </ul>
              <p className="flex items-center justify-between px-1 text-sm">
                <span className="text-muted-foreground">Total paid hours</span>
                <span className="font-mono font-semibold text-foreground">{fmtMins(week.summary.paidMins)}</span>
              </p>
              {week.record?.note && (
                <p className="px-1 text-sm leading-relaxed text-muted-foreground">Note: {week.record.note}</p>
              )}
              {!canEdit && !isOwnView && !confirmed && (
                <p className="text-xs text-muted-foreground">Only their manager or HR can record these hours.</p>
              )}
              {isHr && confirmed && week.record && <HoursReopen hoursId={week.record.id} />}
            </div>
          )}
        </section>

        {wage && (showSheet || confirmed) && (
          <section
            className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
            aria-labelledby="wage-heading"
          >
            <h2 id="wage-heading" className="text-sm font-semibold text-foreground">
              Wage for this week
            </h2>
            <WageSummary wage={wage} />
            {isHr && (
              <Link href={`/admin/wages?week=${weekEnding}`} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
                Record a payment in Wages
              </Link>
            )}
          </section>
        )}
      </div>
    </AppShell>
  )
}
