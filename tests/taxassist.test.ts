import { test, describe } from "node:test"
import assert from "node:assert/strict"
import {
  TAXASSIST_RECIPIENT,
  approvalBlock,
  approve,
  auditFor,
  buildSnapshot,
  contentHashOf,
  decide,
  emailDraft,
  employmentOn,
  followingPayWeek,
  isScheduledSlot,
  payWeekEnding,
  planGeneration,
  reconcile,
  sendDecision,
  supersede,
  type PersonInput,
  type Run,
  type RunInputs,
  type Viewer,
} from "../lib/taxassist/run-shared"

const HR: Viewer = { id: "u-hr", name: "Luke Dilly", isHr: true }
const NON_HR: Viewer = { id: "u-mgr", name: "Rossco", isHr: false }
const NOW = new Date("2026-12-19T00:00:00Z")
const WEEK = payWeekEnding("2026-12-26") // Sun 20 Dec - Sat 26 Dec 2026 (includes 25 Dec)
const CLEAN_WEEK = payWeekEnding("2027-01-16") // Sun 10 Jan - Sat 16 Jan 2027

// Jake-like rota: Tue/Thu/Fri 3h, Sat 7h (paid minutes after breaks) = 16h.
function rota(week: typeof WEEK, mins: (number | null)[] = [0, 0, 180, 0, 180, 180, 420]) {
  return Object.fromEntries(week.dates.map((d, i) => [d, mins[i]]))
}

function employed(week = CLEAN_WEEK, over: Partial<PersonInput> = {}): PersonInput {
  return {
    barberId: 17,
    name: "Test Apprentice",
    siteName: "Soresby",
    active: true,
    isApprentice: true,
    apprenticeStartDate: "2026-10-20",
    dateOfBirth: "2009-01-01",
    leavingDate: null,
    employment: [{ value: "employed", effectiveFrom: "2026-10-20" }],
    payBasis: [{ value: { kind: "hourly", rate: 8 }, effectiveFrom: "2026-10-20" }],
    payRates: [{ hourlyRate: 8, contractedHours: 16, effectiveFrom: "2026-10-20" }],
    rotaMins: rota(week),
    holidays: [],
    sickness: [],
    grossNewestFirst: [128, 128, 128, 128, 104, 104, 104, 104],
    workedNewestFirst: [{ pay: 128, hours: 16 }],
    ...over,
  }
}

const selfEmployed: PersonInput = {
  ...employed(),
  barberId: 5,
  name: "Profit Split Barber",
  isApprentice: false,
  employment: [],
  payBasis: [{ value: { kind: "profit-split", pct: 50 }, effectiveFrom: "2026-06-06" }],
  payRates: [],
}
const unknownActive: PersonInput = { ...selfEmployed, barberId: 10, name: "Unknown Status", payBasis: [{ value: { kind: "hourly", rate: 7.55 }, effectiveFrom: "2025-05-03" }], employment: [{ value: "employed", effectiveFrom: "2025-05-03" }, { value: null, effectiveFrom: "2025-11-08" }] }
const leftInactive: PersonInput = { ...unknownActive, barberId: 19, name: "Former Apprentice", active: false }

const SSP_RULES = [
  { effectiveFrom: "2026-04-06", weeklyRate: "123.25", awePercent: 80, waitingDays: 0, lowerEarningsLimit: null, maxWeeks: 28, aweWeeks: 8, createdAt: "2026-12-15T00:00:00Z" },
]
const MIN = [{ band: "apprentice", hourlyRate: "8.00", effectiveFrom: "2026-04-01", createdAt: "2026-04-01T00:00:00Z" }]

function inputs(people: PersonInput[], week = CLEAN_WEEK): RunInputs {
  return { week, people, sspRules: SSP_RULES, minimumRates: MIN }
}

