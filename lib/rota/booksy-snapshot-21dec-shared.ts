// Booksy snapshot 21 Dec 2026 — REAL figures, extracted read-only from Booksy Biz
// on 21 Dec 2026 ~16:06–16:23 GMT. Week totals only: daily shift times were not
// extracted and are never invented here. Pure data + derivations, no IO.
//
// Method: available = Booksy Shifts week total; booked = sum of client
// appointment durations; "Time Reservation" holds are EXCLUDED from booked and
// listed separately. Utilisation = booked / available. All durations in minutes.

import {
  barberUtilisation,
  capacityFlags,
  fmtMinutes,
  lowUtilisationFlags,
  siteUtilisationFromTotals,
  type BarberFlag,
  type BarberUtilisation,
  type SiteUtilisation,
} from "./booksy-rota-shared"

export const BOOKSY_SNAPSHOT_LABEL = "Booksy snapshot 21 Dec 2026"
export const BOOKSY_SNAPSHOT_SOURCE_DATE = "2026-12-21"
export const BOOKSY_SNAPSHOT_EXTRACTED = "21 Dec 2026 ~16:06–16:23 GMT, read-only"
export const BOOKSY_SNAPSHOT_ID = "BOOKSY-SNAP-2026-12-21"
export const BOOKSY_SNAPSHOT_WEEK = "2026-12-21"
export const BOOKSY_SNAPSHOT_NEXT_WEEK = "2026-12-28"
export const BOOKSY_SNAPSHOT_METHOD =
  "Available = Booksy Shifts week totals; booked = sum of client appointment durations; Time Reservation holds excluded from booked (listed separately). Utilisation = booked ÷ available."
export const TIME_RESERVATION_RULING =
  "Open ruling: Martin to decide whether Time Reservations ever count as booked. Until then they are never in booked hours."

const h = (hours: number, minutes = 0) => hours * 60 + minutes

export type SnapshotRowKind = "barber" | "non-barber"

export type SnapshotPersonRow = {
  /** Stable person key across sites (used for cross-site de-duplication). */
  person: string
  name: string
  kind: SnapshotRowKind
  availableMinutes: number
  bookedMinutes: number
  appointments: number
  /** Time Reservation holds this week; null when only a site total was extracted. */
  timeReservationMinutes: number | null
  templateMinutes: number
  templateNote?: string
}

export type SnapshotNextWeek = {
  weekCommencing: string
  availableMinutes: number
  bookedMinutes: number
  bookedApprox: boolean
  approxNote: string | null
  statedPct: number
  /** Only percentages were extracted per barber for next week. */
  barberPct: Record<string, number>
}

export type SnapshotSite = {
  siteId: number
  siteName: string
  booksyProfile: string
  weekCommencing: string
  closedNote: string | null
  rows: SnapshotPersonRow[]
  /** Barber site totals exactly as stated by Booksy. */
  stated: { availableMinutes: number; bookedMinutes: number; pct: number; appointments: number }
  /** Site-level Time Reservation total (always the sum of rows when rows are known). */
  timeReservationTotalMinutes: number
  timeReservationPerPersonKnown: boolean
  nextWeek: SnapshotNextWeek
}

const row = (
  person: string,
  name: string,
  available: number,
  booked: number,
  appointments: number,
  tr: number | null,
  template: number,
  kind: SnapshotRowKind = "barber",
  templateNote?: string,
): SnapshotPersonRow => ({
  person,
  name,
  kind,
  availableMinutes: available,
  bookedMinutes: booked,
  appointments,
  timeReservationMinutes: tr,
  templateMinutes: template,
  ...(templateNote ? { templateNote } : {}),
})

