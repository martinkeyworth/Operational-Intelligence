import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { CPD_CADENCE, planCpdChase } from "../lib/cpd-chase-shared"

const crons: { path: string; schedule: string }[] = JSON.parse(readFileSync("vercel.json", "utf8")).crons

const londonHour = (d: Date) =>
  Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hour12: false }).format(d))

test("cpd-chase is scheduled at 07:00 and 08:00 UTC only (08:00 UK across GMT/BST)", () => {
  const schedules = crons.filter((c) => c.path === "/api/cron/team?step=cpd-chase").map((c) => c.schedule).sort()
  assert.deepEqual(schedules, ["0 7 * * *", "0 8 * * *"])
})

test("exactly one of the two UTC slots is 08:00 in London, in winter and summer", () => {
  for (const day of ["2026-12-22", "2027-07-01"]) {
    const hits = [7, 8].filter((h) => londonHour(new Date(`${day}T0${h}:00:00Z`)) === 8)
    assert.equal(hits.length, 1, day)
  }
})

test("approved cadence unchanged", () => {
  assert.deepEqual(CPD_CADENCE, {
    reviewPeriod: "calendar-month",
    reviewGraceDays: 7,
    actorRechaseDays: 7,
    escalateAfterDays: 7,
    escalationRechaseDays: 7,
  })
})

test("first chase at 21 Dec 19:20Z: no repeat until 29 Dec 08:00 UK, then re-chase + escalation", () => {
  const first = new Date("2026-12-21T19:20:00Z")
  const h = { firstActorChaseAt: first, lastActorChaseAt: first, lastEscalationAt: null }
  for (let d = 22; d <= 28; d++) assert.deepEqual(planCpdChase(h, new Date(`2026-12-${d}T08:00:00Z`)), [], `${d} Dec`)
  assert.deepEqual(planCpdChase(h, new Date("2026-12-29T08:00:00Z")), ["actor", "escalation"])
})
