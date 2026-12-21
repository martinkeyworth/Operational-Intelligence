import Link from "next/link"
import { AccessNotice, NO_APPRENTICES_REASON } from "@/components/access-notice"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { PersonPicker } from "@/components/person-picker"
import { RotaWeek } from "@/components/rota-week"
import { RotaEditor } from "@/components/rota-editor"
import { RotaAcknowledge } from "@/components/rota-acknowledge"
import { RotaGrid } from "@/components/people/rota-grid"
import { normalizeSiteName } from "@/lib/brands"
import { resolveBarberForUser } from "@/lib/team"
import { londonToday } from "@/lib/pay-rates"
import { getApprentice, getManageableApprentices, getRotaView, type RotaApprentice } from "@/lib/rota"
import { ROTA_NOTICE_DAYS, addDaysIso, dayOfWeek, isIsoDate, weekEndingFor } from "@/lib/rota-shared"
import { fmtDay } from "@/lib/pay-shared"

export const dynamic = "force-dynamic"

export default async function RotaPage({
  searchParams,
}: {
  searchParams: Promise<{ barber?: string; week?: string }>
}) {
  const user = await requireUser()
  const params = await searchParams
  const today = londonToday()

  const [manageable, ownBarber] = await Promise.all([
    getManageableApprentices(user),
    resolveBarberForUser({ id: user.id, name: user.name, email: user.email }),
  ])
  const own = ownBarber ? await getApprentice(ownBarber.id) : null
  const ownApprentice: RotaApprentice | null = own?.isApprentice
    ? { barberId: own.barberId, name: own.name, siteName: own.siteName }
    : null

  const viewable = [...(ownApprentice ? [ownApprentice] : []), ...manageable.filter((a) => a.barberId !== ownApprentice?.barberId)]
  if (viewable.length === 0) {
    return <AccessNotice user={user} meta="Apprentice rota" title="No apprentices to show" reason={NO_APPRENTICES_REASON} />
  }

  const requestedId = Number(params.barber)
  if (!params.barber && !ownApprentice && viewable.length > 1) {
    const gridWeek =
      params.week && isIsoDate(params.week) && dayOfWeek(params.week) === 6 ? params.week : weekEndingFor(today)
    const views = await Promise.all(viewable.map((a) => getRotaView(a, gridWeek)))
    const gridHref = (week: string) => `/people/rota?week=${week}`
    return (
      <AppShell user={user}>
        <PageHeader
          meta="People · Rota"
          title="Rota by site"
          subtitle="Who works which days this week, from the saved rota patterns, one-off changes and approved leave. Tap a name to view or change their rota."
        />
        <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
          <div className="flex items-center justify-between gap-2">
            <Link
              href={gridHref(addDaysIso(gridWeek, -7))}
              className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-border text-foreground"
              aria-label="Previous week"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
            <h2 className="text-center text-sm font-semibold text-foreground">Week ending {fmtDay(gridWeek)}</h2>
            <Link
              href={gridHref(addDaysIso(gridWeek, 7))}
              className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-border text-foreground"
              aria-label="Next week"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </Link>
          </div>
          <RotaGrid
            weekEnding={gridWeek}
            rows={viewable.map((a, i) => ({ ...a, siteName: normalizeSiteName(a.siteName), days: views[i].days }))}
          />
          <PersonPicker people={viewable} hrefFor={(id) => `/people/rota?barber=${id}&week=${gridWeek}`} />
        </div>
      </AppShell>
    )
  }
  const selected = viewable.find((a) => a.barberId === requestedId) ?? viewable[0]
  const canEdit = manageable.some((a) => a.barberId === selected.barberId)
  const isOwnView = ownApprentice?.barberId === selected.barberId

  const weekEnding =
    params.week && isIsoDate(params.week) && dayOfWeek(params.week) === 6 ? params.week : weekEndingFor(today)
  const view = await getRotaView(selected, weekEnding)

  const sunday = addDaysIso(weekEnding, -6)
  const currentPattern = view.patterns.find((p) => p.effectiveFrom <= sunday) ?? view.patterns.at(-1) ?? null
  const hrefFor = (week: string) => `/people/rota?barber=${selected.barberId}&week=${week}`

  return (
    <AppShell user={user}>
      <PageHeader
        meta={canEdit ? "Apprentice rota" : "My rota"}
        title={isOwnView ? "Your rota" : selected.name}
        subtitle={`${selected.siteName} · Sunday to Saturday. Changes need ${ROTA_NOTICE_DAYS} days' notice.`}
      />

      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        {viewable.length > 1 && (
          <nav aria-label="Choose apprentice" className="-mx-5 table-scroll px-5">
            <ul className="flex gap-2">
              {viewable.map((a) => {
                const active = a.barberId === selected.barberId
                return (
                  <li key={a.barberId}>
                    <Link
                      href={`/people/rota?barber=${a.barberId}&week=${weekEnding}`}
                      aria-current={active ? "page" : undefined}
                      className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-4 text-sm font-medium ${
                        active ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground"
                      }`}
                    >
                      {a.barberId === ownApprentice?.barberId ? "Me" : a.name}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </nav>
        )}

        {isOwnView && view.pendingCount > 0 && <RotaAcknowledge count={view.pendingCount} />}
        {canEdit && !isOwnView && view.pendingCount > 0 && (
          <p className="rounded-lg border border-border bg-secondary px-4 py-3 text-sm text-secondary-foreground">
            {selected.name.split(" ")[0]} hasn&apos;t confirmed {view.pendingCount === 1 ? "1 change" : `${view.pendingCount} changes`} yet.
          </p>
        )}

        <section className="flex flex-col gap-3" aria-labelledby="week-heading">
          <div className="flex items-center justify-between gap-2">
            <Link
              href={hrefFor(addDaysIso(weekEnding, -7))}
              className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-border text-foreground"
              aria-label="Previous week"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
            <h2 id="week-heading" className="text-center text-sm font-semibold text-foreground">
              Week ending {fmtDay(weekEnding)}
            </h2>
            <Link
              href={hrefFor(addDaysIso(weekEnding, 7))}
              className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-border text-foreground"
              aria-label="Next week"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </Link>
          </div>
          {view.patterns.length === 0 && view.days.every((d) => d.source === "none") ? (
            <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
              No rota set yet{canEdit ? ". Add the repeating weekly rota below." : "."}
            </p>
          ) : (
            <RotaWeek days={view.days} totalPaidMins={view.totalPaidMins} />
          )}
        </section>

        {canEdit && (
          <RotaEditor
            barberId={selected.barberId}
            today={today}
            earliest={addDaysIso(today, ROTA_NOTICE_DAYS)}
            canOverride={user.isOwner || user.isHrLead}
            currentPattern={currentPattern?.days ?? null}
            patterns={view.patterns}
            upcomingChanges={view.upcomingChanges}
          />
        )}
      </div>
    </AppShell>
  )
}
