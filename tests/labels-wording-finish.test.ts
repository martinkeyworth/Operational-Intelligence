import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { registrationGaps, STEP2_REQUIRED_COUNT } from "../lib/people/registration-shared"
import {
  CANONICAL_SITE_NAMES,
  canonicalSiteIds,
  isCanonicalSiteName,
  siteManagerLabel,
} from "../lib/canonical-sites-shared"
import { apprenticeHolidayWording, holidaySummary, type HolidayBalance } from "../lib/holiday-shared"
import { ukDate } from "../lib/dates-shared"
import { MARTIN_AREA_TITLE } from "../lib/lead-routing-shared"

describe("prompt-view missing set (B1)", () => {
  test("a blank record is missing all nine fields", () => {
    const gaps = registrationGaps(null, null)
    assert.equal(STEP2_REQUIRED_COUNT, 9)
    assert.equal(gaps.length, 9)
  })
  test("only the fields actually blank are listed", () => {
    const gaps = registrationGaps(
      { phone: "07700 900000", address: "1 High St" } as never,
      { qualificationsHeld: "NVQ L2", rightToWorkSeen: true, rightToWorkSeenOn: "2026-10-20", trainingRequirement: null } as never,
    )
    const keys = gaps.map((g) => g.key)
    assert.ok(!keys.includes("qualificationsHeld"))
    assert.ok(!keys.includes("rightToWork"))
    assert.ok(keys.includes("trainingRequirement"))
    assert.ok(gaps.length < 9)
    assert.equal(new Set(keys).size, keys.length)
  })
  test("right to work 'not seen' is still a gap", () => {
    const keys = registrationGaps(null, { rightToWorkSeen: false, rightToWorkSeenOn: "2026-10-20" } as never).map((g) => g.key)
    assert.ok(keys.includes("rightToWork"))
  })
})

describe("canonical sites (B2)", () => {
  test("exactly the four canonical sites", () => {
    assert.deepEqual([...CANONICAL_SITE_NAMES].sort(), ["F.AF Cavendish", "LTZ Soresby", "LTZ Training Academy", "LTZ Woodseats"])
  })
  test("non-canonical names are rejected", () => {
    assert.equal(isCanonicalSiteName("LTZ Horsby"), false)
    assert.equal(isCanonicalSiteName("LTZ Woodseats"), true)
    assert.deepEqual(canonicalSiteIds([{ id: 3, name: "LTZ Woodseats" }, { id: 9, name: "LTZ Horsby" }]), [3])
  })
  test("manager label matches Submissions", () => {
    assert.equal(siteManagerLabel("Cosmin / Mario"), "Cosmin / Mario (Manager)")
  })
})

const balance = (b: Partial<HolidayBalance>): HolidayBalance =>
  ({ carriedInHours: 0, takenHours: 0, bookedAheadHours: 0, ...b }) as HolidayBalance

describe("apprentice holiday arithmetic (B7)", () => {
  test("Jake: entitlement − taken = remaining, using the pro-rata figure (no 0.48h gap)", () => {
    const s = holidaySummary(balance({ annualHours: 89.6, yearEntitlementHours: 17.8237, accruedHours: 17.3419 }))
    assert.ok(s.ok)
    if (!s.ok) return
    assert.equal(s.entitlementHours, 89.6)
    assert.equal(s.remainingHours, s.proRataHours + s.carriedInHours - s.takenHours - s.bookedAheadHours)
    assert.equal(s.remainingHours, 17.8237)
  })
  test("taken and booked hours reduce remaining exactly", () => {
    const s = holidaySummary(balance({ annualHours: 89.6, yearEntitlementHours: 40, accruedHours: 30, takenHours: 8, bookedAheadHours: 4 }))
    assert.ok(s.ok && s.remainingHours === 28)
  })
  test("missing contracted hours gives a reason, never blank numbers", () => {
    const s = holidaySummary(balance({ annualHours: null, yearEntitlementHours: null, accruedHours: null }))
    assert.equal(s.ok, false)
  })
  test("apprentice contract wording is hours-based, never '28 days'", () => {
    const w = apprenticeHolidayWording(16)
    assert.match(w, /89\.6/)
    assert.doesNotMatch(w, /28 days/)
    assert.doesNotMatch(apprenticeHolidayWording(null), /28 days/)
  })
})

describe("UK display dates (B6)", () => {
  test("ISO renders as '21 Dec 2026'", () => {
    assert.equal(ukDate("2026-12-21"), "21 Dec 2026")
    assert.equal(ukDate("2026-12-26T00:00:00Z"), "26 Dec 2026")
    assert.equal(ukDate(null), "—")
  })
})

describe("leader titles (B4)", () => {
  test("Martin's area title", () => {
    assert.equal(MARTIN_AREA_TITLE, "Business Development & Support")
  })
})