function freshRun(people: PersonInput[] = [employed()], week = CLEAN_WEEK): Run {
  const plan = planGeneration({ existing: [], snapshot: buildSnapshot(inputs(people, week)), mode: "scheduled", actor: { id: null, name: "System" }, now: NOW })
  assert.equal(plan.action, "create")
  return (plan as Extract<typeof plan, { action: "create" }>).run
}

describe("schedule: Saturday 00:00 UTC, following Sun-Sat week", () => {
  test("Saturday 19 Dec 2026 00:00 UTC generates Sun 20 - Sat 26 Dec", () => {
    assert.equal(isScheduledSlot(NOW), true)
    const w = followingPayWeek(NOW)
    assert.equal(w.weekStart, "2026-12-20")
    assert.equal(w.weekEnd, "2026-12-26")
    assert.equal(w.dates.length, 7)
  })
  test("BST: Sat 20 Jun 2026 00:00 UTC (01:00 BST) is the slot; Fri 23:30 UTC (Sat 00:30 BST) is not", () => {
    assert.equal(isScheduledSlot(new Date("2026-06-20T00:00:00Z")), true)
    assert.equal(isScheduledSlot(new Date("2026-06-19T23:30:00Z")), false)
    assert.equal(isScheduledSlot(new Date("2026-06-20T01:00:00Z")), false)
    const w = followingPayWeek(new Date("2026-06-20T00:00:00Z"))
    assert.deepEqual([w.weekStart, w.weekEnd], ["2026-06-21", "2026-06-27"])
    // 23:30 UTC Friday is still Friday in UTC: the week after is the one ending Sat 27 Jun too,
    // but generation never runs then because the slot check fails.
    assert.equal(followingPayWeek(new Date("2026-06-19T23:30:00Z")).weekEnd, "2026-06-27")
  })
  test("clock-change Saturdays (28 Mar / 24 Oct 2026) still resolve by UTC date", () => {
    assert.equal(followingPayWeek(new Date("2026-03-28T00:00:00Z")).weekStart, "2026-03-29")
    assert.equal(followingPayWeek(new Date("2026-10-24T00:00:00Z")).weekEnd, "2026-10-31")
  })
})

describe("employed-only inclusion", () => {
  test("self-employed, unknown and inactive staff are excluded with reasons", () => {
    const s = buildSnapshot(inputs([employed(), selfEmployed, unknownActive, leftInactive]))
    assert.deepEqual(s.lines.map((l) => l.barberId), [17])
    const reasons = Object.fromEntries(s.exclusions.map((e) => [e.barberId, e.reason]))
    assert.match(reasons[5], /Self-employed/)
    assert.match(reasons[10], /not recorded/)
    assert.match(reasons[19], /Not active/)
    assert.deepEqual(s.headcount, { considered: 4, included: 1, excluded: 3 })
    // Active with unknown status is a material exception; inactive leaver is not.
    assert.ok(s.exceptions.some((e) => e.barberId === 10 && e.code === "employment-unknown" && e.severity === "material"))
    assert.ok(!s.exceptions.some((e) => e.barberId === 19))
  })
  test("employment changes mid-week: only employed days count", () => {
    const p = employed(CLEAN_WEEK, { employment: [{ value: "employed", effectiveFrom: "2026-10-20" }, { value: "self-employed", effectiveFrom: "2027-01-15" }] })
    assert.equal(employmentOn(p, "2027-01-14"), "employed")
    assert.equal(employmentOn(p, "2027-01-15"), "self-employed")
    const line = buildSnapshot(inputs([p])).lines[0]
    assert.equal(line.days.filter((d) => d.category === "not-employed").length, 2)
    assert.equal(line.workedHours, 6) // Tue + Thu only
  })
})

