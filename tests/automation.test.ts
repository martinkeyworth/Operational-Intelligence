import { test } from "node:test"
import assert from "node:assert/strict"
import { approvalBlock, canAttestCadence, canEditCustomerLoop, canSeeAutomationHub, isCoo } from "../lib/ownership-shared"
import { ageBucket, chaseLevel, detectDuplicate, detectPerson, intakeErrors, type ExistingIntake } from "../lib/intake-shared"
import { buildChecklist, closeBlock, closeChase, type WeekFacts } from "../lib/weekly-close-shared"
import { inScope, overlaps, parseScope, toCsv } from "../lib/evidence-pack-shared"
import { buildProposal, decisionBlock, parseRule } from "../lib/rules-watch-shared"
import {
  accessApprovalBlock, accessDecisionBlock, attestBlock, cadenceState, publishBlock, publishGate,
  reviewCompletion, reviewOverdue, type AccessSubject,
} from "../lib/governance-automation-shared"
import { groupByOwner, shouldNudge } from "../lib/exceptions-shared"
import { canViewSitePhotos, reviewBlock, sniffImage, weekState } from "../lib/site-photos-shared"
import { holidayLine, oneToOneLine, threeSixtyLine } from "../lib/people-rhythm-shared"
import { SOURCE_AUTOMATION, parseSignal, parseSignalCsv, signalCounts, transitionBlock } from "../lib/customer-loop-shared"

const base = { isCompany: true, canViewDashboard: true, isOwner: false, isHrLead: false }
const martin = { ...base, id: "m", email: "martin@lessthanzerobarbers.com", isOwner: true }
const cosmin = { ...base, id: "c", email: "cosmin@lessthanzerobarbers.com", isOwner: true }
const luke = { ...base, id: "l", email: "luke@lessthanzerobarbers.com", isHrLead: true }
const mario = { ...base, id: "mo", email: "mario@lessthanzerobarbers.com" }
const rossco = { ...base, id: "r", email: "heyuprossco@gmail.com", isCompany: false, canViewDashboard: false }

