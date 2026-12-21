import { barberSplitLabel, type BarberUtilisation } from "@/lib/rota/booksy-rota-shared"
import {
  BOOKSY_SNAPSHOT_LABEL,
  BOOKSY_SNAPSHOT_WEEK,
  SNAPSHOT_SITES,
  allBarberUtilisation,
} from "@/lib/rota/booksy-snapshot-21dec-shared"
import type { CpdFindingType } from "@/lib/cpd-chase-shared"

/**
 * Booksy snapshot person key → barbers.id. Explicit, never matched by name at
 * runtime. People absent here (e.g. apprentices) have no Booksy utilisation.
 */
export const SNAPSHOT_PERSON_BARBER_ID: Readonly<Record<string, number>> = {
  cosmin: 1,
  mario: 2,
  ravi: 3,
  luke: 4,
  alex: 5,
  rossco: 6,
  lewis: 7,
  logan: 10,
  wendy: 12,
  martin: 14,
  ellis: 15,
}

export const NO_BOOKSY_LABEL = "No Booksy utilisation — apprentice/manual"
export const UTILISATION_BACKGROUND_NOTE =
  "Background for the 1-2-1 conversation only. Per-barber utilisation never triggers a hire call — hire calls are shop-wide only."

export type UtilisationInputRow = {
  siteId: number
  siteName: string
  availableMinutes: number
  bookedMinutes: number
  reservationMinutes: number
  occupiedMinutes: number
  utilisationPct: number | null
  overHundred: boolean
  split: string
  nextWeekPct: number | null
}

export type UtilisationInput =
  | { kind: "booksy"; source: string; weekCommencing: string; rows: UtilisationInputRow[]; note: string }
  | { kind: "none"; label: string; note: string }

const snapshotKeyFor = (barberId: number) =>
  Object.entries(SNAPSHOT_PERSON_BARBER_ID).find(([, id]) => id === barberId)?.[0] ?? null

/** Same rows as the loop-back page (allBarberUtilisation), filtered to one person. No recomputation. */
export function utilisationInputFor(barberId: number, source: BarberUtilisation[] = allBarberUtilisation()): UtilisationInput {
  const key = snapshotKeyFor(barberId)
  const mine = key ? source.filter((r) => r.ref === key) : []
  if (mine.length === 0) return { kind: "none", label: NO_BOOKSY_LABEL, note: UTILISATION_BACKGROUND_NOTE }
  return {
    kind: "booksy",
    source: BOOKSY_SNAPSHOT_LABEL,
    weekCommencing: BOOKSY_SNAPSHOT_WEEK,
    note: UTILISATION_BACKGROUND_NOTE,
    rows: mine.map((r) => {
      const site = SNAPSHOT_SITES.find((s) => s.siteId === r.siteId)
      const next = site?.nextWeek.barberPct[r.ref]
      return {
        siteId: r.siteId,
        siteName: site?.siteName ?? `Site ${r.siteId}`,
        availableMinutes: r.availableMinutes,
        bookedMinutes: r.bookedMinutes,
        reservationMinutes: r.reservationMinutes,
        occupiedMinutes: r.occupiedMinutes,
        utilisationPct: r.utilisationPct,
        overHundred: r.overHundred,
        split: barberSplitLabel(r),
        nextWeekPct: next ?? null,
      }
    }),
  }
}

export type CpdPlanInput = { planId: number; targetRole: string | null; lastReviewedAt: Date | null }
export type CpdItemInput = { status: string; targetDate: string | null; title: string | null }
export type CpdChaseInput = { ref: string; type: CpdFindingType; detail: string; firstChaseAt: Date | null; lastChaseAt: Date | null; lastEscalationAt: Date | null }

export type CpdProgressInput = {
  planStatus: "in-place" | "missing"
  targetRole: string | null
  lastReviewedOn: string | null
  delivered: number
  outstanding: number
  overdue: number
  chases: { ref: string; label: string; detail: string; firstChasedOn: string | null; lastChasedOn: string | null; escalatedOn: string | null }[]
}

export const CPD_FINDING_LABEL: Record<CpdFindingType, string> = {
  "plan-missing": "Plan missing",
  "plan-review-overdue": "Monthly review overdue",
  "action-overdue": "Action overdue",
  "evidence-missing": "Evidence missing",
}

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)

export function cpdProgressInput(input: {
  plan: CpdPlanInput | null
  items: CpdItemInput[]
  chases: CpdChaseInput[]
  today: string
}): CpdProgressInput {
  const { plan, items, today } = input
  const inPlace = !!plan && (!!plan.targetRole || items.length > 0)
  const delivered = items.filter((i) => i.status === "complete").length
  const open = items.filter((i) => i.status !== "complete")
  return {
    planStatus: inPlace ? "in-place" : "missing",
    targetRole: plan?.targetRole ?? null,
    lastReviewedOn: ymd(plan?.lastReviewedAt ?? null),
    delivered,
    outstanding: open.length,
    overdue: open.filter((i) => i.targetDate && i.targetDate < today).length,
    chases: input.chases
      .filter((c) => c.firstChaseAt || c.lastChaseAt)
      .map((c) => ({
        ref: c.ref,
        label: CPD_FINDING_LABEL[c.type],
        detail: c.detail,
        firstChasedOn: ymd(c.firstChaseAt),
        lastChasedOn: ymd(c.lastChaseAt),
        escalatedOn: ymd(c.lastEscalationAt),
      })),
  }
}