describe("rota, holiday, sickness / SSP and no double count", () => {
  test("plain rostered week: 16h at £8 = £128", () => {
    const s = buildSnapshot(inputs([employed()]))
    const l = s.lines[0]
    assert.equal(l.workedHours, 16)
    assert.equal(l.workedPay, 128)
    assert.equal(l.gross, 128)
    assert.equal(s.exceptions.filter((e) => e.severity === "material").length, 0)
    assert.ok(reconcile(s).every((c) => c.status === "pass"))
  })
  test("approved holiday on a rostered day pays holiday hours, not worked", () => {
    const l = buildSnapshot(inputs([employed(CLEAN_WEEK, { holidays: [{ leaveId: 1, start: "2027-01-16", end: "2027-01-16", status: "Approved" }] })])).lines[0]
    assert.equal(l.workedHours, 9)
    assert.equal(l.holidayHours, 7)
    assert.equal(l.holidayPay, 56) // average hourly £8 x 7h
    assert.equal(l.gross, 128)
  })
  test("sick on a rostered day: SSP from the existing rule, not also worked or holiday", () => {
    const p = employed(CLEAN_WEEK, {
      sickness: [{ leaveId: 2, start: "2027-01-14", end: "2027-01-14", confirmed: true }],
      holidays: [{ leaveId: 3, start: "2027-01-14", end: "2027-01-14", status: "Approved" }],
    })
    const s = buildSnapshot(inputs([p]))
    const l = s.lines[0]
    const day = l.days.find((d) => d.date === "2027-01-14")!
    assert.equal(day.category, "sick")
    assert.equal(day.workedHours + day.holidayHours, 0)
    assert.equal(l.holidayHours, 0)
    assert.equal(l.workedHours, 13)
    assert.equal(l.sspDays, 1)
    // Lower of £123.25 and 80% of AWE (£116 -> £92.80)/wk over 4 qualifying days = £23.20.
    assert.equal(l.ssp, 23.2)
    assert.equal(l.gross, 127.2)
    assert.ok(s.exceptions.some((e) => e.code === "overlap-holiday-sickness"))
    assert.equal(reconcile(s).find((c) => c.key === "no-double-count")!.status, "pass")
    assert.equal(reconcile(s).find((c) => c.key === "rota-vs-paid")!.status, "pass")
  })
  test("unconfirmed sickness: SSP £0 and a material exception", () => {
    const p = employed(CLEAN_WEEK, { sickness: [{ leaveId: 2, start: "2027-01-12", end: "2027-01-12", confirmed: false }] })
    const s = buildSnapshot(inputs([p]))
    assert.equal(s.lines[0].ssp, 0)
    assert.ok(s.exceptions.some((e) => e.code === "sickness-unconfirmed" && e.severity === "material"))
  })
  test("sick on a non-rostered day is not qualifying", () => {
    const p = employed(CLEAN_WEEK, { sickness: [{ leaveId: 2, start: "2027-01-11", end: "2027-01-11", confirmed: true }] })
    const l = buildSnapshot(inputs([p])).lines[0]
    assert.equal(l.sspDays, 0)
    assert.equal(l.ssp, 0)
    assert.equal(l.workedHours, 16)
  })
})

describe("missing data becomes exceptions, never guesses", () => {
  test("no rate, no contracted hours, no rota, no SSP rule", () => {
    const p = employed(CLEAN_WEEK, {
      payRates: [],
      payBasis: [],
      rotaMins: Object.fromEntries(CLEAN_WEEK.dates.map((d) => [d, null])),
      sickness: [{ leaveId: 9, start: "2027-01-12", end: "2027-01-12", confirmed: true }],
    })
    const s = buildSnapshot({ ...inputs([p]), sspRules: [] })
    const codes = s.exceptions.map((e) => e.code)
    for (const c of ["missing-rate", "missing-contracted-hours", "missing-rota", "sick-no-rota"]) assert.ok(codes.includes(c), c)
    assert.equal(s.lines[0].gross, 0)
    assert.equal(reconcile(s).find((c) => c.key === "missing-data")!.status, "fail")
  })
  test("rostered on Christmas Day is flagged for HR, not assumed", () => {
    const s = buildSnapshot(inputs([employed(WEEK)], WEEK))
    assert.ok(s.exceptions.some((e) => e.code === "rostered-recognised-holiday" && e.message.includes("2026-12-25")))
  })
  test("below minimum wage is material", () => {
    const p = employed(CLEAN_WEEK, { payRates: [{ hourlyRate: 7, contractedHours: 16, effectiveFrom: "2026-10-20" }] })
    assert.ok(buildSnapshot(inputs([p])).exceptions.some((e) => e.code === "below-minimum-wage"))
  })
  test("duplicate input row is caught", () => {
    const s = buildSnapshot(inputs([employed(), employed()]))
    assert.equal(s.lines.length, 1)
    assert.ok(s.exceptions.some((e) => e.code === "duplicate-person"))
  })
})

