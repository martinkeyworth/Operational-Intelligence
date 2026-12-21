// TEST FIXTURE ONLY for the generic daily-shift rota conflict rule (deriveRota)
// and the RotaDay utilisation arithmetic. Never imported by app code and never
// displayed as utilisation. Not read from Booksy, not real staff; placeholder
// names so it can never be mistaken for a real person's hours. Real preview
// utilisation lives in lib/rota/booksy-snapshot-21dec-shared.ts.

import { addDaysIso } from "../../lib/dates-shared"
import { dayName, type BooksyAvailability, type ManualRotaEntry, type RotaException, type StaffMember } from "../../lib/rota/booksy-rota-shared"

export const BOOKSY_MOCK_LABEL = "MOCK / SAMPLE Booksy data"
export const BOOKSY_MOCK_WEEK = "2026-12-14"
export const BOOKSY_MOCK_SNAPSHOT = "MOCK-BOOKSY-2026-12-14"
export const BOOKSY_MOCK_SYNCED_AT = "2026-12-14T08:00:00Z"
export const BOOKSY_MOCK_LIMITATIONS = [
  "Invented sample hours for placeholder staff; no real barber, site rota or booking is shown.",
  "Booksy profile links are not recorded, so they show as missing.",
  "Booked hours are sample figures chosen to show both thresholds; real booked hours need the Booksy sync.",
  "Apprentice hours are sample manual entries.",
]

export const MOCK_STAFF: StaffMember[] = [
  { ref: "MOCK-S1-A", name: "Sample barber A", siteId: 1, apprentice: false },
  { ref: "MOCK-S1-B", name: "Sample barber B", siteId: 1, apprentice: false },
  { ref: "MOCK-S1-AP", name: "Sample apprentice", siteId: 1, apprentice: true },
  { ref: "MOCK-S3-C", name: "Sample barber C", siteId: 3, apprentice: false },
  { ref: "MOCK-S3-D", name: "Sample barber D", siteId: 3, apprentice: false },
]

const SITE_NAME: Record<number, string> = { 1: "Soresby / Chesterfield", 3: "Woodseats" }

function block(staff: StaffMember, offset: number, start: string, end: string, hours: number): BooksyAvailability {
  const date = addDaysIso(BOOKSY_MOCK_WEEK, offset)
  return {
    siteId: staff.siteId,
    siteName: SITE_NAME[staff.siteId],
    booksyProfile: null,
    staffRef: staff.ref,
    staffName: staff.name,
    date,
    dayOfWeek: dayName(date),
    availableStart: start,
    availableEnd: end,
    availableHours: hours,
    lastSyncedAt: BOOKSY_MOCK_SYNCED_AT,
    sourceSnapshotId: `${BOOKSY_MOCK_SNAPSHOT}:${staff.ref}:${date}`,
    mock: true,
  }
}

const [a, b, , c, d] = MOCK_STAFF

/** Tue–Sat = offsets 1–5 from Monday. */
export const MOCK_BOOKSY: BooksyAvailability[] = [
  ...[1, 2, 3, 4, 5].map((o) => block(a, o, "09:00", "17:00", 8)),
  ...[1, 2, 3, 4].map((o) => block(b, o, "10:00", "18:00", 8)),
  ...[1, 2, 3, 4, 5].map((o) => block(c, o, "09:00", "17:00", 8)),
  ...[2, 3, 4, 5].map((o) => block(d, o, "09:00", "15:00", 6)),
]

export const MOCK_MANUAL: ManualRotaEntry[] = [
  ...[1, 2, 3].map((o) => ({
    id: `MOCK-MAN-AP-${o}`,
    staffRef: "MOCK-S1-AP",
    date: addDaysIso(BOOKSY_MOCK_WEEK, o),
    start: "09:00",
    end: "15:00",
    enteredBy: "Sample site manager",
  })),
  { id: "MOCK-MAN-A-MON", staffRef: "MOCK-S1-A", date: BOOKSY_MOCK_WEEK, start: "09:00", end: "13:00", enteredBy: "Sample site manager" },
]

export const MOCK_EXCEPTIONS: RotaException[] = [
  {
    id: "MOCK-EXC-1",
    staffRef: "MOCK-S1-B",
    date: addDaysIso(BOOKSY_MOCK_WEEK, 4),
    reason: "Sample: Booksy shows open but barber is on a training course",
    flaggedOn: addDaysIso(BOOKSY_MOCK_WEEK, 1),
    flaggedBy: "Sample site manager",
  },
]

/** Sample booked hours per site for the mock week: Soresby 57.6 of 72 = 80.0%, Woodseats 49 of 64 = 76.6%. */
export const MOCK_BOOKED_HOURS: Record<number, number> = { 1: 57.6, 3: 49 }
