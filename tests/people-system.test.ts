import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { fixtureData, FIXTURE_TODAY, DEMO_PERIOD } from "../lib/people/fixtures"
import { applyTransition, stateAsOf, validateTransition } from "../lib/people/lifecycle-shared"
import { applyAttrChange, snapshotAsOf, validateAttrChange, valueAsOf } from "../lib/people/history-shared"
import { buildPersonView, directReportsAsOf, viewLevel } from "../lib/people/access-shared"
import { handleExportGet, handlePeopleList, handlePersonGet } from "../lib/people/api-shared"
import { activationBlockFor, buildChecklist, onboardingExceptions, validateOverride } from "../lib/people/onboarding-shared"
import {
  approveInstruction,
  buildInstruction,
  holidayPosition,
  instructionApprovalBlock,
  routeSegments,
  selfEmployedBlock,
  taxAssistDraft,
  taxAssistSendBlock,
} from "../lib/people/payroll-shared"
import { reconcileInstruction } from "../lib/people/reconcile-shared"
import { confirmPayslip, confirmationState, managerForPeriod, requirementFor } from "../lib/people/confirm-shared"
import { computeKpis } from "../lib/people/kpi-shared"
import {
  clawbackDue,
  hygieneFindings,
  postOnce,
  proposeCorrection,
  referralApprovalBlock,
  referralCreateBlock,
  referralEligibility,
  revocationPlan,
  ruleApprovalBlock,
  ruleEditBlock,
  ruleInForce,
} from "../lib/people/guards-shared"
import type { PeopleData, Viewer } from "../lib/people/types"
import { round2 } from "../lib/people/types"

const T = FIXTURE_TODAY
const HR: Viewer = { personId: "P-MARTIN", isHr: true }
const ROSSCO: Viewer = { personId: "P-ROSSCO", isHr: false }
const COSMIN_MGR: Viewer = { personId: "P-COSMIN", isHr: false }
const AVA: Viewer = { personId: "P-AVA", isHr: false }
const LELAND: Viewer = { personId: "P-LELAND", isHr: false, accountSuspended: true }
const instr = (d: PeopleData) => buildInstruction(d, DEMO_PERIOD.start, DEMO_PERIOD.end, DEMO_PERIOD.label)

