import { test } from "node:test"
import assert from "node:assert/strict"
import {
  composeEvidence,
  inForce,
  recordedLater,
  validateHistoryEntry,
  type HistoryContext,
  type HistoryInput,
  type HistoryRow,
} from "../lib/people/history-editor-shared"

const HR = { id: "luke", isCompany: true, isOwner: false, isHrLead: true } as HistoryContext["actor"]
const BARBER = { id: "jake", isCompany: true, isOwner: false } as HistoryContext["actor"]

const ctx = (over: Partial<HistoryContext> = {}): HistoryContext => ({
  today: "2026-12-23",
  actor: HR,
  targetUserId: null,
  options: { siteIds: [1, 2, 3, 4], managerIds: ["cosmin", "luke"] },
  live: { role: "Senior Barber", siteId: 1, managerId: null },
  ...over,
})

const input = (over: Partial<HistoryInput> = {}): HistoryInput => ({
  barberId: 28,
  attr: "role",
  value: "Apprentice",
  effectiveFrom: "2019-01-01",
  dateEvidenced: false,
  basis: "statement",
  evidence: "Martin, 23 Dec 2026",
  reason: "Historical record for NMW",
  ...over,
})

const row = (over: Partial<HistoryRow>): HistoryRow => ({
  id: 1,
  attr: "role",
  value: "Senior Barber",
  effectiveFrom: "2021-04-01",
  dateEvidenced: false,
  evidence: "Statement (no document): Martin, 23 Dec 2026",
  reason: "x",
  actorUserId: "martin-instruction",
  actorName: "Recorded on Martin's instruction",
  recordedAt: "2026-12-23T10:00:00.000Z",
  ...over,
})

test("HR can record a past fact that sits before a later entry", () => {
  assert.equal(validateHistoryEntry([row({})], input(), ctx()), null)
})

test("non-HR users are refused", () => {
  assert.match(validateHistoryEntry([], input(), ctx({ actor: BARBER }))!, /Only HR leads/)
})

test("HR can't record history on their own record", () => {
  assert.match(validateHistoryEntry([row({})], input(), ctx({ targetUserId: "luke" }))!, /own record/)
})

test("today and future dates are refused", () => {
  assert.match(validateHistoryEntry([row({})], input({ effectiveFrom: "2026-12-23" }), ctx())!, /past dates only/)
  assert.match(validateHistoryEntry([row({})], input({ effectiveFrom: "2027-01-01" }), ctx())!, /past dates only/)
})

test("an existing entry on the same date is never overwritten", () => {
  assert.match(validateHistoryEntry([row({})], input({ effectiveFrom: "2021-04-01" }), ctx())!, /can't be overwritten/)
})

test("an entry that would change today's value is refused", () => {
  // No later role row, and the value differs from the live record -> would change today.
  assert.match(validateHistoryEntry([], input(), ctx())!, /in force today/)
})

test("an entry that becomes current but matches the live value is allowed", () => {
  assert.equal(validateHistoryEntry([], input({ value: "Senior Barber" }), ctx()), null)
})

test("employment periods: record the end first, then the start", () => {
  const end = input({ attr: "employmentType", value: "__none__", effectiveFrom: "2024-06-01" })
  assert.equal(validateHistoryEntry([], end, ctx()), null)
  const endRow = row({ id: 5, attr: "employmentType", value: null, effectiveFrom: "2024-06-01" })
  const start = input({ attr: "employmentType", value: "employed", effectiveFrom: "2021-04-01" })
  assert.equal(validateHistoryEntry([endRow], start, ctx()), null)
  assert.match(validateHistoryEntry([], start, ctx())!, /in force today/)
})

test("evidence basis, evidence text and reason are required", () => {
  assert.match(validateHistoryEntry([row({})], input({ basis: "" }), ctx())!, /evidence basis/)
  assert.match(validateHistoryEntry([row({})], input({ evidence: "x" }), ctx())!, /evidence is/)
  assert.match(validateHistoryEntry([row({})], input({ reason: "no" }), ctx())!, /reason/)
})

test("values are checked against known options", () => {
  assert.match(validateHistoryEntry([row({})], input({ value: "Wizard" }), ctx())!, /Unknown role/)
  assert.match(validateHistoryEntry([], input({ attr: "siteId", value: "9" }), ctx())!, /Unknown site/)
  assert.match(validateHistoryEntry([], input({ attr: "role", value: "__none__" }), ctx())!, /needs a value/)
  assert.match(validateHistoryEntry([], input({ attr: "weeklyHours", value: "16.1" }), ctx())!, /quarter hours/)
})

test("a statement is stored as a statement, never as a contract", () => {
  assert.equal(composeEvidence("statement", " Martin, 23 Dec 2026 "), "Statement (no document): Martin, 23 Dec 2026")
})

test("inForce and recordedLater", () => {
  const rows = [row({ id: 1, effectiveFrom: "2019-01-01", value: "Apprentice" }), row({ id: 2 })]
  assert.equal(inForce(rows, "role", "2020-06-01")?.value, "Apprentice")
  assert.equal(inForce(rows, "role", "2026-12-23")?.value, "Senior Barber")
  assert.equal(inForce(rows, "role", "2018-01-01"), null)
  assert.equal(recordedLater(rows[0]), true)
})