describe("idempotent generation and versioning", () => {
  test("scheduled retries reuse the existing version", () => {
    const v1 = freshRun()
    const again = planGeneration({ existing: [v1], snapshot: v1.snapshot, mode: "scheduled", actor: { id: null, name: "System" }, now: NOW })
    assert.equal(again.action, "reuse")
    const changed = buildSnapshot(inputs([employed(CLEAN_WEEK, { holidays: [{ leaveId: 1, start: "2027-01-16", end: "2027-01-16", status: "Approved" }] })]))
    assert.equal(planGeneration({ existing: [v1], snapshot: changed, mode: "scheduled", actor: { id: null, name: "System" }, now: NOW }).action, "reuse")
  })
  test("Generate now reuses when unchanged; regenerate always makes v2 and supersedes v1", () => {
    const v1 = freshRun()
    assert.equal(planGeneration({ existing: [v1], snapshot: v1.snapshot, mode: "generate", actor: HR, now: NOW }).action, "reuse")
    const plan = planGeneration({ existing: [v1], snapshot: v1.snapshot, mode: "regenerate", actor: HR, now: NOW })
    assert.equal(plan.action, "create")
    if (plan.action !== "create") return
    assert.equal(plan.run.version, 2)
    assert.equal(plan.run.idempotencyKey, "taxassist:2027-01-16:v2")
    assert.equal(plan.run.status, "pending_hr")
    assert.deepEqual(plan.supersede, [1])
  })
  test("sent week cannot be regenerated", () => {
    const v1 = { ...freshRun(), status: "sent" as const }
    assert.equal(planGeneration({ existing: [v1], snapshot: v1.snapshot, mode: "regenerate", actor: HR, now: NOW }).action, "blocked")
  })
})

describe("HR approval gate and immutable snapshot", () => {
  test("non-HR cannot approve; stale hash is refused", () => {
    const r = freshRun()
    assert.match(approvalBlock(r, NON_HR, { expectedHash: r.contentHash })!, /Only HR/)
    assert.match(approvalBlock(r, HR, { expectedHash: "stale" })!, /changed/)
    assert.equal(approvalBlock(r, HR, { expectedHash: r.contentHash }), null)
  })
  test("material exceptions block approval unless an override reason is given", () => {
    const r = freshRun([employed(WEEK)], WEEK) // Christmas Day rostered
    assert.match(approvalBlock(r, HR, { expectedHash: r.contentHash })!, /material/)
    assert.match(approvalBlock(r, HR, { expectedHash: r.contentHash, overrideReason: "ok" })!, /at least/)
    const a = approve(r, HR, { expectedHash: r.contentHash, notes: "", overrideReason: "Shop closed 25 Dec, confirmed unpaid by Martin", now: NOW })
    assert.equal(a.status, "approved")
    assert.ok(a.decision?.override && a.decision.override.materialExceptions > 0)
  })
  test("approved snapshot is unchanged; a change makes a new version needing fresh approval", () => {
    const r = freshRun()
    const a = approve(r, HR, { expectedHash: r.contentHash, notes: "Checked", now: NOW })
    assert.equal(contentHashOf(a.snapshot), r.contentHash)
    assert.throws(() => approve(a, HR, { expectedHash: a.contentHash, notes: "", now: NOW }), /only a version pending/)
    const plan = planGeneration({ existing: [a], snapshot: buildSnapshot(inputs([employed()]), [{ barberId: 17, amount: 10, reason: "Bonus for cover", addedBy: "Luke" }]), mode: "generate", actor: HR, now: NOW, trigger: "edit" })
    assert.equal(plan.action, "create")
    if (plan.action !== "create") return
    assert.equal(plan.run.status, "pending_hr")
    assert.deepEqual(plan.supersede, [1])
    const old = supersede(a, 2)
    assert.equal(old.status, "superseded")
    assert.equal(contentHashOf(old.snapshot), a.contentHash)
    assert.equal(plan.run.snapshot.totals.gross, 138)
  })
  test("reject / request changes need HR and a note", () => {
    const r = freshRun()
    assert.throws(() => decide(r, NON_HR, "rejected", "Wrong hours", NOW), /Only HR/)
    assert.throws(() => decide(r, HR, "rejected", "", NOW), /note/)
    assert.equal(decide(r, HR, "changes_requested", "Rota is wrong for Friday", NOW).status, "changes_requested")
  })
})

