// Per-site weekly opening hours, used by the confirmation deadline rule
// (lib/site-closures-shared.ts). Booksy is the source of truth for the LTZ
// shops; the Academy's hours are settled business facts.
//
// Keyed by sites.id: 1 Soresby (Chesterfield), 2 Cavendish (F.AF),
// 3 Woodseats, 4 LTZ Academy. Days are 0 = Sunday … 6 = Saturday; `null`
// means closed all day. Times are London wall-clock "HH:MM".

export type DayHours = { open: string; close: string } | null
export type WeekHours = [DayHours, DayHours, DayHours, DayHours, DayHours, DayHours, DayHours]

export type SiteHours = {
  siteId: number
  name: string
  days: WeekHours
  source: string
}

const h = (open: string, close: string): DayHours => ({ open, close })

export const SITE_HOURS: Record<number, SiteHours> = {
  1: {
    siteId: 1,
    name: "Soresby (Chesterfield)",
    days: [
      h("10:00", "16:00"),
      h("10:00", "18:00"),
      h("10:00", "18:00"),
      h("10:00", "18:00"),
      h("10:00", "19:00"),
      h("10:00", "19:00"),
      h("09:00", "17:00"),
    ],
    source: "Booksy opening hours, Martin brief 1 Jan 2027",
  },
  3: {
    siteId: 3,
    name: "Woodseats",
    days: [
      null,
      null,
      h("10:00", "18:00"),
      h("10:00", "18:00"),
      h("10:00", "19:00"),
      h("10:00", "19:00"),
      h("09:00", "17:00"),
    ],
    source: "Booksy opening hours, Martin brief 1 Jan 2027",
  },
  4: {
    siteId: 4,
    name: "LTZ Academy",
    days: [
      h("10:00", "16:00"),
      h("10:00", "20:00"),
      h("10:00", "20:00"),
      h("10:00", "20:00"),
      h("10:00", "20:00"),
      h("10:00", "20:00"),
      null,
    ],
    source: "Settled business hours, Martin brief 1 Jan 2027",
  },
  // PLACEHOLDER — Cavendish (site 2, F.AF) hours are held in Fresha and are not
  // in the app yet. Until they are supplied, Cavendish keeps the old flat
  // Saturday 18:00 deadline (see PLACEHOLDER_DEADLINE in site-closures-shared).
  // Do not invent hours here.
}

/** Hours after closing time that a site has to confirm its week. */
export const CONFIRM_GRACE_HOURS = 2

export function siteHoursFor(siteId: number): SiteHours | null {
  return SITE_HOURS[siteId] ?? null
}

/** Weekday (0 = Sunday) of an ISO date, independent of the host timezone. */
export function weekdayOf(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** "HH:MM" plus whole hours, clamped to 23:59 so it never rolls to the next day. */
export function addHoursToTime(time: string, hours: number): string {
  const [hh, mm] = time.split(":").map(Number)
  const total = Math.min(hh * 60 + mm + hours * 60, 23 * 60 + 59)
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`
}