// --- ownership / approval ---------------------------------------------------
test("ownership: HR approves, never their own change", () => {
  assert.equal(approvalBlock(luke, "m"), null)
  assert.match(approvalBlock(martin, "m")!, /can't approve your own/)
  assert.match(approvalBlock(mario, "m")!, /Only HR/)
  assert.match(approvalBlock(rossco, "m")!, /Only HR/)
})
test("ownership: COO attests cadence, Mario owns customer loop", () => {
  assert.ok(isCoo(cosmin) && canAttestCadence(cosmin))
  assert.ok(!canAttestCadence(martin))
  assert.ok(canEditCustomerLoop(mario) && canEditCustomerLoop(luke) && !canEditCustomerLoop(rossco))
  assert.ok(!canSeeAutomationHub(rossco))
})

// --- 1. intake queue --------------------------------------------------------
const cand = { fileName: "Jake_W36.pdf", fileHash: "h1", barberId: 17, taxYear: "2026/27", taxWeek: 36 }
const q = (o: Partial<ExistingIntake>): ExistingIntake => ({ ...cand, id: 1, status: "queued", fileHash: "x", fileName: "o.pdf", taxWeek: 1, ...o })
test("intake: duplicate by file hash", () => {
  assert.match(detectDuplicate(cand, [q({ fileHash: "h1" })], [])!.reason, /Same file/)
})
test("intake: duplicate by file name (case-insensitive) and by payslip on file", () => {
  assert.match(detectDuplicate(cand, [q({ fileName: "jake_w36.PDF" })], [])!.reason, /named/)
  assert.equal(detectDuplicate(cand, [], [{ id: 9, barberId: 17, taxYear: "2026/27", taxWeek: 36, fileName: null }])!.payslipId, 9)
})
test("intake: duplicate person+year+week already queued; rejected items don't block", () => {
  assert.match(detectDuplicate(cand, [q({ taxWeek: 36 })], [])!.reason, /already in the queue/)
  assert.equal(detectDuplicate(cand, [q({ fileHash: "h1", status: "rejected" })], []), null)
  assert.equal(detectDuplicate(cand, [], []), null)
})
test("intake: validation and person detection", () => {
  assert.deepEqual(intakeErrors({ parsed: null, pdfOk: false, barberId: null }).length, 3)
  assert.equal(detectPerson("Logan Stead", [{ id: 10, name: "Logan" }]), null)
  assert.equal(detectPerson(" jake  smith ", [{ id: 17, name: "Jake Smith" }])!.id, 17)
})
test("intake: ageing + chase levels", () => {
  assert.equal(ageBucket(2), "0-2 days")
  assert.equal(ageBucket(14), "14+ days")
  assert.equal(chaseLevel(2), "none")
  assert.equal(chaseLevel(3), "reminder")
  assert.equal(chaseLevel(7), "escalate")
})

// --- 2. weekly close --------------------------------------------------------
const facts: WeekFacts = {
  weekEnding: "2026-12-12", hoursStatus: "confirmed", sicknessDays: 0, sicknessUnconfirmed: 0, holidayPending: 0,
  wageCalculated: true, grossPay: 128.91, paid: 104, cashPayments: 0, cashUnreceived: 0, disputed: 0,
  managerDeclared: true, apprenticeDeclared: true,
}
test("close: missing payment blocks; HR override with reason allowed", () => {
  const items = buildChecklist(facts)
  assert.equal(items.find((i) => i.key === "payment")!.state, "missing")
  assert.match(closeBlock({ items, isHr: true, overrideReason: null, alreadyClosed: false })!, /Payment recorded/)
  assert.match(closeBlock({ items, isHr: true, overrideReason: "short", alreadyClosed: false })!, /override/)
  assert.equal(closeBlock({ items, isHr: true, overrideReason: "£24.91 SSP to be paid next run", alreadyClosed: false }), null)
  assert.match(closeBlock({ items, isHr: false, overrideReason: "x".repeat(20), alreadyClosed: false })!, /Only HR/)
})
test("close: complete week closes; not-applicable items don't block", () => {
  const items = buildChecklist({ ...facts, paid: 128.91 })
  assert.equal(items.find((i) => i.key === "receipt")!.state, "na")
  assert.equal(closeBlock({ items, isHr: true, overrideReason: null, alreadyClosed: false }), null)
  assert.match(closeBlock({ items, isHr: true, overrideReason: null, alreadyClosed: true })!, /already closed/)
})
test("close: chase on due date, escalate 3 days late", () => {
  const hours = buildChecklist({ ...facts, hoursStatus: null }).find((i) => i.key === "hours")!
  assert.equal(hours.dueOn, "2026-12-14")
  assert.equal(closeChase(hours, "2026-12-13"), "none")
  assert.equal(closeChase(hours, "2026-12-14"), "chase")
  assert.equal(closeChase(hours, "2026-12-17"), "escalate")
})

// --- 3. evidence pack scope -------------------------------------------------
test("export: scope parsing", () => {
  assert.ok(parseScope({ barberId: 17, from: "2026-04-06", to: "2026-12-16" }).ok)
  assert.ok(!parseScope({ barberId: 17, from: "2026-12-16", to: "2026-04-06" }).ok)
  assert.ok(!parseScope({ barberId: "x", from: "2026-04-06", to: "2026-12-16" }).ok)
  assert.ok(!parseScope({ barberId: 17, from: "2010-01-01", to: "2026-12-16" }).ok)
})
test("export: nothing outside the chosen person/period", () => {
  const s = { barberId: 17, from: "2026-04-06", to: "2026-04-30" }
  assert.ok(inScope(s, { barberId: 17, date: "2026-04-06" }))
  assert.ok(!inScope(s, { barberId: 18, date: "2026-04-10" }))
  assert.ok(!inScope(s, { barberId: 17, date: "2026-05-01" }))
  assert.ok(overlaps(s, { barberId: 17, start: "2026-04-28", end: "2026-05-03" }))
  assert.ok(!overlaps(s, { barberId: 17, start: "2026-05-01", end: "2026-05-03" }))
})
test("export: CSV quoting neutralises formulas", () => {
  assert.equal(toCsv([{ a: "=SUM(A1)", b: 'x"y' }]), '"a","b"\r\n"\'=SUM(A1)","x""y"\r\n')
})

// --- 4. rules watcher -------------------------------------------------------
const nmwText = "From 1 April 2027 the rates are: 21 and over £12.71 18 to 20 £10.00 Under 18 £7.55 Apprentice £7.55"
test("rules: parses NMW and proposes only on change", () => {
  const parsed = parseRule("nmw", nmwText)
  assert.equal(parsed!.effectiveFrom, "2027-04-01")
  const held = { "21plus": 12.21, "18to20": 10, under18: 7.55, apprentice: 8 }
  const p = buildProposal("nmw", parsed, held)!
  assert.match(p.impactSummary, /No pay is changed automatically/)
  assert.equal(buildProposal("nmw", parsed, parsed!.values), null)
  assert.equal(buildProposal("ssp", parseRule("ssp", "nothing here"), null), null)
})
test("rules: proposals never self-apply; HR decides; rejection needs reason", () => {
  assert.match(decisionBlock({ status: "proposed", isHr: false, decision: "approve", note: "", effectiveFrom: "2027-04-01" })!, /Only HR/)
  assert.match(decisionBlock({ status: "approved", isHr: true, decision: "approve", note: "", effectiveFrom: "2027-04-01" })!, /already/)
  assert.match(decisionBlock({ status: "proposed", isHr: true, decision: "reject", note: "", effectiveFrom: null })!, /reason/)
  assert.match(decisionBlock({ status: "proposed", isHr: true, decision: "approve", note: "", effectiveFrom: null })!, /effective date/)
  assert.equal(decisionBlock({ status: "proposed", isHr: true, decision: "approve", note: "", effectiveFrom: "2027-04-01" }), null)
})

// --- 5. access review -------------------------------------------------------
const subj = (o: Partial<AccessSubject>): AccessSubject => ({
  key: "user:x", userId: "x", name: "X", email: null, roles: [], site: null, manager: null, lastActive: null, state: "active", ...o,
})
test("access review: no self-review, change needs note, second approver", () => {
  const hr = { id: "m", isHr: true }
  assert.match(accessDecisionBlock({ reviewer: hr, subject: subj({ userId: "m" }), decision: "keep", note: "", reviewStatus: "open" })!, /own access/)
  assert.match(accessDecisionBlock({ reviewer: hr, subject: subj({}), decision: "remove", note: "", reviewStatus: "open" })!, /Say what/)
  assert.equal(accessDecisionBlock({ reviewer: hr, subject: subj({}), decision: "keep", note: "", reviewStatus: "open" }), null)
  assert.match(accessApprovalBlock({ approver: hr, decidedBy: "m", decision: "remove", subjectUserId: "x", alreadyApproved: false })!, /second HR/)
  assert.equal(accessApprovalBlock({ approver: { id: "l", isHr: true }, decidedBy: "m", decision: "remove", subjectUserId: "x", alreadyApproved: false }), null)
})
test("access review: cycle completes only when every person decided and changes approved", () => {
  const s = [subj({ key: "a" }), subj({ key: "b" })]
  assert.ok(!reviewCompletion(s, [{ subjectKey: "a", decision: "keep", approvedAt: null }]).complete)
  assert.ok(!reviewCompletion(s, [{ subjectKey: "a", decision: "keep", approvedAt: null }, { subjectKey: "b", decision: "remove", approvedAt: null }]).complete)
  assert.ok(reviewCompletion(s, [{ subjectKey: "a", decision: "keep", approvedAt: null }, { subjectKey: "b", decision: "remove", approvedAt: "t" }]).complete)
  assert.ok(reviewOverdue("2026-12-07", "open", "2026-12-08"))
  assert.ok(!reviewOverdue("2026-12-07", "completed", "2026-12-20"))
})

// --- 6. cadence proof -------------------------------------------------------
test("cadence: on-time / late / missed / upcoming; missed needs explanation", () => {
  assert.equal(cadenceState("2026-12-14", "2026-12-14", "2026-12-16"), "on-time")
  assert.equal(cadenceState("2026-12-14", "2026-12-15", "2026-12-16"), "late")
  assert.equal(cadenceState("2026-12-14", null, "2026-12-16"), "missed")
  assert.equal(cadenceState("2026-12-20", null, "2026-12-16"), "upcoming")
  const missed = [{ key: "k", title: "t", owner: "o", dueOn: "x", completedOn: null, evidence: null, state: "missed" as const }]
  assert.match(attestBlock({ isCoo: true, alreadyAttested: false, items: missed, note: "" })!, /missed/)
  assert.equal(attestBlock({ isCoo: true, alreadyAttested: false, items: missed, note: "Ops meeting moved to Tue" }), null)
  assert.match(attestBlock({ isCoo: false, alreadyAttested: false, items: [], note: "" })!, /COO/)
})

// --- 7. publish gate --------------------------------------------------------
test("publish gate: needs non-requester approval, migration, rollback, deploy ref", () => {
  const c = { status: "approved", requestedByUserId: "m", approvedByUserId: "m", hasMigration: true, migrationRef: "", rollbackNote: "", deployRef: "" }
  assert.equal(publishGate(c).filter((g) => !g.ok).length, 4)
  assert.match(publishBlock(c, { isHr: true })!, /Publish gate not met/)
  const ok = { ...c, approvedByUserId: "l", migrationRef: "scripts/stage-9-automation.sql", rollbackNote: "Instant rollback to prior deploy", deployRef: "PR #23" }
  assert.equal(publishBlock(ok, { isHr: true }), null)
  assert.match(publishBlock(ok, { isHr: false })!, /Only HR/)
})

// --- 8. exceptions + throttle -----------------------------------------------
test("exceptions: grouped by owner with counts and oldest age", () => {
  const g = groupByOwner([
    { kind: "owed-wages", ownerEmail: "Luke@x", ownerName: "Luke", label: "Owed", since: "2026-12-10", href: "/a" },
    { kind: "owed-wages", ownerEmail: "luke@x", ownerName: "Luke", label: "Owed", since: "2026-12-14", href: "/a" },
    { kind: "missing-hours", ownerEmail: "c@x", ownerName: "Cosmin", label: "Hours", since: null, href: "/b" },
  ], "2026-12-16")
  assert.equal(g[0].total, 2)
  assert.equal(g[0].oldestDays, 6)
  assert.equal(g[0].byKind[0].count, 2)
  assert.equal(g[1].oldestDays, null)
})
test("nudges: 24h gap, 3 per week, none without exceptions", () => {
  const now = new Date("2026-12-16T09:00:00Z")
  const h = (n: number) => new Date(now.getTime() - n * 3600000)
  assert.equal(shouldNudge([], now, false).send, false)
  assert.equal(shouldNudge([h(5)], now, true).send, false)
  assert.equal(shouldNudge([h(25)], now, true).send, true)
  assert.equal(shouldNudge([h(25), h(50), h(75)], now, true).send, false)
})

// --- 9. site photos ---------------------------------------------------------
test("photos: real type sniffed; access HR/COO/that site's manager only", () => {
  assert.equal(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0])), "image/jpeg")
  assert.equal(sniffImage(new TextEncoder().encode("%PDF-1.4 hello")), null)
  assert.ok(canViewSitePhotos({ isHr: false, isCoo: false, managedSiteIds: [2] }, 2))
  assert.ok(!canViewSitePhotos({ isHr: false, isCoo: false, managedSiteIds: [2] }, 3))
  assert.ok(canViewSitePhotos({ isHr: false, isCoo: true, managedSiteIds: [] }, 3))
})
test("photos: review accept/reject with reason; late after Monday", () => {
  assert.equal(weekState({ weekEnding: "2026-12-12", checkSubmittedAt: null, photoCount: 0, review: null, today: "2026-12-14" }), "missing")
  assert.equal(weekState({ weekEnding: "2026-12-12", checkSubmittedAt: "x", photoCount: 0, review: null, today: "2026-12-15" }), "late")
  const r = { reviewer: { isHr: false, isCoo: true, managedSiteIds: [] }, siteId: 2, state: "submitted" as const }
  assert.match(reviewBlock({ ...r, status: "rejected", reason: "" })!, /reason/)
  assert.equal(reviewBlock({ ...r, status: "accepted", reason: "" }), null)
  assert.match(reviewBlock({ ...r, reviewer: { isHr: false, isCoo: false, managedSiteIds: [2] }, status: "accepted", reason: "" })!, /Only/)
})

