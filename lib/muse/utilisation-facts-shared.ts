// Muse fact-pack inputs for site utilisation (booked / available Booksy hours).
// Mock Booksy data never becomes a fact: until a real Booksy sync exists every
// utilisation fact is missing (actual null), with the reason in the note.

import type { FactInput } from "./fact-pack-shared"
import { UTILISATION_THRESHOLDS, type SiteUtilisation } from "@/lib/rota/booksy-rota-shared"

export const UTILISATION_FACT_PREFIX = "capacity.utilisation."

export function utilisationFactInputs(rows: SiteUtilisation[], src: { real: boolean; reason: string }): FactInput[] {
  return rows.map((u) => {
    const missing = !src.real || u.utilisationPct === null
    return {
      key: `${UTILISATION_FACT_PREFIX}site-${u.siteId}`,
      area: "Capacity",
      scope: { kind: "shop", id: String(u.siteId), name: u.siteName },
      label: `${u.siteName} utilisation (booked / available Booksy hours)`,
      unit: "pct",
      actual: missing ? null : u.utilisationPct,
      period: `w/c ${u.weekCommencing}`,
      source: src.real ? "Booksy availability + bookings" : "Booksy not connected",
      recordIds: missing ? [] : u.rotaRefs,
      freshness: missing ? "missing" : "live",
      sampleSize: missing ? null : u.rotaRefs.length,
      note: [
        "owner Cosmin Șustăr + Luke Dilly",
        `watch at ${UTILISATION_THRESHOLDS.watchPct}%, call to hire at ${UTILISATION_THRESHOLDS.hireCallPct}% (${UTILISATION_THRESHOLDS.status})`,
        missing ? `missing: ${src.reason}` : null,
      ]
        .filter(Boolean)
        .join("; "),
    }
  })
}