describe("sending stays OFF", () => {
  test("blocked before approval and for non-HR", () => {
    const r = freshRun()
    assert.equal(sendDecision(r, NON_HR, { vercelEnv: "production", sendFlag: "1" }).stage, "role")
    assert.equal(sendDecision(r, HR, { vercelEnv: "production", sendFlag: "1" }).stage, "status")
  })
  test("still OFF in preview after approval, and in production in this release", () => {
    const r = freshRun()
    const a = approve(r, HR, { expectedHash: r.contentHash, notes: "", now: NOW })
    const preview = sendDecision(a, HR, { vercelEnv: "preview", sendFlag: "1" })
    assert.equal(preview.allowed, false)
    assert.equal(preview.stage, "preview")
    assert.equal(sendDecision(a, HR, { vercelEnv: "production", sendFlag: undefined }).stage, "flag")
    assert.equal(sendDecision(a, HR, { vercelEnv: "production", sendFlag: "1" }).allowed, false)
  })
  test("email draft goes to TaxAssist Oldham with minimal data", () => {
    const r = freshRun()
    const d = emailDraft(r)
    assert.equal(d.to, TAXASSIST_RECIPIENT)
    assert.equal(d.to, "payroll.oldham@taxassist.co.uk")
    assert.match(d.subject, /Sun 10 Jan 2027 to Sat 16 Jan 2027 \(v1\)/)
    assert.match(d.csv, /^payroll_ref,employee/)
    assert.match(d.csv, /TOTAL/)
    assert.doesNotMatch(d.csv + d.text, /2009-01-01|national insurance|sort code|account/i)
  })
})

describe("audit and reconciliation", () => {
  test("audit records carry actor, week, version, recipient and totals", () => {
    const r = freshRun()
    const e = auditFor("send-blocked", r, HR, NOW, "blocked", { reason: "preview" })
    assert.equal(e.entity, "taxassist-run")
    assert.equal(e.entityId, "taxassist:2027-01-16:v1")
    assert.equal(e.actor.name, "Luke Dilly")
    assert.equal(e.detail.recipient, TAXASSIST_RECIPIENT)
    assert.equal(e.detail.version, 1)
    assert.equal(e.detail.totals.gross, 128)
    assert.equal(e.detail.weekStart, "2027-01-10")
  })
  test("tampered totals fail the cross-foot check", () => {
    const s = buildSnapshot(inputs([employed()]))
    const bad = { ...s, totals: { ...s.totals, gross: s.totals.gross + 1 } }
    assert.equal(reconcile(bad).find((c) => c.key === "totals-crossfoot")!.status, "fail")
    const badLine = { ...s, lines: [{ ...s.lines[0], gross: 1 }] }
    assert.equal(reconcile(badLine).find((c) => c.key === "line-crossfoot")!.status, "fail")
    const badHead = { ...s, headcount: { considered: 5, included: 1, excluded: 0 } }
    assert.equal(reconcile(badHead).find((c) => c.key === "headcount")!.status, "fail")
  })
})