export const CHESTERFIELD: SnapshotSite = {
  siteId: 1,
  siteName: "Soresby / Chesterfield",
  booksyProfile: "5638",
  weekCommencing: BOOKSY_SNAPSHOT_WEEK,
  closedNote: "Closed Fri 25 – Sun 27 Dec",
  rows: [
    row("lewis", "Lewis", h(28), h(23, 50), 26, h(1, 30), h(48)),
    row("alex", "Alex", h(20), h(14, 20), 21, h(3, 30), h(42)),
    row("ravi", "Ravi", h(28), h(13, 20), 21, h(15), h(42)),
    row("mario", "Mario", h(27, 55), h(24, 15), 40, h(3, 15), h(48)),
    row("cosmin", "Cosmin", h(22), h(20, 35), 32, h(3, 15), h(42)),
    row("ellis", "Ellis", h(12), h(7, 5), 9, h(1, 15), h(31)),
    row("logan", "Logan", h(4), 0, 0, 0, 0),
    row("luke", "Luke", h(4), 0, 0, h(10), h(40)),
    row("rossco", "Rossco", h(4), 0, 0, 0, 0),
    row("martin", "Martin", h(4), 0, 0, 0, 0),
    row("reception", "Reception", h(28), 0, 0, h(10), h(56), "non-barber"),
    row("ltz-academy", "LTZ Academy", h(4), 0, 0, 0, h(2), "non-barber", "Tue 18:00–20:00"),
  ],
  stated: { availableMinutes: h(157, 55), bookedMinutes: h(103, 25), pct: 65.5, appointments: 149 },
  timeReservationTotalMinutes: h(1, 30) + h(3, 30) + h(15) + h(3, 15) + h(3, 15) + h(1, 15) + h(10) + h(10),
  timeReservationPerPersonKnown: true,
  nextWeek: {
    weekCommencing: BOOKSY_SNAPSHOT_NEXT_WEEK,
    availableMinutes: h(147),
    bookedMinutes: h(63, 5),
    bookedApprox: true,
    approxNote: "Approx: Wed 30 Dec may be 1 appointment short (26 counted vs Booksy header 27); bookings still arriving",
    statedPct: 42.9,
    barberPct: { cosmin: 85.7, ravi: 57.9, mario: 52.9, lewis: 46.9, alex: 30.2, ellis: 21.2 },
  },
}

export const WOODSEATS: SnapshotSite = {
  siteId: 3,
  siteName: "Woodseats",
  booksyProfile: "18946",
  weekCommencing: BOOKSY_SNAPSHOT_WEEK,
  closedNote: null,
  rows: [
    row("luke", "Luke", h(28), h(18, 15), 29, null, h(42)),
    row("logan", "Logan", h(28), h(1, 30), 2, null, h(42)),
    row("wendy", "Wendy", h(28), h(24, 35), 39, null, h(33)),
    row("mario", "Mario", 0, 0, 0, null, 0),
    row("ravi", "Ravi", 0, 0, 0, null, 0),
    row("martin", "Martin", 0, 0, 0, null, 0),
  ],
  stated: { availableMinutes: h(84), bookedMinutes: h(44, 20), pct: 52.8, appointments: 70 },
  timeReservationTotalMinutes: h(7, 10),
  timeReservationPerPersonKnown: false,
  nextWeek: {
    weekCommencing: BOOKSY_SNAPSHOT_NEXT_WEEK,
    availableMinutes: h(84),
    bookedMinutes: h(17, 30),
    bookedApprox: false,
    approxNote: "Bookings still arriving",
    statedPct: 20.8,
    barberPct: { wendy: 45.2, luke: 17.3, logan: 0 },
  },
}

export const SNAPSHOT_SITES: readonly SnapshotSite[] = [CHESTERFIELD, WOODSEATS]

/** Same-day shifts at two sites. Only these overlaps were identified; none are inferred. */
export type CrossSiteOverlap = { person: string; name: string; date: string; minutes: number; detail: string }

export const CROSS_SITE_OVERLAPS: readonly CrossSiteOverlap[] = [
  {
    person: "luke",
    name: "Luke",
    date: "2026-12-24",
    minutes: h(4),
    detail: "Thu 24 Dec 4h Chesterfield shift overlaps Woodseats Thu 24 Dec 10:00–14:00",
  },
  {
    person: "logan",
    name: "Logan",
    date: "2026-12-24",
    minutes: h(4),
    detail: "Thu 24 Dec 4h Chesterfield shift overlaps Woodseats Thu 24 Dec 10:00–14:00",
  },
]

