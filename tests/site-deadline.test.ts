import { test } from "node:test"
import assert from "node:assert/strict"
import {
  confirmationDeadlineFor,
  deadlineRuleSummary,
  isPastAllSiteDeadlines,
  isPastSiteDeadline,
  regularDeadlineLabel,
} from "@/lib/site-closures-shared"
import { SITE_HOURS, siteHoursFor } from "@/lib/site-hours-shared"

// Week ending Sat 9 Jan 2027 has no closures. London is on GMT in January, so
// UTC instants equal London wall-clock.
const WEEK = "2027-01-09"
const at = (iso: string) => new Date(`${iso}Z`)

test("Saturday-open site (Soresby): deadline is Saturday close 17:00 + 2h = 19:00", () => {
  const d = confirmationDeadlineFor(1, WEEK)
  assert.equal(d.deadlineDate, "2027-01-09")
  assert.equal(d.time, "19:00")
  assert.equal(d.basis, "hours")
  assert.equal(d.closureWeek, false)
  assert.equal(isPastSiteDeadline(1, WEEK, at("2027-01-09T18:59:00")), false)
  assert.equal(isPastSiteDeadline(1, WEEK, at("2027-01-09T19:00:00")), true)
})

test("Woodseats (closed Sun/Mon, open Sat) also falls due Saturday 19:00", () => {
  const d = confirmationDeadlineFor(3, WEEK)
  assert.equal(d.deadlineDate, "2027-01-09")
  assert.equal(d.time, "19:00")
  assert.equal(regularDeadlineLabel(3), "Sat 19:00")
})

test("Saturday-closed site (Academy): deadline is Friday close 20:00 + 2h = 22:00", () => {
  const d = confirmationDeadlineFor(4, WEEK)
  assert.equal(d.scheduledDate, "2027-01-08")
  assert.equal(d.deadlineDate, "2027-01-08")
  assert.equal(d.time, "22:00")
  assert.equal(d.closureWeek, false)
  assert.equal(regularDeadlineLabel(4), "Fri 22:00")
  assert.equal(isPastSiteDeadline(4, WEEK, at("2027-01-08T21:59:00")), false)
  assert.equal(isPastSiteDeadline(4, WEEK, at("2027-01-08T22:00:00")), true)
})

test("Cavendish placeholder keeps the flat Saturday 18:00 deadline (no hours held)", () => {
  assert.equal(siteHoursFor(2), null)
  assert.equal(SITE_HOURS[2], undefined)
  const d = confirmationDeadlineFor(2, WEEK)
  assert.equal(d.basis, "placeholder")
  assert.equal(d.deadlineDate, "2027-01-09")
  assert.equal(d.time, "18:00")
  assert.equal(isPastSiteDeadline(2, WEEK, at("2027-01-09T17:59:00")), false)
  assert.equal(isPastSiteDeadline(2, WEEK, at("2027-01-09T18:00:00")), true)
})

test("seeded hours match the brief exactly", () => {
  const s = SITE_HOURS[1].days
  assert.deepEqual(s[0], { open: "10:00", close: "16:00" })
  assert.deepEqual(s[4], { open: "10:00", close: "19:00" })
  assert.deepEqual(s[6], { open: "09:00", close: "17:00" })
  const w = SITE_HOURS[3].days
  assert.equal(w[0], null)
  assert.equal(w[1], null)
  assert.deepEqual(w[2], { open: "10:00", close: "18:00" })
  const a = SITE_HOURS[4].days
  assert.equal(a[6], null)
  assert.deepEqual(a[5], { open: "10:00", close: "20:00" })
  assert.deepEqual(a[0], { open: "10:00", close: "16:00" })
})

test("a week is complete only when every site's deadline has passed", () => {
  const ids = [1, 2, 3, 4]
  assert.equal(isPastAllSiteDeadlines(ids, WEEK, at("2027-01-09T18:30:00")), false)
  assert.equal(isPastAllSiteDeadlines(ids, WEEK, at("2027-01-09T19:00:00")), true)
})

test("closure on the deadline day moves the deadline to the next open day", () => {
  // W/e 26 Dec 2026: shops closed 24-28 Dec. Soresby next opens Tue 29 Dec
  // (closes 18:00 → 20:00); Academy (Fri 25 Dec) next opens Tue 29 Dec too.
  const s = confirmationDeadlineFor(1, "2026-12-26")
  assert.equal(s.deadlineDate, "2026-12-29")
  assert.equal(s.time, "20:00")
  assert.equal(s.closureWeek, true)
  const a = confirmationDeadlineFor(4, "2026-12-26")
  assert.equal(a.scheduledDate, "2026-12-25")
  assert.equal(a.deadlineDate, "2026-12-29")
  assert.equal(a.time, "22:00")
})

test("user-facing wording lists each site's real deadline", () => {
  assert.equal(
    deadlineRuleSummary(),
    "Soresby Sat 19:00 · Woodseats Sat 19:00 · Academy Fri 22:00 · Cavendish Sat 18:00",
  )
})
