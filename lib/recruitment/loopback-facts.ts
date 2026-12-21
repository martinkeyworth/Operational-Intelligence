import "server-only"
import type { FactInput } from "@/lib/muse/fact-pack-shared"
import { pipelineFactInputs } from "@/lib/muse/pipeline-facts-shared"
import { barberUtilisationFactInputs, utilisationFactInputs } from "@/lib/muse/utilisation-facts-shared"
import { deriveActions, weekCommencing, weeklyLoopback } from "@/lib/recruitment/loopback-shared"
import { liveLoopbackInput } from "@/lib/recruitment/loopback-live-shared"
import { loadLivePipelineRows } from "@/lib/recruitment/loopback-store"
import { BOOKSY_SITES, UTILISATION_THRESHOLDS, fmtMinutes, hireCallFor, stageSummary } from "@/lib/rota/booksy-rota-shared"
import {
  BOOKSY_SNAPSHOT_LABEL,
  BOOKSY_SNAPSHOT_SOURCE_DATE,
  BOOKSY_SNAPSHOT_WEEK,
  DENOMINATOR_NOTE,
  SNAPSHOT_SITES,
  SORESBY,
  allBarberUtilisation,
  personRef,
  reconcile,
  reservationSensitivity,
  snapshotNextWeekUtilisation,
  snapshotSiteUtilisation,
} from "@/lib/rota/booksy-snapshot-21dec-shared"

/** Denominator, reservation gap and Luke sensitivity for the Soresby fact. */
export function siteNotes(): string {
  const gap = reconcile(SORESBY)
  const sens = reservationSensitivity(SORESBY, "luke").map((x) => `${x.label}: ${x.pct}%`).join("; ")
  return [
    DENOMINATOR_NOTE,
    `Time Reservations: stated site total ${fmtMinutes(gap.statedReservationMinutes)} used; per-barber rows sum to ${fmtMinutes(gap.barberRowsReservationMinutes)} (${fmtMinutes(Math.abs(gap.reservationGapMinutes))} unexplained gap, flagged)`,
    "Reception 10h Time Reservation excluded (not a barber)",
    `sensitivity — ${sens}; hire call holds either way`,
  ].join("; ")
}

/** Shop-wide hire calls (>= 80%) for the weekly report, linked to live pipeline candidates. */
export function hireCallFactInputs(candidates: Parameters<typeof hireCallFor>[1]): FactInput[] {
  return SNAPSHOT_SITES.flatMap((s) => {
    const a = hireCallFor(snapshotSiteUtilisation(s), candidates)
    if (!a) return []
    return [
      {
        key: `capacity.hire-call.site-${a.siteId}`,
        area: "Capacity" as const,
        scope: { kind: "shop" as const, id: String(a.siteId), name: a.siteName },
        label: `Call to hire: ${a.siteName} (shop-wide utilisation)`,
        unit: "pct" as const,
        actual: a.utilisationPct,
        target: UTILISATION_THRESHOLDS.hireCallPct,
        better: "down" as const,
        period: a.weekCommencing,
        source: BOOKSY_SNAPSHOT_LABEL,
        recordIds: [a.id, ...a.pipeline.candidateIds.map((id) => `recruitment_candidates:${id}`)],
        note: [
          a.title,
          `owners ${a.owners.map((o) => o.name).join(" + ")}; due ${a.dueOn} (${a.dueRule})`,
          `pipeline: ${stageSummary(a.pipeline)}`,
          "triggered by the shop-wide figure only; per-barber figures are background",
        ].join("; "),
      },
    ]
  })
}

/** Read-only: live pipeline rows + the 21 Dec Booksy snapshot, as Muse fact inputs. */
export async function loadLoopbackFactInputs(today: string): Promise<FactInput[]> {
  const live = liveLoopbackInput(await loadLivePipelineRows())
  const actions = deriveActions(live.candidates, live.events)
  const report = weeklyLoopback({ ...live, actions, weekCommencing: weekCommencing(today), today })
  const src = { real: true, reason: "", source: BOOKSY_SNAPSHOT_LABEL, sourceDate: BOOKSY_SNAPSHOT_SOURCE_DATE } as const
  const siteName = (id: number) => BOOKSY_SITES.find((s) => s.siteId === id)?.siteName ?? `Site ${id}`
  const approxNotes = Object.fromEntries(
    SNAPSHOT_SITES.filter((s) => s.nextWeek.bookedApprox).map((s) => [s.siteId, `approx: ${s.nextWeek.approxNote}`]),
  )
  return [
    ...pipelineFactInputs(report, { available: true, previewSeed: false, reason: "" }),
    ...utilisationFactInputs(SNAPSHOT_SITES.map(snapshotSiteUtilisation), src, { notes: { [SORESBY.siteId]: siteNotes() } }),
    ...utilisationFactInputs(SNAPSHOT_SITES.map(snapshotNextWeekUtilisation), src, { keySuffix: ".next-week", notes: approxNotes }),
    ...hireCallFactInputs(live.candidates),
    ...barberUtilisationFactInputs(
      allBarberUtilisation(),
      {
        weekCommencing: BOOKSY_SNAPSHOT_WEEK,
        siteName,
        refFor: (r) => personRef(SNAPSHOT_SITES.find((s) => s.siteId === r.siteId)!, r.ref),
      },
      src,
    ),
  ]
}
