import Link from "next/link"
import { redirect } from "next/navigation"
import { AccessNotice, NO_APPRENTICES_REASON } from "@/components/access-notice"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { RotaWeek } from "@/components/rota-week"
import { RotaEditor } from "@/components/rota-editor"
import { RotaAcknowledge } from "@/components/rota-acknowledge"
import { RotaGrid } from "@/components/people/rota-grid"
import { resolveBarberForUser } from "@/lib/team"
import { londonToday } from "@/lib/pay-rates"
import { loadDirectory } from "@/lib/people-tab"
import { groupRotaBySite, rotaPageMode, visibleDirectory } from "@/lib/people-tab-shared"
import { getApprentice, getManageableApprentices, getRotaView, type RotaApprentice } from "@/lib/rota"
import { ROTA_NOTICE_DAYS, addDaysIso, dayOfWeek, isIsoDate, weekEndingFor } from "@/lib/rota-shared"
import { fmtDay } from "@/lib/pay-shared"

export const dynamic = "force-dynamic"

function WeekNav({ weekEnding, hrefFor, headingId }: { weekEnding: string; hrefFor: (w: string) => string; headingId?: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Link
        href={hrefFor(addDaysIso(weekEnding, -7))}
        className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-border text-foreground"
        aria-label="Previous week"
      >
        <ChevronLeft className="h-5 w-5" aria-hidden="true" />
      </Link>
      <h2 id={headingId} className="text-center text-sm font-semibold text-foreground">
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
  )
}

export default async function RotaPage({
  searchParams,
}: {
  searchParams: Promise<{ barber?: string; week?: string }>
}) {
  const user = await requireUser()
  const params = await searchParams
  const today = londonToday()
  const weekEnding =
    params.week && isIsoDate(params.week) && dayOfWeek(params.week) === 6 ? params.week : weekEndingFor(today)

  const [manageable, ownBarber, directory] = await Promise.all([
    getManageableApprentices(user),
    resolveBarberForUser({ id: user.id, name: user.name, email: user.email }),
    loadDirectory(),
  ])
  const own = ownBarber ? await getApprentice(ownBarber.id) : null
  const ownApprentice: RotaApprentice | null = own?.isApprentice
    ? { barberId: own.barberId, name: own.name, siteName: own.siteName }
    : null

  const visible = visibleDirectory(user, directory, ownBarber?.id ?? null).filter((p) => p.active)
  const mode = rotaPageMode({
    hasBarberParam: Boolean(params.barber),
    visibleOthers: visible.filter((p) => p.level !== "self").length,
    ownIsApprentice: Boolean(ownApprentice),
  })

  const editable = new Set([...manageable.map((a) => a.barberId), ...(ownApprentice ? [ownApprentice.barberId] : [])])

  if (mode === "grid") {
    const groups = groupRotaBySite(visible)
    const sites = await Promise.all(
      groups.map(async ({ site, people }) => ({
        site,
        rows: await Promise.all(
          people.map(async (p) => {
            const view = await getRotaView({ barberId: p.id, name: p.name, siteName: p.siteName }, weekEnding)
            return {
              barberId: p.id,
              name: p.name,
              role: p.role,
              hasRota: view.days.some((d) => d.source !== "none"),
              days: view.days,
              recordHref: `/people/${p.id}`,
              editHref: editable.has(p.id) ? `/people/rota?barber=${p.id}&week=${weekEnding}` : null,
            }
          }),
        ),
      })),
    )
    return (
      <AppShell user={user}>
        <PageHeader
          meta="People · Rota"
          title="Rota by site"
          subtitle="Who works which days, from the saved rota patterns, one-off changes and approved leave. People with no saved rota show as not scheduled."
        />
        <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
          <WeekNav weekEnding={weekEnding} hrefFor={(w) => `/people/rota?week=${w}`} />
          <RotaGrid sites={sites} weekEnding={weekEnding} />
        </div>
      </AppShell>
    )
  }

  const viewable = [...(ownApprentice ? [ownApprentice] : []), ...manageable.filter((a) => a.barberId !== ownApprentice?.barberId)]
  if (mode === "none" || viewable.length === 0) {
    return <AccessNotice user={user} meta="Apprentice rota" title="No apprentices to show" reason={NO_APPRENTICES_REASON} />
  }

  const requestedId = Number(params.barber)
  const selected = params.barber ? viewable.find((a) => a.barberId === requestedId) : viewable[0]
  if (!selected) redirect(`/people/rota?week=${weekEnding}`)
  const canEdit = manageable.some((a) => a.barberId === selected.barberId)
  const isOwnView = ownApprentice?.barberId === selected.barberId

  const view = await getRotaView(selected, weekEnding)

  const sunday = addDaysIso(weekEnding, -6)
  const currentPattern = view.patterns.find((p) => p.effectiveFrom <= sunday) ?? view.patterns.at(-1) ?? null
  const hrefFor = (week: string) => `/people/rota?barber=${selected.barberId}&week=${week}`
  const backToGrid = visible.some((p) => p.level !== "self")

  return (
    <AppShell user={user}>
      <PageHeader
        meta={canEdit ? "Apprentice rota" : "My rota"}
        title={isOwnView ? "Your rota" : selected.name}
        subtitle={`${selected.siteName} · Sunday to Saturday. Changes need ${ROTA_NOTICE_DAYS} days' notice.`}
      />

      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        {backToGrid && (
          <div className="flex flex-wrap gap-4 text-sm">
            <Link href={`/people/rota?week=${weekEnding}`} className="font-medium text-primary hover:underline">
              Back to rota by site
            </Link>
            <Link href={`/people/${selected.barberId}`} className="font-medium text-primary hover:underline">
              {selected.name.split(" ")[0]}&apos;s record
            </Link>
          </div>
        )}

        {isOwnView && view.pendingCount > 0 && <RotaAcknowledge count={view.pendingCount} />}
        {canEdit && !isOwnView && view.pendingCount > 0 && (
          <p className="rounded-lg border border-border bg-secondary px-4 py-3 text-sm text-secondary-foreground">
            {selected.name.split(" ")[0]} hasn&apos;t confirmed {view.pendingCount === 1 ? "1 change" : `${view.pendingCount} changes`} yet.
          </p>
        )}

        <section className="flex flex-col gap-3" aria-labelledby="week-heading">
          <WeekNav weekEnding={weekEnding} hrefFor={hrefFor} headingId="week-heading" />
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
