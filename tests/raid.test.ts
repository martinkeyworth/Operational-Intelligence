import { test } from "node:test"
import assert from "node:assert/strict"
import {
  canManageItem,
  canSeeItem,
  closeItem,
  dayMs,
  dedupeDecision,
  deriveCounts,
  draftFromFeedException,
  escalationFor,
  findDuplicates,
  isoDay,
  mergeItems,
  newItem,
  recordDecision,
  recordRetest,
  reviewCadence,
  transition,
  validateDraft,
  type RaidDraft,
  type RaidItem,
} from "../lib/raid/raid-shared"
import { buildManifest, CONFIRM_PHRASE, planReset, verifyReset, type LegacyRow } from "../lib/raid/reset-shared"
import { syntheticRaid } from "../lib/raid/fixtures"
import type { RuleUser } from "../lib/access-rules"

const NOW = Date.parse("2026-12-17T10:00:00Z")
const d = (n: number) => isoDay(NOW + n * dayMs)

const draft = (over: Partial<RaidDraft> = {}): RaidDraft => ({
  type: "R",
  title: "Rota cover gap",
  description: "Two apprentices off",
  ownerName: "Luke",
  ownerEmail: "luke@lessthanzerobarbers.com",
  area: "people",
  siteId: null,
  impact: "medium",
  severity: "medium",
  likelihood: "medium",
  dueDate: d(14),
  reviewDate: d(7),
  source: { kind: "meeting", detail: "Leadership 15 Dec" },
  links: {},
  nextAction: "Ask site managers",
  decision: { needed: false },
  ...over,
})
const item = (over: Partial<RaidDraft> = {}, id = 1): RaidItem => newItem(draft(over), id, "Test", NOW - 2 * dayMs)

const martin: RuleUser = { id: "m", email: "martin@lessthanzerobarbers.com", isCompany: true, isOwner: true, isHrLead: false, canViewDashboard: true }
const mario: RuleUser = { id: "ma", email: "mario@lessthanzerobarbers.com", isCompany: true, isOwner: false, isHrLead: false, canViewDashboard: true }
const luke: RuleUser = { id: "l", email: "luke@lessthanzerobarbers.com", isCompany: true, isOwner: false, isHrLead: true, canViewDashboard: true }
const siteMgr: RuleUser = { id: "s", email: "rossco@gmail.com", isCompany: false, isOwner: false, isHrLead: false, canViewDashboard: false, siteManagerSiteIds: [2] }
const barber: RuleUser = { id: "b", email: "x@gmail.com", isCompany: false, isOwner: false, isHrLead: false, canViewDashboard: false }

test("mandatory fields: a full draft passes", () => assert.deepEqual(validateDraft(draft()), []))

test("mandatory fields: missing owner, dates, next action and decision answer are rejected", () => {
  const e = validateDraft({ ...draft(), ownerName: "", ownerEmail: "nope", dueDate: "", nextAction: " ", decision: undefined as never }).map((x) => x.field)
  for (const f of ["ownerName", "ownerEmail", "dueDate", "nextAction", "decision"]) assert.ok(e.includes(f), f)
})

test("mandatory fields: risks need likelihood; dependencies need a link; decisions need what/who/when", () => {
  assert.ok(validateDraft(draft({ likelihood: null })).some((e) => e.field === "likelihood"))
  assert.deepEqual(validateDraft(draft({ type: "I", likelihood: null })), [])
  assert.ok(validateDraft(draft({ type: "D", likelihood: null })).some((e) => e.field === "links"))
  const e = validateDraft(draft({ decision: { needed: true, what: "", by: "", byDate: "x" } })).map((x) => x.field)
  assert.deepEqual(e.filter((f) => f.startsWith("decision.")).sort(), ["decision.by", "decision.byDate", "decision.what"])
})

test("mandatory fields: review after due is rejected", () =>
  assert.ok(validateDraft(draft({ reviewDate: d(20), dueDate: d(10) })).some((e) => e.field === "reviewDate")))

test("lifecycle: legal moves log history; illegal and reasonless moves are refused", () => {
  const i = item()
  const r = transition(i, "assessing", "Luke", "Started", NOW)
  assert.ok(r.ok && r.value.state === "assessing" && r.value.history.at(-1)!.from === "open")
  assert.equal(transition(i, "monitoring", "Luke", "skip", NOW).ok, false)
  assert.equal(transition(i, "assessing", "Luke", "", NOW).ok, false)
  assert.equal(transition(i, "decision-pending", "Luke", "x", NOW).ok, false, "no decision marked as needed")
})

