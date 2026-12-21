// Muse fact-pack inputs for site and per-barber utilisation:
// (client booked + Time Reservation) / available Booksy hours (Martin 21 Dec 2026).
// Booked and Time Reservations are stated as separate components in each note. Only a real source becomes a citable fact: when the source is
// not real (e.g. production before approval) every fact stays missing, with the
// reason in the note. Test fixtures are never passed in as real.

import type { FactInput } from "./fact-pack-shared"
import {
  BARBER_FLAG_THRESHOLDS,
  UTILISATION_RULE,
  UTILISATION_RULE_SHORT,
  UTILISATION_THRESHOLDS,
  barberSplitLabel,
  splitLabel,
  type BarberUtilisation,
  type SiteUtilisation,
} from "@/lib/rota/booksy-rota-shared"

export const UTILISATION_FACT_PREFIX = "capacity.utilisation."

export type UtilisationSource = {
  real: boolean
  reason: string
  /** Citable source label, e.g. "Booksy snapshot 21 Dec 2026". */
  source?: string
  /** Source date (ISO) the figures were extracted on. */
  sourceDate?: string
}

const sourceLabel = (src: UtilisationSource) =>
  src.real ? `${src.source ?? "Booksy availability + bookings"}${src.sourceDate ? ` (source date ${src.sourceDate})` : ""}` : "Booksy not connected"

export function utilisationFactInputs(
  rows: SiteUtilisation[],
  src: UtilisationSource,
  opts: { keySuffix?: string; notes?: Record<number, string | undefined> } = {},
): FactInput[] {
  return rows.map((u) => {
    const missing = !src.real || u.utilisationPct === null
    return {
      key: `${UTILISATION_FACT_PREFIX}site-${u.siteId}${opts.keySuffix ?? ""}`,
      area: "Capacity",
      scope: { kind: "shop", id: String(u.siteId), name: u.siteName },
      label: `${u.siteName} shop-wide utilisation (${UTILISATION_RULE_SHORT})`,
      unit: "pct",
      actual: missing ? null : u.utilisationPct,
      period: `w/c ${u.weekCommencing}`,
      source: sourceLabel(src),
      recordIds: missing ? [] : u.rotaRefs,
      freshness: missing ? "missing" : "manual",
      sampleSize: missing ? null : u.rotaRefs.length,
      note: [
        "owner Cosmin Șustăr + Luke Dilly",
        src.real ? `source ${sourceLabel(src)}` : null,
        UTILISATION_RULE,
        missing ? null : splitLabel(u),
        u.reservationHours === null && !missing ? "booked only: Time Reservations not extracted for this week" : null,
        `shop-wide figure drives the hire call: watch at ${UTILISATION_THRESHOLDS.watchPct}%, call to hire at ${UTILISATION_THRESHOLDS.hireCallPct}% (${UTILISATION_THRESHOLDS.status})`,
        opts.notes?.[u.siteId] ?? null,
        missing ? `missing: ${src.reason}` : null,
      ]
        .filter(Boolean)
        .join("; "),
    }
  })
}

export function barberUtilisationFactInputs(
  rows: BarberUtilisation[],
  ctx: { weekCommencing: string; siteName: (siteId: number) => string; refFor: (row: BarberUtilisation) => string },
  src: UtilisationSource,
): FactInput[] {
  return rows.map((r) => {
    const missing = !src.real || r.utilisationPct === null
    const over = !missing && r.occupiedMinutes * 100 > BARBER_FLAG_THRESHOLDS.capacityOverPct * r.availableMinutes
    return {
      key: `${UTILISATION_FACT_PREFIX}barber.site-${r.siteId}.${r.ref}`,
      area: "Capacity",
      scope: { kind: "barber", id: `${r.siteId}:${r.ref}`, name: `${r.name} · ${ctx.siteName(r.siteId)}` },
      label: `${r.name} at ${ctx.siteName(r.siteId)} utilisation (${UTILISATION_RULE_SHORT}, own hours)`,
      unit: "pct",
      actual: missing ? null : r.utilisationPct,
      period: `w/c ${ctx.weekCommencing}`,
      source: sourceLabel(src),
      recordIds: missing ? [] : [ctx.refFor(r)],
      freshness: missing ? "missing" : "manual",
      sampleSize: missing ? null : r.appointments,
      note: [
        src.real ? `source ${sourceLabel(src)}` : null,
        UTILISATION_RULE_SHORT,
        barberSplitLabel(r),
        `${r.appointments} appointments`,
        !missing && r.overHundred ? "OVER 100%: Time Reservations counted in full, not capped — check overlap / holds outside shift" : null,
        over ? `per-barber capacity flag >${BARBER_FLAG_THRESHOLDS.capacityOverPct}% (background only, never a hire trigger)` : null,
        missing ? `missing: ${src.reason}` : null,
      ]
        .filter(Boolean)
        .join("; "),
    }
  })
}