export type OutsideShiftBooking = {
  person: string
  name: string
  siteId: number
  date: string
  shiftMinutes: number
  bookedMinutes: number
  detail: string
}

/** Bookings beyond the shift. Booked hours are NOT capped at available. */
export const OUTSIDE_SHIFT_BOOKINGS: readonly OutsideShiftBooking[] = [
  {
    person: "cosmin",
    name: "Cosmin",
    siteId: 1,
    date: "2026-12-21",
    shiftMinutes: h(2),
    bookedMinutes: h(2, 40),
    detail: "Mon 21 Dec: 2h shift, 2h40m booked — some bookings fall outside shifts (booked not capped)",
  },
]

const ref = (s: SnapshotSite, person: string, week = s.weekCommencing) => `${BOOKSY_SNAPSHOT_ID}:${s.booksyProfile}:${week}:${person}`

export function siteRefs(s: SnapshotSite): string[] {
  return s.rows.filter((r) => r.kind === "barber" && r.availableMinutes > 0).map((r) => ref(s, r.person))
}

export function personRef(s: SnapshotSite, person: string): string {
  return ref(s, person)
}

/** Site utilisation on the stated Booksy site totals (never re-summed from rows). */
export function snapshotSiteUtilisation(s: SnapshotSite): SiteUtilisation {
  return siteUtilisationFromTotals({
    siteId: s.siteId,
    siteName: s.siteName,
    weekCommencing: s.weekCommencing,
    availableMinutes: s.stated.availableMinutes,
    bookedMinutes: s.stated.bookedMinutes,
    refs: siteRefs(s),
  })
}

export function snapshotNextWeekUtilisation(s: SnapshotSite): SiteUtilisation {
  return siteUtilisationFromTotals({
    siteId: s.siteId,
    siteName: s.siteName,
    weekCommencing: s.nextWeek.weekCommencing,
    availableMinutes: s.nextWeek.availableMinutes,
    bookedMinutes: s.nextWeek.bookedMinutes,
    refs: [`${BOOKSY_SNAPSHOT_ID}:${s.booksyProfile}:${s.nextWeek.weekCommencing}:site`],
  })
}

/** Barber rows with available hours at that site (non-barber rows and 0h rows excluded). */
export function snapshotBarberUtilisation(s: SnapshotSite): BarberUtilisation[] {
  return s.rows
    .filter((r) => r.kind === "barber" && r.availableMinutes > 0)
    .map((r) =>
      barberUtilisation({
        ref: r.person,
        name: r.name,
        siteId: s.siteId,
        availableMinutes: r.availableMinutes,
        bookedMinutes: r.bookedMinutes,
        appointments: r.appointments,
      }),
    )
}

export function allBarberUtilisation(): BarberUtilisation[] {
  return SNAPSHOT_SITES.flatMap(snapshotBarberUtilisation)
}

/** Person-level available hours across sites with same-day overlaps removed once. */
export function personAvailableMinutes(person: string): { grossMinutes: number; overlapMinutes: number; uniqueMinutes: number } {
  const grossMinutes = SNAPSHOT_SITES.flatMap((s) => s.rows)
    .filter((r) => r.person === person)
    .reduce((sum, r) => sum + r.availableMinutes, 0)
  const overlapMinutes = CROSS_SITE_OVERLAPS.filter((o) => o.person === person).reduce((sum, o) => sum + o.minutes, 0)
  return { grossMinutes, overlapMinutes, uniqueMinutes: grossMinutes - overlapMinutes }
}

export type Reconciliation = {
  siteId: number
  statedAvailableMinutes: number
  barberRowsAvailableMinutes: number
  gapMinutes: number
  statedBookedMinutes: number
  barberRowsBookedMinutes: number
  bookedGapMinutes: number
  explainedBy: string[]
  note: string
}

