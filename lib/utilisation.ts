// Single implementation of utilisation (Martin's ruling 21 Dec 2026):
//   utilisation = (client booked time + Time Reservations) ÷ available time
// Time Reservations count in full; nothing is capped; over 100% is flagged.
// The shop-wide figure drives recruitment (75% watch, 80% hire call). Per-barber
// figures are background only and never create a hire call.
// Pure: no DB, no IO, safe on client and server. All inputs in minutes.

/** Compared exactly on minutes (no rounding). */
export const UTILISATION_THRESHOLDS = { watchPct: 75, hireCallPct: 80, status: "Confirmed by Martin 21 Dec 2026" } as const

export const UTILISATION_RULE =
  "Utilisation = (client booked hours + Time Reservation hours) ÷ available hours (Martin's ruling 21 Dec 2026). Time Reservations count in full and are never capped; over 100% is flagged, not trimmed. Site totals exclude Reception and LTZ Academy."
export const UTILISATION_RULE_SHORT = "(booked + Time Reservations) ÷ available"
export const PER_BARBER_NOTE = "Per-barber utilisation is background only; the hire call is shop-wide."

export type UtilisationBand = "missing" | "below-watch" | "watch" | "hire-call"

export type Utilisation = {
  availableMinutes: number
  bookedMinutes: number | null
  /** null = Time Reservations not extracted (figure is booked-only and must be labelled so). */
  reservationMinutes: number | null
  /** booked + reservations, uncapped. */
  occupiedMinutes: number | null
  /** Display only, 1 dp, uncapped. null when nothing to divide by. */
  utilisationPct: number | null
  overHundred: boolean
  band: UtilisationBand
}

const pctOneDp = (num: number, den: number) => Math.round((num / den) * 1000) / 10

export function bandForMinutes(occupiedMinutes: number | null, availableMinutes: number): UtilisationBand {
  if (occupiedMinutes === null || availableMinutes <= 0) return "missing"
  const occ = occupiedMinutes * 100
  if (occ >= UTILISATION_THRESHOLDS.hireCallPct * availableMinutes) return "hire-call"
  if (occ >= UTILISATION_THRESHOLDS.watchPct * availableMinutes) return "watch"
  return "below-watch"
}

/** occupiedHours = booked + Time Reservations. */
export function bandFor(occupiedHours: number | null, availableHours: number): UtilisationBand {
  return bandForMinutes(occupiedHours === null ? null : Math.round(occupiedHours * 60), Math.round(availableHours * 60))
}

export function computeUtilisation(input: {
  availableMinutes: number
  bookedMinutes: number | null
  reservationMinutes: number | null
}): Utilisation {
  const occupiedMinutes = input.bookedMinutes === null ? null : input.bookedMinutes + (input.reservationMinutes ?? 0)
  const band = bandForMinutes(occupiedMinutes, input.availableMinutes)
  const hasDen = input.availableMinutes > 0
  return {
    availableMinutes: input.availableMinutes,
    bookedMinutes: input.bookedMinutes,
    reservationMinutes: input.reservationMinutes,
    occupiedMinutes,
    utilisationPct: occupiedMinutes !== null && hasDen ? pctOneDp(occupiedMinutes, input.availableMinutes) : null,
    overHundred: occupiedMinutes !== null && (hasDen ? occupiedMinutes > input.availableMinutes : occupiedMinutes > 0),
    band,
  }
}

// --- Shop-wide ------------------------------------------------------------------

export type SiteUtilisation = {
  siteId: number
  siteName: string
  weekCommencing: string
  /** Booksy-sourced (barber) rota hours. Apprentice manual hours are excluded because they are not bookable on Booksy. */
  availableHours: number
  /** Client appointment hours only. */
  bookedHours: number | null
  /** Time Reservation hours; null when not extracted (the figure is then booked-only and labelled so). */
  reservationHours: number | null
  /** bookedHours + reservationHours (reservations treated as 0 only when not extracted). */
  occupiedHours: number | null
  /** occupied ÷ available, rounded to 1 dp for display only; the band uses the exact ratio. */
  utilisationPct: number | null
  overHundred: boolean
  band: UtilisationBand
  rotaRefs: string[]
}

/** Site utilisation from week totals: (booked + Time Reservations) ÷ available. Nothing is capped. */
export function siteUtilisationFromTotals(input: {
  siteId: number
  siteName: string
  weekCommencing: string
  availableMinutes: number
  bookedMinutes: number | null
  reservationMinutes: number | null
  refs: string[]
}): SiteUtilisation {
  const u = computeUtilisation(input)
  return {
    siteId: input.siteId,
    siteName: input.siteName,
    weekCommencing: input.weekCommencing,
    availableHours: input.availableMinutes / 60,
    bookedHours: u.bookedMinutes === null ? null : u.bookedMinutes / 60,
    reservationHours: u.reservationMinutes === null ? null : u.reservationMinutes / 60,
    occupiedHours: u.occupiedMinutes === null ? null : u.occupiedMinutes / 60,
    utilisationPct: u.band === "missing" ? null : u.utilisationPct,
    overHundred: u.overHundred,
    band: u.band,
    rotaRefs: input.refs,
  }
}

// --- Per barber (background only) -------------------------------------------------

export type BarberWeekRow = {
  ref: string
  name: string
  siteId: number
  availableMinutes: number
  bookedMinutes: number
  appointments: number
  /** Time Reservation holds; counted in full (Martin 21 Dec 2026). */
  reservationMinutes: number
}

export type BarberUtilisation = BarberWeekRow & {
  /** booked + Time Reservations, uncapped. */
  occupiedMinutes: number
  /** occupied ÷ own available; null when no available hours (never shown as 0% or 100%). */
  utilisationPct: number | null
  /** Occupied exceeds available — flagged, never capped. */
  overHundred: boolean
}

export function barberUtilisation(row: BarberWeekRow): BarberUtilisation {
  const u = computeUtilisation(row)
  return { ...row, occupiedMinutes: u.occupiedMinutes!, utilisationPct: u.utilisationPct, overHundred: u.overHundred }
}
