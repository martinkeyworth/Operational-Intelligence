import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  canRaisePayQuery,
  payQueryActionSpec,
  payQueryFlags,
  payQueryHref,
  payQuerySummary,
  querySidesFor,
  targetValid,
  validatePayQuery,
  validateResolution,
  type PayQuery,
} from "../lib/pay-query-shared"
import { ageOf, OUTSTANDING_DAYS, CEO_ESCALATION_DAYS } from "../lib/routing/ageing-shared"
import { declarationsMeasure } from "../lib/one-to-one-measures-shared"

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8")

const q = (over: Partial<PayQuery> = {}): PayQuery => ({
  id: 1,
  barberId: 17,
  weekEnding: "2026-12-19",
  payslipId: null,
  periodLabel: "Week ending 2026-12-19",
  side: "manager",
  reasonCode: "hours",
  details: "",
  raisedByUserId: "u-cosmin",
  raisedByName: "Cosmin",
  raisedAt: "2026-12-21T10:00:00.000Z",
  status: "open",
  actionId: 9,
  resolvedAt: null,
  resolvedByName: null,
  resolutionOutcome: null,
  resolutionNote: null,
  ...over,
})

test("dispute creation: validation, person + pay week recorded in the insert", () => {
  assert.equal(validatePayQuery({ reasonCode: "nope", details: "" }).ok, false)
  assert.equal(validatePayQuery({ reasonCode: "other", details: "  " }).ok, false)
  assert.deepEqual(validatePayQuery({ reasonCode: "hours", details: " 13h not 16h " }), {
    ok: true,
    value: { reasonCode: "hours", details: "13h not 16h" },
  })
  assert.equal(targetValid({ kind: "week", barberId: 17, weekEnding: "2026-12-19" }), true)
  assert.equal(targetValid({ kind: "week", barberId: 0, weekEnding: "2026-12-19" }), false)
  assert.equal(targetValid({ kind: "week", barberId: 17, weekEnding: "19/12/2026" }), false)
  const src = read("lib/pay-query.ts")
  assert.match(src, /insert into pay_queries \(barber_id, week_ending, payslip_id/)
  const sqlFile = read("scripts/pay-queries.sql")
  assert.match(sqlFile, /barber_id\s+integer not null/i)
  assert.match(sqlFile, /week_ending/)
})

test("disputes are manager / CEO / HR only — the person paid never gets a control", () => {
  const who = { personUserId: "u-jake", managerUserId: "u-cosmin" }
  const v = (userId: string, isCeo = false, isHr = false) => ({ userId, isCeo, isHr })
  // Barber: nothing, on any screen, even if they hold HR/CEO flags.
  for (const kind of ["week", "payslip"] as const) {
    assert.deepEqual(querySidesFor(v("u-jake"), who, kind), [])
    assert.equal(canRaisePayQuery(v("u-jake"), "leadership", who, kind).ok, false)
    assert.equal(canRaisePayQuery(v("u-jake"), "manager", who, kind).ok, false)
    assert.deepEqual(querySidesFor(v("u-jake", true, true), who, kind), [])
  }
  // Manager for that pay.
  assert.deepEqual(querySidesFor(v("u-cosmin"), who, "week"), ["manager"])
  assert.deepEqual(querySidesFor(v("u-cosmin"), who, "payslip"), ["manager"])
  // CEO on both screens.
  assert.deepEqual(querySidesFor(v("u-martin", true), who, "week"), ["leadership"])
  assert.deepEqual(querySidesFor(v("u-martin", true), who, "payslip"), ["leadership"])
  // HR viewer on the payslip view only.
  assert.deepEqual(querySidesFor(v("u-luke", false, true), who, "payslip"), ["leadership"])
  assert.deepEqual(querySidesFor(v("u-luke", false, true), who, "week"), [])
  // Anyone else: nothing; a forged manager side is refused.
  assert.deepEqual(querySidesFor(v("u-ravi"), who, "payslip"), [])
  assert.equal(canRaisePayQuery(v("u-luke"), "manager", who, "week").ok, false)
  // Stored sides are manager / leadership only.
  assert.match(read("scripts/pay-queries.sql"), /side in \('manager', 'leadership'\)/)
  assert.doesNotMatch(read("app/pay-queries/actions.ts"), /"individual"/)
})

test("HR action: HR area, due the day raised, RAID at 5 days, escalation at 10", () => {
  const target = { kind: "week" as const, barberId: 17, weekEnding: "2026-12-19" }
  const spec = payQueryActionSpec({
    id: 42,
    personName: "Jake Wright",
    target,
    side: "manager",
    raisedByName: "Cosmin",
    reasonCode: "hours",
    details: "13h not 16h",
    raisedOn: "2027-01-02",
  })
  assert.equal(spec.key, "pay-query:42")
  assert.equal(spec.functionArea, "HR")
  assert.equal(spec.dueDate, "2027-01-02")
  assert.equal(spec.raidOn, "2027-01-07")
  assert.equal(spec.escalateOn, "2027-01-12")
  assert.equal(OUTSTANDING_DAYS, 5)
  assert.equal(CEO_ESCALATION_DAYS, 10)
  assert.match(spec.description, /Done when:/)
  assert.match(spec.description, /confirmation is unchanged/)
  assert.equal(spec.href, payQueryHref(target))
  // Standard ageing applied to that due date gives the same stages.
  const item = { dueDate: spec.dueDate, createdAt: spec.dueDate } as Parameters<typeof ageOf>[0]
  assert.equal(ageOf(item, "2027-01-06")?.stage, 0)
  assert.equal(ageOf(item, spec.raidOn)?.stage, 1)
  assert.equal(ageOf(item, spec.escalateOn)?.stage, 2)
  // Action is owned by HR (Luke) with Cosmin as co-owner.
  const src = read("lib/pay-query.ts")
  assert.match(src, /insert into actions/)
  assert.match(src, /'HR'|functionArea/)
})

test("Flags & disputes raised counts open pay queries; resolved stop counting as open", () => {
  const day = (iso: string) => iso.slice(0, 10)
  const flags = payQueryFlags(
    [q(), q({ id: 2, status: "resolved", resolvedAt: "2026-12-23T09:00:00.000Z", resolutionOutcome: "no-change" })],
    day,
  )
  const m = declarationsMeasure(flags, ["2026-12-12", "2026-12-19", "2026-12-26"], null)
  assert.equal(m.key, "declarations")
  assert.ok(m.extra?.some((e) => e.startsWith("Disputes: 2 (1 open)")), JSON.stringify(m.extra))
  assert.match(m.running ?? "", /1 open/)
  const none = declarationsMeasure([], ["2026-12-26"], null)
  assert.ok(none.extra?.some((e) => e.startsWith("Disputes: 0 (0 open)")))
  assert.match(read("lib/one-to-one-measures.ts"), /payQueryFlags\(await loadPayQueriesForBarber\(barberId\)/)
})

test("payslip shows the query count/status", () => {
  assert.equal(payQuerySummary([]), "No pay queries")
  assert.equal(payQuerySummary([q()]), "1 open pay query")
  assert.equal(payQuerySummary([q(), q({ id: 2, status: "resolved" })]), "1 open pay query · 1 resolved")
  assert.equal(payQuerySummary([q({ status: "resolved" })]), "1 pay query — all resolved")
  const page = read("app/payslips/[id]/page.tsx")
  assert.match(page, /<PayQueryPanel/)
  assert.match(page, /loadPayQueriesFor\(slipTarget\)/)
  assert.match(read("components/pay/pay-query-panel.tsx"), /payQuerySummary/)
  assert.match(read("app/team/pay-confirm/page.tsx"), /<PayQueryPanel/)
})

test("querying leaves the pay confirmation state untouched", () => {
  const src = read("lib/pay-query.ts") + read("app/pay-queries/actions.ts")
  const writes = /(insert\s+into|update|delete\s+from)\s+"?(pay_week_confirmations|payslip_confirmations|confirmation_attestations)/i
  assert.doesNotMatch(src, writes)
  assert.doesNotMatch(src, /recordPaySide|confirmPayslip/)
  assert.match(read("lib/pay-query.ts"), /confirmationStateChanged: false/)
})

test("HR resolution needs an outcome and a note", () => {
  assert.equal(validateResolution({ outcome: "x", note: "done" }).ok, false)
  assert.equal(validateResolution({ outcome: "corrected", note: " " }).ok, false)
  assert.deepEqual(validateResolution({ outcome: "corrected", note: "Paid £24" }), {
    ok: true,
    value: { outcome: "corrected", note: "Paid £24" },
  })
  const actions = read("app/pay-queries/actions.ts")
  assert.match(actions, /isHrUser/)
})

test("contract page no longer dead-ends at 'tell HR'", () => {
  const card = read("components/nmw/standing-confirmations-card.tsx")
  assert.doesNotMatch(card, /tell HR instead of confirming/)
  assert.match(card, /tell your manager/)
  // Barber view has no dispute control.
  assert.doesNotMatch(card, /Query this pay|payQueryHref/)
  assert.doesNotMatch(read("app/team/page.tsx"), /payQueryHref|pay-queries/)
})