describe("1. lifecycle", () => {
  test("valid path, no skipping, reason/date/actor required", () => {
    const d = fixtureData()
    const base = { personId: "P-DAN", effectiveDate: "2026-12-17", reason: "Offer agreed", actorId: "P-MARTIN" }
    assert.equal(validateTransition(d.lifecycle, { ...base, to: "offer" }, { today: T, actorIsHr: true }), null)
    assert.match(validateTransition(d.lifecycle, { ...base, to: "active" }, { today: T, actorIsHr: true })!, /Can't go from Candidate to Active/)
    assert.match(validateTransition(d.lifecycle, { ...base, to: "offer", reason: "x" }, { today: T, actorIsHr: true })!, /reason/)
    assert.match(validateTransition(d.lifecycle, { ...base, to: "offer", effectiveDate: "2026-13-01" }, { today: T, actorIsHr: true })!, /valid effective date/)
    assert.match(validateTransition(d.lifecycle, { ...base, to: "offer", actorId: "" }, { today: T, actorIsHr: true })!, /required/)
    assert.match(validateTransition(d.lifecycle, { ...base, to: "offer" }, { today: T, actorIsHr: false })!, /Only HR/)
  })
  test("backdated overlap rejected", () => {
    const d = fixtureData()
    const r = validateTransition(d.lifecycle, { personId: "P-EVE", to: "onboarding", effectiveDate: "2026-12-05", reason: "Accepted offer", actorId: "P-MARTIN" }, { today: T, actorIsHr: true })
    assert.match(r!, /overlaps/)
  })
  test("suspended → active reinstatement allowed; leaver → active not", () => {
    const d = fixtureData()
    assert.equal(validateTransition(d.lifecycle, { personId: "P-LELAND", to: "active", effectiveDate: T, reason: "Review complete", actorId: "P-MARTIN" }, { today: T, actorIsHr: true }), null)
    assert.match(validateTransition(d.lifecycle, { personId: "P-FINN", to: "active", effectiveDate: T, reason: "Came back", actorId: "P-MARTIN" }, { today: T, actorIsHr: true })!, /Leaver to Active/)
  })
  test("rehire is a new episode on the same person, audited", () => {
    const d = fixtureData()
    const before = d.people.length
    const r = applyTransition(d.lifecycle, { personId: "P-IVY", to: "candidate", effectiveDate: T, reason: "Reapplied", actorId: "P-MARTIN" }, "L-new", `${T}T10:00:00Z`)
    assert.equal(r.newEpisode, true)
    assert.equal(r.event.episode, 2)
    assert.equal(d.people.length, before)
    assert.equal(r.audit.before, "alumni")
    assert.equal(r.audit.after, "candidate")
    assert.equal(stateAsOf(d.lifecycle, "P-GUS", T)!.episode, 2)
    assert.equal(stateAsOf(d.lifecycle, "P-GUS", "2025-01-01")!.episode, 1)
  })
  test("activation blocked by onboarding gate inside the lifecycle guard", () => {
    const d = fixtureData()
    const block = activationBlockFor(d, "P-CARA", "2026-12-21")
    assert.match(block!, /Contract signed/)
    assert.equal(validateTransition(d.lifecycle, { personId: "P-CARA", to: "active", effectiveDate: "2026-12-21", reason: "Start", actorId: "P-MARTIN" }, { today: T, actorIsHr: true, activationBlock: block }), block)
  })
})

describe("2. access — server-side", () => {
  const d = fixtureData()
  test("HR sees everyone with every field", () => {
    const r = handlePeopleList(d, HR, T, T)
    assert.equal(r.status, 200)
    if (r.status === 200) assert.equal(r.body.length, d.people.length)
    const v = handlePersonGet(d, HR, "P-AVA", T, T)
    assert.equal(v.status, 200)
    if (v.status === 200) {
      assert.ok(v.body.sensitive && v.body.current.payBasis)
      assert.equal(v.body.rtw?.documentRef, "SYN-DOC-AVA-001")
      assert.equal(v.body.absences.find((a) => a.kind === "sick")?.reason, "Migraine (synthetic)")
    }
  })
  test("manager: current direct reports only, need-to-see fields only", () => {
    assert.deepEqual(directReportsAsOf(d, "P-ROSSCO", T).sort(), ["P-CARA", "P-LELAND"])
    const v = handlePersonGet(d, ROSSCO, "P-CARA", T, T)
    assert.equal(v.status, 200)
    if (v.status === 200) {
      assert.equal(v.body.level, "manager")
      assert.equal(v.body.current.payBasis, undefined)
      assert.equal(v.body.sensitive, undefined)
      assert.equal(v.body.contact, undefined)
      assert.deepEqual(Object.keys(v.body.rtw!).sort(), ["evidenceStatus", "recheckOn"])
      assert.ok(v.body.timeline.every((t) => t.kind !== "change" || t.attr !== "payBasis"))
    }
    const leland = handlePersonGet(d, ROSSCO, "P-LELAND", T, T)
    if (leland.status === 200) {
      assert.ok(leland.body.absences.every((a) => !("reason" in a)))
      assert.ok(!JSON.stringify(leland.body).includes("rate"))
    }
  })
  test("manager scope ends on transfer and on leaving; other managers' people are 403", () => {
    assert.equal(handlePersonGet(d, ROSSCO, "P-HANA", T, T).status, 403) // transferred to Cosmin 1 Dec
    assert.equal(handlePersonGet(d, ROSSCO, "P-FINN", T, T).status, 403) // left 30 Nov
    assert.equal(handlePersonGet(d, ROSSCO, "P-AVA", T, T).status, 403) // Cosmin's
    // An as-of view for an earlier date never reopens a transferred person.
    assert.equal(handlePersonGet(d, ROSSCO, "P-HANA", "2026-11-15", T).status, 403)
    assert.ok(directReportsAsOf(d, "P-ROSSCO", "2026-11-15").includes("P-HANA"))
  })
  test("staff: own record only", () => {
    assert.equal(handlePersonGet(d, AVA, "P-AVA", T, T).status, 200)
    assert.equal(handlePersonGet(d, AVA, "P-HANA", T, T).status, 403)
    const list = handlePeopleList(d, AVA, T, T)
    if (list.status === 200) assert.deepEqual(list.body.map((p) => p.id), ["P-AVA"])
  })
  test("suspended login, no session, bad input", () => {
    assert.equal(handlePersonGet(d, LELAND, "P-LELAND", T, T).status, 403)
    assert.equal(handlePersonGet(d, null, "P-AVA", T, T).status, 401)
    assert.equal(handlePersonGet(d, HR, "P-NOPE", T, T).status, 404)
    assert.equal(handlePersonGet(d, HR, "P-AVA", "yesterday", T).status, 400)
  })
  test("payroll export is HR only", () => {
    assert.equal(handleExportGet(d, ROSSCO, DEMO_PERIOD.start, DEMO_PERIOD.end, "x").status, 403)
    assert.equal(handleExportGet(d, AVA, DEMO_PERIOD.start, DEMO_PERIOD.end, "x").status, 403)
    assert.equal(handleExportGet(d, HR, DEMO_PERIOD.start, DEMO_PERIOD.end, "x").status, 200)
  })
})

describe("3. effective-dated history — Leland pattern", () => {
  const d = fixtureData()
  test("current view", () => {
    const s = snapshotAsOf(d.changes, "P-LELAND", T)
    assert.equal(s.employmentType, "self-employed")
    assert.equal(s.siteId, 2)
    assert.equal(s.managerId, "P-ROSSCO")
    assert.equal(s.role, "Barber")
    assert.deepEqual(s.payBasis, { kind: "profit-split", pct: 40 })
    assert.equal(stateAsOf(d.lifecycle, "P-LELAND", T)!.state, "suspended")
  })
  test("as-of views on each side of every change date", () => {
    const at = (date: string) => snapshotAsOf(d.changes, "P-LELAND", date)
    assert.deepEqual(at("2026-03-31").payBasis, { kind: "hourly", rate: 7.55 })
    assert.deepEqual(at("2026-04-01").payBasis, { kind: "hourly", rate: 8 })
    assert.equal(at("2026-06-27").role, "Apprentice")
    assert.equal(at("2026-06-28").role, "Barber")
    assert.equal(at("2026-07-04").employmentType, "employed")
    assert.equal(at("2026-07-05").employmentType, "self-employed")
    assert.equal(at("2026-07-11").siteId, 1)
    assert.equal(at("2026-07-12").siteId, 2)
    assert.equal(at("2026-07-18").managerId, "P-COSMIN")
    assert.equal(at("2026-07-19").managerId, "P-ROSSCO")
    assert.equal(at("2025-01-01").role, null)
  })
  test("manager scope moved from Cosmin to Rossco on 19 Jul", () => {
    assert.ok(directReportsAsOf(d, "P-COSMIN", "2026-07-18").includes("P-LELAND"))
    assert.ok(!directReportsAsOf(d, "P-COSMIN", "2026-07-19").includes("P-LELAND"))
    assert.ok(directReportsAsOf(d, "P-ROSSCO", "2026-07-19").includes("P-LELAND"))
    assert.equal(viewLevel(d, COSMIN_MGR, "P-LELAND", T), null)
  })
  test("audit history: before/after, reason, actor, in order", () => {
    const v = buildPersonView(d, "P-LELAND", "hr", T)
    const mgr = v.timeline.filter((t) => t.kind === "change" && t.attr === "managerId")
    assert.equal(mgr.length, 2)
    const latest = mgr[0]
    assert.ok(latest.kind === "change" && latest.before === "P-COSMIN" && latest.after === "P-ROSSCO" && latest.reason.length > 4)
  })
  test("append-only: no edit-in-place, no overlap, no change inside approved payroll", () => {
    const base = { personId: "P-LELAND", attr: "siteId" as const, value: 3, reason: "Moved site", changedBy: "P-MARTIN" }
    assert.match(validateAttrChange(d.changes, { ...base, effectiveFrom: "2026-07-12" }, { today: T, actorIsHr: true })!, /append-only/)
    assert.match(validateAttrChange(d.changes, { ...base, effectiveFrom: "2026-07-01" }, { today: T, actorIsHr: true })!, /append-only/)
    assert.match(validateAttrChange(d.changes, { ...base, effectiveFrom: "2026-12-20" }, { today: T, actorIsHr: true, lockedThrough: "2026-12-31" })!, /Payroll is already approved/)
    assert.match(validateAttrChange(d.changes, { ...base, effectiveFrom: "2026-12-20" }, { today: T, actorIsHr: false })!, /Only HR/)
    assert.match(validateAttrChange(d.changes, { ...base, value: 2, effectiveFrom: "2026-12-20" }, { today: T, actorIsHr: true })!, /already that value/)
    assert.equal(validateAttrChange(d.changes, { ...base, effectiveFrom: "2026-12-20" }, { today: T, actorIsHr: true }), null)
    const r = applyAttrChange(d.changes, { ...base, effectiveFrom: "2026-12-20" }, "C-new", `${T}T10:00:00Z`)
    assert.equal(r.changes.length, d.changes.length + 1)
    assert.equal(valueAsOf(r.changes, "P-LELAND", "siteId", "2026-12-19"), 2)
    assert.equal(valueAsOf(r.changes, "P-LELAND", "siteId", "2026-12-20"), 3)
    assert.deepEqual([r.audit.before, r.audit.after, r.audit.actorId], [2, 3, "P-MARTIN"])
  })
  test("pay basis validated", () => {
    const r = validateAttrChange(d.changes, { personId: "P-AVA", attr: "payBasis", value: { kind: "hourly", rate: 0 }, effectiveFrom: "2026-12-20", reason: "Rate change", changedBy: "P-MARTIN" }, { today: T, actorIsHr: true })
    assert.match(r!, /above £0/)
  })
})

describe("4. onboarding", () => {
  test("checklist generated with owners and due dates", () => {
    const c = buildChecklist("P-X", 1, "2027-01-04", { hrId: "P-MARTIN", managerId: "P-ROSSCO" })
    assert.deepEqual(c.map((t) => t.key), ["contract-issued", "contract-signed", "rtw-check", "probation-start", "probation-review", "probation-end"])
    assert.equal(c.find((t) => t.key === "contract-issued")!.dueDate, "2026-12-28")
    assert.equal(c.find((t) => t.key === "probation-review")!.ownerId, "P-ROSSCO")
    assert.ok(c.filter((t) => t.mandatory).every((t) => t.ownerId === "P-MARTIN"))
  })
  test("mandatory gaps block activation; audited override with reason unblocks", () => {
    const d = fixtureData()
    assert.ok(activationBlockFor(d, "P-CARA", "2026-12-21"))
    assert.equal(activationBlockFor(d, "P-GUS", "2026-12-14"), null)
    assert.match(validateOverride({ reason: "ok", byId: "P-MARTIN" }, true)!, /override reason/)
    assert.match(validateOverride({ reason: "Starts shadowing only, contract signing booked", byId: "P-ROSSCO" }, false)!, /Only HR/)
    d.overrides.push({ personId: "P-CARA", episode: 1, byId: "P-MARTIN", reason: "Shadowing only until contract signed Monday", at: `${T}T10:00:00Z` })
    assert.equal(activationBlockFor(d, "P-CARA", "2026-12-21"), null)
  })
  test("expiring RTW and overdue probation tasks surface as exceptions", () => {
    const d = fixtureData()
    const ex = onboardingExceptions(d, T)
    assert.ok(ex.some((e) => e.personId === "P-AVA" && e.kind === "rtw-expiring"))
    const later = onboardingExceptions(d, "2027-01-11")
    assert.ok(later.some((e) => e.personId === "P-AVA" && e.kind === "rtw-expired"))
    assert.ok(later.some((e) => e.personId === "P-AVA" && e.kind === "rtw-recheck-due"))
  })
  test("managers never see RTW document contents", () => {
    const d = fixtureData()
    const v = buildPersonView(d, "P-CARA", "manager", T)
    assert.equal(v.rtw?.documentRef, undefined)
    assert.equal(v.rtw?.type, undefined)
  })
})

describe("5. employed route → payroll instruction", () => {
  test("built from rota, holiday, sickness/SSP with locked rule versions", () => {
    const d = fixtureData()
    const i = instr(d)
    const ava = i.lines.find((l) => l.personId === "P-AVA")!
    assert.deepEqual([ava.hours, ava.basicPay, ava.holidayHours, ava.holidayPay, ava.sickDays, ava.ssp, ava.gross], [16, 128, 8, 64, 1, 30.81, 222.81])
    assert.deepEqual(ava.ruleVersionIds, ["nmw-apprentice-v2", "ssp-v2"])
    assert.equal(i.lines.find((l) => l.personId === "P-HANA")!.gross, 508.4)
    assert.equal(i.totals.gross, 934.57)
    assert.equal(i.status, "draft")
  })
  test("unapproved hours and sub-minimum rates block approval", () => {
    const d = fixtureData()
    d.rota.find((r) => r.personId === "P-HANA" && r.date === "2026-12-09")!.approved = false
    const i = instr(d)
    assert.match(i.lines.find((l) => l.personId === "P-HANA")!.blockers[0], /not approved/)
    assert.match(instructionApprovalBlock(i, HR)!, /Resolve 1 blocked/)
    const d2 = fixtureData()
    d2.changes.push({ id: "x", personId: "P-HANA", attr: "payBasis", value: { kind: "hourly", rate: 10 }, effectiveFrom: "2026-12-01", reason: "test", changedBy: "P-MARTIN", changedAt: "" })
    assert.match(instr(d2).lines.find((l) => l.personId === "P-HANA")!.blockers[0], /below the minimum wage/)
  })
  test("HR approval gate; approval records who, when, hash; same content → same key", () => {
    const d = fixtureData()
    const i = instr(d)
    assert.match(instructionApprovalBlock(i, ROSSCO)!, /Only HR/)
    const ok = approveInstruction(i, HR, `${T}T11:00:00Z`)
    assert.deepEqual([ok.status, ok.approvedBy, ok.approvedAt], ["approved", "P-MARTIN", `${T}T11:00:00Z`])
    assert.equal(ok.contentHash, instr(fixtureData()).contentHash)
    assert.equal(ok.idempotencyKey, "payroll-instruction:2026-12-06:2026-12-12")
    assert.throws(() => approveInstruction(ok, HR, T), /Already approved/)
  })
  test("approval is invalidated if the content changes", () => {
    const d = fixtureData()
    const i = instr(d)
    d.instructions.push({ ...i, status: "approved", approvedBy: "P-MARTIN", approvedAt: "t" })
    assert.equal(instr(d).status, "approved")
    d.rota.find((r) => r.personId === "P-HANA" && r.date === "2026-12-11")!.workedHours = 7
    assert.equal(instr(d).status, "draft")
  })
  test("holiday accrual, taken and balance (employed)", () => {
    const d = fixtureData()
    const h = holidayPosition(d, "P-HANA", T)
    assert.equal(h.kind, "employed")
    if (h.kind === "employed") {
      assert.equal(h.entitlementHours, 224)
      assert.ok(h.accruedHours > 200 && h.accruedHours < 224)
      assert.equal(h.balanceHours, h.accruedHours - h.takenHours)
    }
  })
})

describe("5b. TaxAssist export + draft — no send", () => {
  test("CSV and draft contain the instruction; send is impossible", () => {
    const d = fixtureData()
    const i = approveInstruction(instr(d), HR, `${T}T11:00:00Z`)
    const draft = taxAssistDraft(i)
    assert.equal(draft.sendEnabled, false)
    assert.ok(draft.attachmentCsv.includes("P-AVA,Ava (synthetic),16,128,8,64,1,30.81,222.81"))
    assert.ok(draft.attachmentCsv.trim().endsWith("934.57"))
    assert.match(draft.body, /Approved by HR \(P-MARTIN\)/)
    assert.equal(taxAssistDraft(i).idempotencyKey, draft.idempotencyKey)
    // Every combination still refuses to send.
    for (const env of [{ vercelEnv: "preview", flag: "1" }, { vercelEnv: "production", flag: undefined }, { vercelEnv: "production", flag: "1" }])
      assert.ok(taxAssistSendBlock(i, env, i.contentHash).length > 0)
    assert.match(taxAssistSendBlock(instr(d), { vercelEnv: "production", flag: "1" }, null), /Not approved/)
    assert.match(taxAssistSendBlock(i, { vercelEnv: "production", flag: "1" }, "stale"), /changed after approval/)
  })
  test("draft of an unapproved instruction says so", () => {
    assert.match(taxAssistDraft(instr(fixtureData())).body, /NOT YET APPROVED/)
  })
})

describe("5c. payslip reconciliation", () => {
  test("material unexplained variance blocks completion; explanation unblocks", () => {
    const d = fixtureData()
    const i = instr(d)
    const r = reconcileInstruction(i, d.payslips, {})
    const ava = r.rows.find((x) => x.personId === "P-AVA")!
    assert.equal(ava.status, "blocked")
    assert.deepEqual(ava.variances.map((v) => [v.field, v.diff]), [["gross", 12]])
    assert.match(r.block!, /unexplained material variance/)
    assert.equal(r.varianceValue, 12)
    const ok = reconcileInstruction(i, d.payslips, { [`PS-AVA-${DEMO_PERIOD.end}:gross`]: "Back-pay for November tips agreed with TaxAssist" })
    assert.equal(ok.rows.find((x) => x.personId === "P-AVA")!.status, "explained")
    assert.equal(ok.block, null)
  })
  test("within tolerance is not material; net is checked against gross − deductions; missing payslips block", () => {
    const d = fixtureData()
    const hana = d.payslips.find((p) => p.id === `PS-HANA-${DEMO_PERIOD.end}`)!
    hana.gross = 508.9
    hana.net = 460.0
    const r = reconcileInstruction(instr(d), d.payslips, {})
    const row = r.rows.find((x) => x.personId === "P-HANA")!
    assert.equal(row.variances.find((v) => v.field === "gross")!.material, false)
    assert.equal(row.variances.find((v) => v.field === "net")!.diff, -0.7)
    const d2 = fixtureData()
    d2.payslips = d2.payslips.filter((p) => p.id !== `PS-BEN-${DEMO_PERIOD.end}`)
    assert.match(reconcileInstruction(instr(d2), d2.payslips, {}).block!, /1 payslip\(s\) not returned/)
  })
  test("deductions reconciled: negative or above gross is a material variance", () => {
    const d = fixtureData()
    const hana = d.payslips.find((p) => p.id === `PS-HANA-${DEMO_PERIOD.end}`)!
    const clean = reconcileInstruction(instr(d), d.payslips, {}).rows.find((x) => x.personId === "P-HANA")!
    assert.equal(clean.variances.some((v) => v.field === "deductions"), false)
    hana.deductions = 600
    hana.net = round2(hana.gross - 600)
    const over = reconcileInstruction(instr(d), d.payslips, {}).rows.find((x) => x.personId === "P-HANA")!
    const v = over.variances.find((x) => x.field === "deductions")!
    assert.equal(v.material, true)
    assert.equal(over.status, "blocked")
    hana.deductions = -5
    hana.net = round2(hana.gross + 5)
    const neg = reconcileInstruction(instr(d), d.payslips, {}).rows.find((x) => x.personId === "P-HANA")!
    assert.equal(neg.variances.find((x) => x.field === "deductions")!.material, true)
  })
})

describe("5d. dual confirmation — routed by the manager in force for that period", () => {
  test("Leland pattern: Cosmin for all 21 employed payslips; individual unable (suspended)", () => {
    const d = fixtureData()
    const slips = d.payslips.filter((p) => p.personId === "P-LELAND")
    assert.equal(slips.length, 21)
    for (const p of slips) {
      assert.equal(managerForPeriod(d, "P-LELAND", p.periodEnd), "P-COSMIN")
      const req = requirementFor(d, p)
      assert.equal(req.kind, "required")
      if (req.kind === "required") {
        assert.deepEqual(req.manager, { kind: "assigned", personId: "P-COSMIN" })
        assert.equal(req.individual.kind, "unable")
      }
      assert.deepEqual(confirmationState(d, p), { manager: "pending", individual: "unable" })
    }
  })
  test("Leland pattern: today's manager (Rossco) can't confirm; nobody fills the individual side", () => {
    const d = fixtureData()
    const p = d.payslips.find((x) => x.personId === "P-LELAND")!
    const ctx = { today: T, varianceBlocked: () => false, newId: "CF-n" }
    const base = { payslipId: p.id, personId: p.personId, periodEnd: p.periodEnd }
    assert.equal(confirmPayslip(d, { ...base, side: "manager", confirmerId: "P-ROSSCO" }, ctx).ok, false)
    for (const who of ["P-COSMIN", "P-MARTIN", "P-LELAND", "P-ROSSCO"]) {
      const r = confirmPayslip(d, { ...base, side: "individual", confirmerId: who }, ctx)
      assert.equal(r.ok, false)
      if (!r.ok) assert.match(r.error, /unable to confirm/)
    }
    const mgr = confirmPayslip(d, { ...base, side: "manager", confirmerId: "P-COSMIN" }, ctx)
    assert.equal(mgr.ok, true)
    if (mgr.ok) d.confirmations.push(mgr.confirmation)
    assert.deepEqual(confirmationState(d, p), { manager: "confirmed", individual: "unable" })
  })
  test("Hana: the week before her transfer routes to Rossco, this week to Cosmin", () => {
    const d = fixtureData()
    const before = d.payslips.find((p) => p.id === "PS-HANA-2026-11-28")!
    const now = d.payslips.find((p) => p.id === `PS-HANA-${DEMO_PERIOD.end}`)!
    const r1 = requirementFor(d, before)
    const r2 = requirementFor(d, now)
    assert.ok(r1.kind === "required" && r1.manager.kind === "assigned" && r1.manager.personId === "P-ROSSCO")
    assert.ok(r2.kind === "required" && r2.manager.kind === "assigned" && r2.manager.personId === "P-COSMIN")
  })
  test("impossible confirmations rejected; retries idempotent", () => {
    const d = fixtureData()
    const recon = reconcileInstruction(instr(d), d.payslips, {})
    const blocked = (id: string) => recon.rows.some((r) => r.payslipId === id && r.status === "blocked")
    const ctx = { today: T, varianceBlocked: blocked, newId: "CF-n" }
    const hana = { payslipId: `PS-HANA-${DEMO_PERIOD.end}`, personId: "P-HANA", periodEnd: DEMO_PERIOD.end }
    const err = (r: ReturnType<typeof confirmPayslip>) => (r.ok ? "" : r.error)
    assert.match(err(confirmPayslip(d, { ...hana, payslipId: "PS-NOPE", side: "individual", confirmerId: "P-HANA" }, ctx)), /doesn't exist/)
    assert.match(err(confirmPayslip(d, { ...hana, personId: "P-BEN", side: "manager", confirmerId: "P-COSMIN" }, ctx)), /different person/)
    assert.match(err(confirmPayslip(d, { ...hana, periodEnd: "2026-12-05", side: "manager", confirmerId: "P-COSMIN" }, ctx)), /different person or period/)
    assert.match(err(confirmPayslip(d, { ...hana, side: "manager", confirmerId: "P-HANA" }, ctx)), /own payslip/)
    assert.match(err(confirmPayslip(d, { ...hana, side: "manager", confirmerId: "P-ROSSCO" }, ctx)), /manager in force/)
    // Ava: unexplained variance blocks both sides.
    const ava = { payslipId: `PS-AVA-${DEMO_PERIOD.end}`, personId: "P-AVA", periodEnd: DEMO_PERIOD.end }
    assert.match(err(confirmPayslip(d, { ...ava, side: "individual", confirmerId: "P-AVA" }, ctx)), /material variance/)
    // Already confirmed: same confirmer → idempotent; different → closed.
    const again = confirmPayslip(d, { ...hana, side: "individual", confirmerId: "P-HANA" }, ctx)
    assert.ok(again.ok && again.idempotent && again.confirmation.id === "CF1")
    assert.match(err(confirmPayslip(d, { ...hana, side: "individual", confirmerId: "P-COSMIN" }, ctx)), /already confirmed/)
    // Future period.
    d.payslips.push({ ...d.payslips.find((p) => p.id === hana.payslipId)!, id: "PS-FUT", periodStart: "2026-12-20", periodEnd: "2026-12-26", payDate: "2026-12-29" })
    assert.match(err(confirmPayslip(d, { payslipId: "PS-FUT", personId: "P-HANA", periodEnd: "2026-12-26", side: "individual", confirmerId: "P-HANA" }, ctx)), /future/)
    // Duplicate payslip for the same person + period.
    d.payslips.push({ ...d.payslips.find((p) => p.id === hana.payslipId)!, id: "PS-DUP" })
    assert.match(err(confirmPayslip(d, { ...hana, side: "manager", confirmerId: "P-COSMIN" }, ctx)), /more than one payslip/)
  })
  test("mixed period: Ben's employed days still need confirming", () => {
    const d = fixtureData()
    const p = d.payslips.find((x) => x.id === `PS-BEN-${DEMO_PERIOD.end}`)!
    const req = requirementFor(d, p)
    assert.ok(req.kind === "required" && req.manager.kind === "assigned" && req.manager.personId === "P-LUKE")
  })
  test("one person can't fill both sides", () => {
    const d = fixtureData()
    const p = d.payslips.find((x) => x.id === `PS-BEN-${DEMO_PERIOD.end}`)!
    d.confirmations = []
    const r = confirmPayslip(d, { payslipId: p.id, personId: "P-BEN", periodEnd: p.periodEnd, side: "individual", confirmerId: "P-LUKE" }, { today: T, varianceBlocked: () => false, newId: "x" })
    assert.ok(!r.ok && /One person can't confirm both sides/.test(r.error))
  })
  test("closed payslip rejected", () => {
    const d = fixtureData()
    const p = d.payslips.find((x) => x.personId === "P-AVA" && x.closed)!
    const r = confirmPayslip(d, { payslipId: p.id, personId: "P-AVA", periodEnd: p.periodEnd, side: "individual", confirmerId: "P-AVA" }, { today: T, varianceBlocked: () => false, newId: "x" })
    assert.ok(!r.ok && /closed/.test(r.error))
  })
})

describe("6. self-employed route", () => {
  const d = fixtureData()
  test("mid-period change splits routing by effective date", () => {
    assert.deepEqual(routeSegments(d, "P-BEN", DEMO_PERIOD.start, DEMO_PERIOD.end), [
      { from: "2026-12-06", to: "2026-12-08", route: "payroll" },
      { from: "2026-12-09", to: "2026-12-12", route: "profit-split" },
    ])
    const ben = instr(d).lines.find((l) => l.personId === "P-BEN")!
    assert.deepEqual([ben.employedDays, ben.hours, ben.ssp, ben.sickDays], [3, 16, 0, 0])
  })
  test("no SSP, holiday, payroll or payslip confirmation for self-employed dates", () => {
    assert.match(selfEmployedBlock(d, "P-BEN", "2026-12-10", "SSP")!, /self-employed/)
    assert.equal(selfEmployedBlock(d, "P-BEN", "2026-12-08", "SSP"), null)
    assert.equal(holidayPosition(d, "P-BEN", T).kind, "not-applicable")
    assert.equal(holidayPosition(d, "P-LELAND", T).kind, "not-applicable")
    assert.ok(!instr(d).personIds.includes("P-LELAND"))
    const se = { ...d.payslips.find((p) => p.personId === "P-BEN")!, id: "PS-SE", periodStart: "2026-12-13", periodEnd: "2026-12-14", payDate: "2026-12-15" }
    d.payslips.push(se)
    assert.equal(requirementFor(d, se).kind, "not-applicable")
    const r = confirmPayslip(d, { payslipId: "PS-SE", personId: "P-BEN", periodEnd: "2026-12-14", side: "individual", confirmerId: "P-BEN" }, { today: T, varianceBlocked: () => false, newId: "x" })
    assert.ok(!r.ok && /self-employed/.test(r.error))
  })
})

describe("7. derived KPIs", () => {
  test("every KPI is derived and traceable to its people list", () => {
    const d = fixtureData()
    const i = instr(d)
    const k = Object.fromEntries(computeKpis(d, T, "2026-09-18", { instruction: i, recon: reconcileInstruction(i, d.payslips, {}) }).map((x) => [x.key, x]))
    assert.equal(k.active.numeric, 7)
    assert.equal(k.active.personIds.length, 7)
    assert.deepEqual(k.suspended.personIds, ["P-LELAND"])
    assert.deepEqual(k.candidates.personIds, ["P-DAN"])
    assert.deepEqual(k.offers.personIds, ["P-EVE"])
    assert.deepEqual(k.onboarding.personIds.sort(), ["P-CARA", "P-GUS"])
    assert.deepEqual(k.alumni.personIds, ["P-IVY"])
    assert.deepEqual(k.leavers.personIds, ["P-FINN"])
    assert.equal(k["type-employed"].numeric, 2)
    assert.equal(k.fte.numeric, 6.8)
    assert.equal(k.variance.numeric, 1)
    for (const v of Object.values(k)) assert.ok(Array.isArray(v.personIds))
  })
  test("as-of a past date reflects history, not today's values", () => {
    const d = fixtureData()
    const k = Object.fromEntries(computeKpis(d, "2026-06-01", "2026-03-01").map((x) => [x.key, x]))
    assert.ok(k.active.personIds.includes("P-LELAND"))
    assert.ok(k.active.personIds.includes("P-FINN"))
    assert.ok(k["type-employed"].personIds.includes("P-LELAND"))
    assert.deepEqual(k.starters.personIds, ["P-FINN"])
  })
})

describe("8. P0 guards", () => {
  test("statutory rule lock", () => {
    const d = fixtureData()
    const ssp2 = d.rules.find((r) => r.id === "ssp-v2")!
    assert.match(ruleEditBlock(ssp2, d.instructions, HR)!, /Locked/)
    assert.match(ruleEditBlock(d.rules.find((r) => r.id === "holiday-v1")!, d.instructions, HR)!, /can't be edited/)
    const watched = d.rules.find((r) => r.id === "ssp-v3")!
    assert.match(ruleApprovalBlock(watched, HR, "watcher", d.instructions)!, /only propose/)
    assert.match(ruleApprovalBlock(watched, ROSSCO, "hr", d.instructions)!, /Only HR/)
    assert.equal(ruleApprovalBlock(watched, HR, "hr", d.instructions), null)
    const retro = proposeCorrection(d.rules, ssp2, { values: { weeklyRate: 124 }, effectiveFrom: "2026-11-01", proposedBy: "P-MARTIN", via: "hr" }, "ssp-v4")
    assert.equal(retro.version, 4)
    assert.equal(retro.supersedes, "ssp-v2")
    assert.match(ruleApprovalBlock(retro, HR, "hr", d.instructions)!, /already approved through 2026-12-05/)
    // Unapproved proposals are never "in force".
    assert.equal(ruleInForce(d.rules, "ssp", "2027-05-01")!.id, "ssp-v2")
  })
  test("referral bonus", () => {
    const d = fixtureData()
    assert.match(referralCreateBlock(d.referrals, { referrerId: "P-AVA", referredId: "P-AVA" })!, /yourself/)
    assert.match(referralCreateBlock(d.referrals, { referrerId: "P-HANA", referredId: "P-AVA" })!, /one bonus/)
    const r2 = d.referrals.find((r) => r.id === "R2")!
    assert.equal(referralEligibility(d, r2, T).eligible, false)
    assert.match(referralApprovalBlock(d, r2, HR, T)!, /Not eligible/)
    assert.match(referralApprovalBlock(d, r2, ROSSCO, T)!, /Only HR/)
    const r1 = d.referrals.find((r) => r.id === "R1")!
    assert.match(referralApprovalBlock(d, { ...r1, status: "pending", referrerId: "P-MARTIN" }, HR, T)!, /your own/)
    assert.equal(referralApprovalBlock(d, { ...r1, status: "pending" }, HR, T), null)
    assert.equal(clawbackDue(d, r1), false)
    d.lifecycle.push({ id: "Lx", personId: "P-AVA", episode: 1, from: "active", to: "leaver", effectiveDate: "2026-12-20", reason: "Left", actorId: "P-MARTIN", at: "" })
    assert.equal(clawbackDue(d, r1), true)
  })
  test("access hygiene", () => {
    const d = fixtureData()
    const kinds = hygieneFindings(d, T).map((f) => `${f.kind}:${f.personIds.join(",")}`)
    assert.ok(kinds.includes("leaver-active-access:P-FINN"))
    assert.ok(kinds.includes("alumni-active-access:P-IVY"))
    assert.ok(kinds.includes("shared-account:P-HANA,P-BEN"))
    assert.ok(kinds.includes("manager-out-of-scope:P-FINN"))
    assert.ok(!kinds.some((k) => k.includes("P-LELAND")))
    const plan = revocationPlan("leaver")
    assert.ok(plan.automatic.some((s) => /session/.test(s)))
    assert.ok(plan.manual.some((s) => /Google Workspace/.test(s)))
  })
  test("posting dedupe: retries return the original", () => {
    const d = fixtureData()
    const kinds = ["payroll-instruction", "taxassist-export", "payslip-import", "referral-bonus", "profit-split-posting"] as const
    let ledger = d.ledger
    for (const k of kinds) {
      const a = postOnce(ledger, k, `${k}:K1`, "rec-1", "t1")
      const b = postOnce(a.ledger, k, `${k}:K1`, "rec-2", "t2")
      assert.ok(a.created && !b.created)
      assert.equal(b.entry.recordId, "rec-1")
      assert.equal(b.ledger.length, a.ledger.length)
      ledger = b.ledger
    }
    const existing = postOnce(d.ledger, "referral-bonus", "referral-bonus:P-AVA", "R9", "t")
    assert.ok(!existing.created && existing.entry.recordId === "R1")
  })
})

test("fixtures are synthetic and independent per call", () => {
  const a = fixtureData()
  const b = fixtureData()
  a.people[0].name = "changed"
  assert.notEqual(b.people[0].name, "changed")
  assert.ok(b.people.every((p) => p.synthetic && p.name.endsWith("(synthetic)")))
})