test("lifecycle: closing is only via closeItem", () => {
  const i = { ...item(), state: "monitoring" as const }
  assert.equal(transition(i, "closed", "Luke", "done", NOW).ok, false)
})

test("dedupe: same type + title blocks, same feed source blocks, similar warns, closed doesn't block", () => {
  const existing = [item({ title: "The rota cover gap" }), item({ type: "I", likelihood: null, title: "Feed down", source: { kind: "feed", feedId: "booksy", exceptionKind: "stale" } }, 2)]
  assert.equal(findDuplicates(draft({ title: "Rota cover gap!" }), existing)[0].strength, "block")
  assert.equal(findDuplicates(draft({ type: "I", title: "Other", source: { kind: "feed", feedId: "booksy", exceptionKind: "stale" } }), existing)[0].strength, "block")
  const warn = findDuplicates(draft({ title: "Rota cover gap at Soresby" }), existing)
  assert.equal(warn[0].strength, "warn")
  assert.equal(dedupeDecision(warn, false).ok, false)
  assert.equal(dedupeDecision(warn, true).ok, true)
  const closed = [{ ...existing[0], state: "closed" as const }]
  assert.deepEqual(findDuplicates(draft(), closed), [])
})

test("merge: keeps both histories and leaves a pointer", () => {
  const keep = item({}, 1)
  const dup = { ...item({ title: "Rota gap again" }, 2), retests: [{ at: "x", actor: "Luke", result: "fail" as const, evidence: "e" }] }
  const r = mergeItems(keep, dup, "Luke", "same issue", NOW)
  assert.ok(r.ok)
  assert.equal(r.value.dup.state, "merged")
  assert.equal(r.value.dup.mergedIntoId, 1)
  assert.ok(r.value.keep.history.some((h) => h.reason.startsWith("[from R-002]")))
  assert.equal(r.value.keep.retests.length, 1)
  assert.equal(r.value.keep.actions.length, 2)
  assert.equal(mergeItems(keep, item({ type: "I", likelihood: null }, 3), "Luke", "x", NOW).ok, false, "type mismatch")
})

test("escalation: none when on track; overdue review -> Cosmin; long overdue/decision late -> level 2; owner never changes", () => {
  assert.equal(escalationFor(item(), NOW).level, 0)
  const late = { ...item(), reviewDate: d(-2) }
  const e1 = escalationFor(late, NOW)
  assert.equal(e1.level, 1)
  assert.ok(e1.routeTo.includes("cosmin@lessthanzerobarbers.com") && !e1.routeTo.includes("martin@lessthanzerobarbers.com"))
  assert.equal(escalationFor({ ...item(), severity: "high" }, NOW).level, 1, "top severity alone is level 1")
  assert.equal(escalationFor({ ...item(), dueDate: d(-20), reviewDate: d(-21) }, NOW).level, 2)
  assert.equal(escalationFor({ ...item({ decision: { needed: true, what: "w", by: "Cosmin", byDate: d(-1) } }) }, NOW).level, 2)
  assert.equal(late.ownerEmail, "luke@lessthanzerobarbers.com")
  assert.equal(escalationFor({ ...late, state: "closed" }, NOW).level, 0)
})

test("escalation: two consecutive failed retests escalate", () => {
  const i = { ...item(), retests: [{ at: "a", actor: "L", result: "fail" as const, evidence: "e" }, { at: "b", actor: "L", result: "fail" as const, evidence: "e" }] }
  assert.ok(escalationFor(i, NOW).reasons.includes("retest-failures"))
})

test("decisions: all fields required; resulting actions are added", () => {
  const i = item({ decision: { needed: true, what: "Hire cover", by: "Cosmin", byDate: d(3) } })
  assert.equal(recordDecision(i, { options: [], decision: "", decisionMaker: "", date: "", rationale: "", resultingActions: [] }, "C", NOW).ok, false)
  const r = recordDecision(i, { options: ["Agency", "Overtime"], decision: "Overtime", decisionMaker: "Cosmin", date: d(0), rationale: "Cheaper", resultingActions: ["Agree overtime"] }, "Cosmin", NOW)
  assert.ok(r.ok && r.value.decisions.length === 1 && r.value.actions.length === 2)
})

