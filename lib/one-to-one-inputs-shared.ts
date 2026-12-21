import { barberSplitLabel, type BarberUtilisation } from "@/lib/rota/booksy-rota-shared"
import {
  BOOKSY_SNAPSHOT_LABEL,
  BOOKSY_SNAPSHOT_WEEK,
  SNAPSHOT_SITES,
  allBarberUtilisation,
} from "@/lib/rota/booksy-snapshot-21dec-shared"
import {
  BOOKSY_REVIEW_SNAPSHOT,
  type BooksyReviewSnapshotRow,
  type BooksyStarSplit,
} from "@/lib/rota/booksy-reviews-snapshot-shared"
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

export const snapshotKeyFor = (barberId: number) =>
  Object.entries(SNAPSHOT_PERSON_BARBER_ID).find(([, id]) => id === barberId)?.[0] ?? null

/** Dated weekly Booksy utilisation snapshots, oldest first. Append each Monday refresh. */
export const UTILISATION_SNAPSHOTS: readonly { weekCommencing: string; label: string; rows: () => BarberUtilisation[] }[] = [
  { weekCommencing: BOOKSY_SNAPSHOT_WEEK, label: BOOKSY_SNAPSHOT_LABEL, rows: allBarberUtilisation },
]

/** One point per snapshot week: the person's sites combined (occupied ÷ available), no recomputation of the rows. */
export function utilisationSnapshotPointsFor(barberId: number, snapshots = UTILISATION_SNAPSHOTS) {
  const key = snapshotKeyFor(barberId)
  if (!key) return []
  return snapshots.flatMap((s) => {
    const mine = s.rows().filter((r) => r.ref === key)
    if (mine.length === 0) return []
    return [
      {
        weekCommencing: s.weekCommencing,
        label: s.label,
        availableMinutes: mine.reduce((a, r) => a + r.availableMinutes, 0),
        occupiedMinutes: mine.reduce((a, r) => a + r.occupiedMinutes, 0),
      },
    ]
  })
}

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

export const NO_BOOKSY_REVIEWS_LABEL = "No Booksy reviews — apprentice/manual"
export const REVIEWS_NOT_SUPPLIED_LABEL =
  "Booksy profile found, but review figures have not been read from Booksy Biz yet. Booksy has no API, so they are entered by hand."
export const REVIEWS_NOTE = "Read-only. Reviews are not replied to from this app."

export type ReviewInputRow = {
  siteId: number
  siteName: string
  rating: number | null
  totalReviews: number | null
  periodLabel: string
  periodReviewCount: number | null
  starSplit: BooksyStarSplit | null
  themes: string[]
  readOn: string
  source: string
}

export type ReviewInput =
  | { kind: "booksy"; rows: ReviewInputRow[]; note: string }
  | { kind: "not-supplied"; label: string; sites: string[]; note: string }
  | { kind: "none"; label: string; note: string }

const siteNameFor = (siteId: number) => SNAPSHOT_SITES.find((s) => s.siteId === siteId)?.siteName ?? `Site ${siteId}`

/**
 * A person has a Booksy profile at a site when they appear as a staff member in
 * the Booksy snapshot for that site (explicit key map, never name-matched).
 */
export function reviewInputFor(
  barberId: number,
  reviews: readonly BooksyReviewSnapshotRow[] = BOOKSY_REVIEW_SNAPSHOT,
  profiles: BarberUtilisation[] = allBarberUtilisation(),
): ReviewInput {
  const key = snapshotKeyFor(barberId)
  const profileSites = key ? [...new Set(profiles.filter((p) => p.ref === key).map((p) => p.siteId))] : []
  if (profileSites.length === 0) return { kind: "none", label: NO_BOOKSY_REVIEWS_LABEL, note: REVIEWS_NOTE }
  const mine = reviews.filter((r) => r.ref === key && profileSites.includes(r.siteId))
  if (mine.length === 0) {
    return { kind: "not-supplied", label: REVIEWS_NOT_SUPPLIED_LABEL, sites: profileSites.map(siteNameFor), note: REVIEWS_NOTE }
  }
  return {
    kind: "booksy",
    note: REVIEWS_NOTE,
    rows: mine.map((r) => ({
      siteId: r.siteId,
      siteName: siteNameFor(r.siteId),
      rating: r.rating,
      totalReviews: r.totalReviews,
      periodLabel: r.periodLabel,
      periodReviewCount: r.periodReviewCount,
      starSplit: r.starSplit,
      themes: r.themes,
      readOn: r.readOn,
      source: r.source,
    })),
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