// --- 10. people rhythm ------------------------------------------------------
test("rhythm: 1-2-1 due 28 days after last, overdue after 7-day grace", () => {
  assert.equal(oneToOneLine("2026-11-01", null, "2026-11-20").state, "done")
  assert.equal(oneToOneLine("2026-11-01", null, "2026-12-01").state, "due")
  assert.equal(oneToOneLine("2026-11-01", null, "2026-12-10").state, "overdue")
  assert.equal(oneToOneLine(null, "2026-12-22T09:00:00Z", "2026-12-16").state, "due")
  assert.equal(threeSixtyLine(null, "2026-12-16").state, "not-set")
  assert.equal(threeSixtyLine({ status: "open", dueOn: "2026-12-01", completedAt: null }, "2026-12-16").state, "overdue")
})
test("rhythm: year-end holiday risk from 1 Oct", () => {
  assert.equal(holidayLine({ allowance: 28, used: 4, today: "2026-12-16" }).state, "overdue")
  assert.equal(holidayLine({ allowance: 28, used: 4, today: "2026-06-16" }).state, "done")
})

// --- 11. customer loop ------------------------------------------------------
test("customer loop: every source is manual, counts are plain facts (no RAG/score)", () => {
  assert.ok(Object.values(SOURCE_AUTOMATION).every((v) => v === "manual"))
  const c = signalCounts([
    { source: "google", kind: "review", status: "open", receivedOn: "2026-12-10" },
    { source: "booksy", kind: "complaint", status: "closed", receivedOn: "2026-12-15" },
  ], "2026-12-16")
  assert.deepEqual(Object.keys(c).sort(), ["byKind", "bySource", "byStatus", "stale", "total"])
  assert.equal(c.total, 2)
  assert.equal(c.stale, 1)
  assert.ok(!/rag|score|rating/i.test(JSON.stringify(c)))
})
test("customer loop: validation, CSV import, status transitions", () => {
  assert.ok(!parseSignal({ source: "tiktok", kind: "review", receivedOn: "2026-12-01", summary: "hi there" }, "2026-12-16").ok)
  assert.ok(!parseSignal({ source: "google", kind: "review", receivedOn: "2027-01-01", summary: "hi there" }, "2026-12-16").ok)
  const csv = parseSignalCsv('source,kind,received_on,summary\ngoogle,review,2026-12-01,"Great, cut"\nwix,bad,2026-12-01,x', "2026-12-16")
  assert.equal(csv.rows.length, 1)
  assert.equal(csv.rows[0].summary, "Great, cut")
  assert.equal(csv.errors.length, 1)
  assert.match(transitionBlock("open", "actioned", "")!, /response/)
  assert.equal(transitionBlock("open", "actioned", "Replied on Google"), null)
  assert.match(transitionBlock("closed", "open", "x")!, /isn't allowed/)
})