test("closure: needs monitoring, evidence, residual, a passing retest for risks, a decision if needed, no overdue actions", () => {
  const mon = { ...item(), state: "monitoring" as const }
  const bad = closeItem(mon, { actor: "Luke", evidence: "", residual: "", retestOutcome: null }, NOW)
  assert.ok(!bad.ok && bad.errors!.length >= 3)
  assert.equal(closeItem(mon, { actor: "Luke", evidence: "e", residual: "low", retestOutcome: "fail" }, NOW).ok, false)
  assert.equal(closeItem({ ...mon, state: "actioning" }, { actor: "Luke", evidence: "e", residual: "low", retestOutcome: "pass" }, NOW).ok, false)
  const overdue = { ...mon, actions: [{ id: "a", text: "t", owner: "L", due: d(-1), done: false }] }
  assert.equal(closeItem(overdue, { actor: "Luke", evidence: "e", residual: "low", retestOutcome: "pass" }, NOW).ok, false)
  const needsDec = { ...mon, decision: { needed: true as const, what: "w", by: "C", byDate: d(2) } }
  assert.equal(closeItem(needsDec, { actor: "Luke", evidence: "e", residual: "low", retestOutcome: "pass" }, NOW).ok, false)
  const ok = closeItem(mon, { actor: "Luke", evidence: "Cover booked", residual: "Low", retestOutcome: "pass" }, NOW)
  assert.ok(ok.ok && ok.value.state === "closed" && ok.value.closure!.evidence === "Cover booked" && ok.value.nextRetestDate === null)
  const issue = { ...item({ type: "I", likelihood: null }), state: "monitoring" as const }
  assert.ok(closeItem(issue, { actor: "Luke", evidence: "Fixed", residual: "None", retestOutcome: null }, NOW).ok, "issues don't need a retest")
})

test("retest: sets next date by severity; fail/changed reopens closed or monitoring; issues can't be retested", () => {
  const r = recordRetest({ ...item(), severity: "high" }, { actor: "Luke", result: "pass", evidence: "ok" }, NOW)
  assert.ok(r.ok && r.value.nextRetestDate === d(7))
  const low = recordRetest({ ...item(), severity: "low" }, { actor: "Luke", result: "pass", evidence: "ok" }, NOW)
  assert.ok(low.ok && low.value.nextRetestDate === d(30))
  const closed = { ...item(), state: "closed" as const, closure: { evidence: "e", residual: "r", retestOutcome: "pass" as const, at: "x", actor: "L" } }
  const re = recordRetest(closed, { actor: "Luke", result: "changed", evidence: "new facts" }, NOW)
  assert.ok(re.ok && re.value.state === "reopened" && re.value.closure === null)
  assert.equal(recordRetest(item(), { actor: "Luke", result: "pass", evidence: "" }, NOW).ok, false)
  assert.equal(recordRetest(item({ type: "I", likelihood: null }), { actor: "Luke", result: "pass", evidence: "e" }, NOW).ok, false)
})

test("review cadence: groups this week's review/retest/escalation/decision by area owner", () => {
  const items = [{ ...item(), reviewDate: d(2), nextRetestDate: d(2) }, { ...item({ area: "ops" }, 2), reviewDate: d(30), dueDate: d(40) }]
  const b = reviewCadence(items, NOW, d(6))
  const people = b.find((x) => x.area === "people")!
  assert.equal(people.owner, "Luke")
  assert.equal(people.review.length, 1)
  assert.equal(people.retest.length, 1)
  assert.equal(b.find((x) => x.area === "ops")!.review.length, 0)
})

test("access: owners see all; area owners their area; site managers their site read-only; barbers nothing", () => {
  const people = item()
  const site2 = { ...item({ area: "ops", siteId: 2, ownerName: "Cosmin", ownerEmail: "cosmin@lessthanzerobarbers.com" }, 2) }
  assert.ok(canSeeItem(martin, people) && canSeeItem(martin, site2))
  assert.ok(canSeeItem(luke, people) && !canSeeItem(luke, site2))
  assert.ok(!canSeeItem(mario, people))
  assert.ok(canSeeItem(siteMgr, site2) && !canManageItem(siteMgr, site2) && !canSeeItem(siteMgr, people))
  assert.ok(!canSeeItem(barber, people) && !canSeeItem(barber, site2))
})