/** Compares per-person barber rows with the stated site total. Nothing is adjusted. */
export function reconcile(s: SnapshotSite): Reconciliation {
  const barbers = s.rows.filter((r) => r.kind === "barber")
  const avail = barbers.reduce((sum, r) => sum + r.availableMinutes, 0)
  const booked = barbers.reduce((sum, r) => sum + r.bookedMinutes, 0)
  const gap = s.stated.availableMinutes - avail
  const explainedBy = gap === 0 ? [] : s.rows.filter((r) => r.kind === "non-barber" && r.availableMinutes === gap).map((r) => r.name)
  return {
    siteId: s.siteId,
    statedAvailableMinutes: s.stated.availableMinutes,
    barberRowsAvailableMinutes: avail,
    gapMinutes: gap,
    statedBookedMinutes: s.stated.bookedMinutes,
    barberRowsBookedMinutes: booked,
    bookedGapMinutes: s.stated.bookedMinutes - booked,
    explainedBy,
    note:
      gap === 0
        ? "Per-person barber rows sum to the stated site total."
        : `Per-person barber rows sum to ${fmtMinutes(avail)}, ${fmtMinutes(Math.abs(gap))} ${gap > 0 ? "short of" : "over"} the stated site total ${fmtMinutes(s.stated.availableMinutes)}${explainedBy.length ? ` — exactly the ${explainedBy.join(", ")} ${fmtMinutes(Math.abs(gap))} row` : ""}. Site utilisation uses the stated total; no figure adjusted.`,
  }
}

export type SnapshotFlag =
  | BarberFlag
  | { kind: "cross-site-overlap"; ref: string; name: string; detail: string }
  | { kind: "outside-shift"; ref: string; name: string; siteId: number; detail: string }
  | { kind: "time-reservations-excluded"; siteId: number; minutes: number; detail: string }
  | { kind: "next-week-approx"; siteId: number; detail: string }
  | { kind: "reconciliation-gap"; siteId: number; minutes: number; detail: string }

export function snapshotFlags(): SnapshotFlag[] {
  const rows = allBarberUtilisation()
  const loganNext = { logan: WOODSEATS.nextWeek.barberPct.logan }
  const flags: SnapshotFlag[] = [
    ...capacityFlags(rows),
    ...lowUtilisationFlags(rows.filter((r) => r.siteId === WOODSEATS.siteId), loganNext),
    ...lowUtilisationFlags(rows.filter((r) => r.siteId !== WOODSEATS.siteId)),
  ]
  for (const o of CROSS_SITE_OVERLAPS) {
    const p = personAvailableMinutes(o.person)
    flags.push({
      kind: "cross-site-overlap",
      ref: o.person,
      name: o.name,
      detail: `${o.name}: ${o.detail}. Person available ${fmtMinutes(p.uniqueMinutes)} unique (gross ${fmtMinutes(p.grossMinutes)} − ${fmtMinutes(p.overlapMinutes)} overlap); not double-counted`,
    })
  }
  for (const b of OUTSIDE_SHIFT_BOOKINGS) {
    flags.push({ kind: "outside-shift", ref: b.person, name: b.name, siteId: b.siteId, detail: `${b.name} ${b.detail}` })
  }
  for (const s of SNAPSHOT_SITES) {
    const per = s.timeReservationPerPersonKnown
      ? s.rows
          .filter((r) => (r.timeReservationMinutes ?? 0) > 0)
          .map((r) => `${r.name} ${fmtMinutes(r.timeReservationMinutes!)}`)
          .join(", ")
      : "site total only"
    flags.push({
      kind: "time-reservations-excluded",
      siteId: s.siteId,
      minutes: s.timeReservationTotalMinutes,
      detail: `${s.siteName}: ${fmtMinutes(s.timeReservationTotalMinutes)} Time Reservations excluded from booked (${per}). ${TIME_RESERVATION_RULING}`,
    })
    if (s.nextWeek.bookedApprox) {
      flags.push({
        kind: "next-week-approx",
        siteId: s.siteId,
        detail: `${s.siteName} next week booked ~${fmtMinutes(s.nextWeek.bookedMinutes)} (${s.nextWeek.statedPct}%) — ${s.nextWeek.approxNote}`,
      })
    }
    const rec = reconcile(s)
    if (rec.gapMinutes !== 0) {
      flags.push({ kind: "reconciliation-gap", siteId: s.siteId, minutes: rec.gapMinutes, detail: `${s.siteName}: ${rec.note}` })
    }
  }
  return flags
}
