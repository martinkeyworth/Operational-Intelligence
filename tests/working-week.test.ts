import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { payWeekWorkingStatus, workingWeekStatus, type WorkingWeekDay } from "@/lib/working-week-shared"
import { canConfirmPaySide, type PayScope } from "@/lib/pay-oversight-shared"

const shift = { start: "09:00", end: "17:00" }
const TODAY = "2026-12-31" // Thu — last working day of w/e Sat 2 Jan 2027

// Jake Wright, w/e Sat 2 Jan 2027: 16h worked, Fri 1 Jan + Sat 2 Jan day off.
const jakeWeek = (fri: string, sat: string): WorkingWeekDay[] => [
  { date: "2026-12-27", kind: "off" },
  { date: "2026-12-28", kind: "off" },
  { date: "2026-12-29", kind: "worked", rotaShift: shift },
  { date: "2026-12-30", kind: "worked", rotaShift: shift },
  { date: "2026-12-31", kind: "off" },
  { date: "2027-01-01", kind: fri, rotaShift: fri === "worked" ? shift : null },
  { date: "2027-01-02", kind: sat, rotaShift: sat === "worked" ? shift : null },
]

const person = { userId: "jake", managerUserId: "cosmin", scope: { kind: "included", reason: "Apprentice (employed)" } as PayScope }

test("(a) blocked when a future day still has rota'd working time, naming the day", () => {
  const s = workingWeekStatus(jakeWeek("off", "worked"), TODAY)
  assert.equal(s.complete, false)
  assert.deepEqual(s.unaccounted, [{ date: "2027-01-02", reason: "future-rota-hours" }])
  assert.match(s.message ?? "", /Sat 2 Jan still has rota'd hours with no outcome recorded/)
})

test("(a) a day with no outcome is named and blocks", () => {
  const s = workingWeekStatus(jakeWeek("off", ""), TODAY)
  assert.equal(s.complete, false)
  assert.match(s.message ?? "", /Sat 2 Jan has no outcome recorded/)
})

test("(b) Jake w/e 2 Jan 2027: Fri + Sat day off, 16h worked → complete on Thu 31 Dec", () => {
  const s = workingWeekStatus(jakeWeek("off", "off"), TODAY)
  assert.equal(s.complete, true)
  assert.equal(s.message, null)
  assert.equal(payWeekWorkingStatus("2027-01-02", jakeWeek("off", "off"), TODAY).complete, true)
})

test("(b) holiday / sickness on a future day also counts as accounted", () => {
  assert.equal(workingWeekStatus(jakeWeek("holiday", "sickness"), TODAY).complete, true)
})

test("no hours sheet: unlocks only once the week is wholly past", () => {
  assert.equal(payWeekWorkingStatus("2027-01-02", null, TODAY).complete, false)
  assert.equal(payWeekWorkingStatus("2026-12-26", null, TODAY).complete, true)
})

test("(c) manager side unlocks on the same test; individual stays separate", () => {
  const ready = payWeekWorkingStatus("2027-01-02", jakeWeek("off", "off"), TODAY)
  const week = { finished: ready.complete, notReadyReason: ready.message, gross: 128, paid: 128 }
  assert.deepEqual(canConfirmPaySide("cosmin", "manager", person, week), { ok: true })
  assert.deepEqual(canConfirmPaySide("jake", "individual", person, week), { ok: true })
  // Nobody confirms on another's behalf.
  assert.equal(canConfirmPaySide("cosmin", "individual", person, week).ok, false)
  assert.equal(canConfirmPaySide("jake", "manager", person, week).ok, false)

  const blocked = payWeekWorkingStatus("2027-01-02", jakeWeek("off", "worked"), TODAY)
  const bWeek = { finished: blocked.complete, notReadyReason: blocked.message, gross: 128, paid: 128 }
  const r = canConfirmPaySide("cosmin", "manager", person, bWeek)
  assert.equal(r.ok, false)
  assert.match((r as { reason: string }).reason, /Sat 2 Jan/)
})

test("old calendar-week gates are gone from weekly confirmation flows", () => {
  const editor = readFileSync("components/hours-editor.tsx", "utf8")
  assert.doesNotMatch(editor, /once the week has finished/)
  const hours = readFileSync("app/team/hours/actions.ts", "utf8")
  assert.doesNotMatch(hours, /weekEnding > today/)
  assert.match(hours, /workingWeekStatus/)
  const decl = readFileSync("app/team/hr-actions.ts", "utf8")
  assert.doesNotMatch(decl, /once the week has finished/)
  const payConfirm = readFileSync("app/team/pay-confirm/page.tsx", "utf8")
  assert.doesNotMatch(payConfirm, /week < londonToday\(\)/)
})