test("derived counts come from the items, exclude closed/merged, and carry source + as-of", () => {
  const items = syntheticRaid(NOW)
  const c = deriveCounts(items, NOW, "fixture")
  assert.equal(c.open, items.filter((i) => i.state !== "closed" && i.state !== "merged").length)
  assert.equal(c.open, c.byType.R + c.byType.A + c.byType.I + c.byType.D)
  assert.ok(c.escalated >= 2 && c.decisionsPending >= 1)
  assert.equal(c.source, "fixture")
  assert.equal(c.asOf, new Date(NOW).toISOString())
})

test("feed exception -> valid prefilled draft owned by the area owner, deduped by source", () => {
  const dr = draftFromFeedException({ feedId: "booksy", feedName: "Booksy", area: "customer", kind: "stale", severity: "bad", detail: "No data for 3 days" }, NOW)
  assert.deepEqual(validateDraft(dr), [])
  assert.equal(dr.ownerName, "Mario")
  assert.equal(dr.severity, "high")
  const existing = [newItem(dr, 9, "x", NOW)]
  assert.equal(findDuplicates({ ...dr, title: "different words" }, existing)[0].strength, "block")
})

test("synthetic fixtures are all labelled and valid", () => {
  for (const i of syntheticRaid(NOW)) {
    assert.ok(i.synthetic && i.title.startsWith("[Synthetic]"))
    assert.deepEqual(validateDraft(i), [], i.ref)
  }
})

// --- legacy reset ---------------------------------------------------------------

const rowsOf = (n: number): LegacyRow[] => Array.from({ length: n }, (_, k) => ({ id: k + 1, entry_type: "Action", status: "Open", title: `t${k}`, updated_at: "2026-12-01T00:00:00" }))
const base = (over: Partial<Parameters<typeof planReset>[0]> = {}) => {
  const manifest = buildManifest(rowsOf(87))
  return { mode: "apply" as const, manifest, expected: 87, confirm: CONFIRM_PHRASE, expectChecksum: manifest.checksum, alreadyReset: false, vercelEnv: "production", dependents: 0, ...over }
}

test("reset: manifest is order-independent and changes when any row changes", () => {
  const a = buildManifest(rowsOf(87))
  assert.equal(buildManifest([...rowsOf(87)].reverse()).checksum, a.checksum)
  const changed = rowsOf(87)
  changed[5] = { ...changed[5], status: "Closed" }
  assert.notEqual(buildManifest(changed).checksum, a.checksum)
  assert.equal(a.count, 87)
})

test("reset: dry run reports 87 and deletes nothing", () => {
  const p = planReset(base({ mode: "dry-run", confirm: null, expectChecksum: null }))
  assert.equal(p.action, "report")
  assert.equal(p.willDelete, 0)
})

test("reset: count mismatch aborts unless explained", () => {
  const m = buildManifest(rowsOf(88))
  assert.equal(planReset(base({ mode: "dry-run", manifest: m })).action, "abort")
  assert.equal(planReset(base({ manifest: m, expectChecksum: m.checksum })).action, "abort")
  assert.equal(planReset(base({ manifest: m, expectChecksum: m.checksum, explanation: "One RAID added on 17 Dec by Cosmin" })).action, "delete")
})

test("reset: apply refuses on preview, without the phrase, on checksum drift, or with dependents", () => {
  assert.equal(planReset(base({ vercelEnv: "preview" })).action, "abort")
  assert.equal(planReset(base({ confirm: "yes" })).action, "abort")
  assert.equal(planReset(base({ expectChecksum: "stale" })).action, "abort")
  assert.equal(planReset(base({ dependents: 1 })).action, "abort")
  const ok = planReset(base())
  assert.equal(ok.action, "delete")
  assert.equal(ok.willDelete, 87)
})

test("reset: idempotent after success; aborts if legacy rows reappear", () => {
  assert.equal(planReset(base({ alreadyReset: true, manifest: buildManifest([]) })).action, "noop")
  assert.equal(planReset(base({ alreadyReset: true })).action, "abort")
})

test("reset: verify rolls back unless exactly the planned rows went and none remain", () => {
  assert.ok(verifyReset(87, 87, 0).ok)
  assert.ok(!verifyReset(87, 86, 0).ok)
  assert.ok(!verifyReset(87, 87, 1).ok)
})
