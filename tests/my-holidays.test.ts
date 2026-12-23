import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  MY_HOLIDAYS_HREF,
  MY_HOLIDAYS_LABEL,
  entitlementUnit,
  excludeOwnRequests,
  groupMyRequests,
  hasMyHolidays,
  requestStatus,
} from "../lib/my-holidays-shared"

test("route and label are fixed", () => {
  assert.equal(MY_HOLIDAYS_HREF, "/my-holidays")
  assert.equal(MY_HOLIDAYS_LABEL, "My holidays")
})

test("leaders with a personal record keep the personal area", () => {
  assert.equal(hasMyHolidays({ isBarber: false, hasBarberRecord: true }), true)
  assert.equal(hasMyHolidays({ isBarber: true }), true)
  assert.equal(hasMyHolidays({ isBarber: false, hasBarberRecord: false }), false)
})

test("status mapping", () => {
  assert.equal(requestStatus("Pending"), "pending")
  assert.equal(requestStatus("Approved"), "approved")
  assert.equal(requestStatus("Declined"), "declined")
  assert.equal(requestStatus("Cancelled"), "cancelled")
})

test("own requests grouped by status, cancelled hidden", () => {
  const row = (id: number, status: string, startDate: string) => ({
    id, status, startDate, endDate: startDate, days: 1, reason: null,
  })
  const g = groupMyRequests([
    row(1, "Approved", "2027-02-01"),
    row(2, "Pending", "2027-03-01"),
    row(3, "Approved", "2027-01-10"),
    row(4, "Declined", "2026-11-01"),
    row(5, "Declined", "2026-12-01"),
    row(6, "Cancelled", "2027-04-01"),
  ])
  assert.deepEqual(g.pending.map((r) => r.id), [2])
  assert.deepEqual(g.approved.map((r) => r.id), [3, 1])
  assert.deepEqual(g.declined.map((r) => r.id), [5, 4])
})

test("approval queue never contains the viewer's own requests", () => {
  const rows = [
    { id: 1, requesterUserId: "cosmin" },
    { id: 2, requesterUserId: "jake" },
    { id: 3, requesterUserId: null },
  ]
  assert.deepEqual(excludeOwnRequests(rows, "cosmin").map((r) => r.id), [2, 3])
})

test("apprentices in hours, everyone else in days", () => {
  assert.equal(entitlementUnit(true), "hours")
  assert.equal(entitlementUnit(false), "days")
})

test("nav, /me and /people link to /my-holidays", () => {
  const nav = readFileSync("lib/nav.ts", "utf8")
  assert.match(nav, /MY_HOLIDAYS_HREF, label: MY_HOLIDAYS_LABEL/)
  assert.doesNotMatch(nav, /href: "\/team#holiday"/)
  assert.match(readFileSync("app/me/page.tsx", "utf8"), /<PersonalTimeCards/)
  assert.match(readFileSync("components/personal-time-cards.tsx", "utf8"), /MY_HOLIDAYS_HREF/)
  assert.match(readFileSync("app/people/[id]/page.tsx", "utf8"), /href: "\/my-holidays", label: "My holidays"/)
})

test("holiday actions refresh the personal area and send no new email kinds", () => {
  const actions = readFileSync("app/team/actions.ts", "utf8")
  assert.match(actions, /revalidatePath\("\/my-holidays"\)/)
  const page = readFileSync("app/my-holidays/page.tsx", "utf8")
  assert.doesNotMatch(page, /sendEmail|resend/i)
})

import { holidayYearLabel, spansLeaveYears, ONE_YEAR_AT_A_TIME_ERROR } from "../lib/my-holidays-shared"
import { leaveYearOf } from "../lib/holiday-shared"

test("holiday year is the calendar year for everyone and runs to 31 December", () => {
  assert.equal(holidayYearLabel(2026), "2026 holiday year — runs 1 January to 31 December 2026")
  assert.equal(leaveYearOf("2026-12-31"), 2026)
  assert.equal(leaveYearOf("2027-01-01"), 2027)
})

test("a booking may not cross 31 December into the next holiday year", () => {
  assert.equal(spansLeaveYears("2026-12-28", "2027-01-04"), true)
  assert.equal(spansLeaveYears("2026-12-28", "2026-12-31"), false)
  assert.equal(spansLeaveYears("2027-01-02", "2027-01-08"), false)
  assert.match(ONE_YEAR_AT_A_TIME_ERROR, /resets on 1 January/)
})

test("requestHoliday and changeHoliday both apply the one-year rule to every person", async () => {
  const { readFileSync } = await import("node:fs")
  const src = readFileSync(new URL("../app/team/actions.ts", import.meta.url), "utf8")
  assert.equal(src.match(/spansLeaveYears\((start, end|newStart, newEnd)\)/g)?.length, 2)
})
