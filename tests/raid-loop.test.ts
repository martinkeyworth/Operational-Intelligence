import { test } from "node:test"
import assert from "node:assert/strict"
import { syntheticRaid } from "../lib/raid/fixtures"
import { CHAIR, meetingDateFor, weekOf, type RaidMeeting } from "../lib/raid/meeting-shared"
import {
  approveProposal,
  canGeneratePack,
  canImportMinutes,
  dedupeWarnings,
  editProposal,
  emptyLoop,
  exportPack,
  generatePack,
  loopProof,
  loopSecretEnv,
  parseSubmission,
  payloadFromMinutesText,
  rejectProposal,
  requiredApprover,
  submitMinutes,
  visibleLoopExceptions,
  visibleProposals,
  type LoopState,
} from "../lib/raid/loop-shared"
import { loopAuthFailure, parseLoopRequest, signBody } from "../lib/raid/loop-intake-shared"
import type { RuleUser } from "../lib/access-rules"

const NOW = Date.parse("2026-12-17T10:00:00Z") // Thursday
const WEEK = weekOf(NOW) // 2026-12-14
const MONDAY = Date.parse(`${WEEK}T07:00:00Z`)
const items = syntheticRaid(NOW)
const frozenItems = JSON.stringify(items)

const u = (id: string, email: string, isOwner = false): RuleUser & { name: string } => ({ id, name: id, email, isCompany: true, isOwner, isHrLead: false, canViewDashboard: true })
const martin = u("Martin", "martin@lessthanzerobarbers.com", true)
const cosmin = u("Cosmin", "cosmin@lessthanzerobarbers.com", true)
const mario = u("Mario", "mario@lessthanzerobarbers.com")
const ravi = u("Ravi", "ravi@lessthanzerobarbers.com")

const meeting = (week = WEEK, heldOn: string | null = meetingDateFor(week)): RaidMeeting => ({
  id: 1, weekOf: week, meetingDate: meetingDateFor(week), heldAt: heldOn ? `${heldOn}T09:00:00.000Z` : null, chair: CHAIR,
  attendees: [CHAIR], apologies: [], agenda: null, agendaFrozenBy: null, minutes: [], outcomes: [], dismissedDuplicates: [],
})

function packed(at = MONDAY, week = WEEK): LoopState {
  const r = generatePack(items, [], { nowMs: at, weekOf: week, lastHeldAt: null, source: "test", origin: "martin-muse", actor: "Martin's Muse", onBehalfOf: "Martin" })
  assert.ok(r.ok)
  return { ...emptyLoop(), packs: [r.value.pack], audit: [r.value.audit] }
}

const r001Action = items.find((i) => i.ref === "R-001")!.actions[0].text
const body = (over: Record<string, unknown> = {}) => ({
  packId: `PACK-${WEEK}-v1`,
  submissionId: "cosmin-2026-12-15",
  onBehalfOf: "Cosmin",
  minutes: "Weekly RAID. Terminal discussed. Rota cover agreed.",
  decisions: [{ ref: "I-003", decision: "Replace the terminal", decisionMaker: "Martin", date: "2026-12-15", rationale: "Repair takes too long" }],
  actions: [{ ref: "R-001", owner: "Luke", due: "2026-12-22", text: "Confirm New Year cover with each site manager" }],
  updates: [{ ref: "A-002", kind: "update", note: "Review count recovering" }],
  newItems: [{ type: "R", area: "training", owner: "Ravi", title: "Assessor sickness delays January sign-offs" }],
  ...over,
})
const submit = (state: LoopState, b = body(), source: "cosmin-muse" | "mario-muse" = "cosmin-muse", nowMs = Date.parse("2026-12-15T12:00:00Z")) => {
  const p = parseSubmission(b, state.packs, source === "cosmin-muse" ? "Cosmin" : "Mario")
  assert.ok(p.ok, p.ok ? "" : p.error)
  const r = submitMinutes(state, p.value, { channel: "intake", source, submittedVia: source === "cosmin-muse" ? "Cosmin's Muse" : "Mario's Muse", actor: source, nowMs })
  assert.ok(r.ok, r.ok ? "" : r.error)
  return r.value
}

// --- pack -----------------------------------------------------------------------

test("pack: ID, version, supersedes, on-time vs late, audited", () => {
  const s = packed()
  const p1 = s.packs[0]
  assert.equal(p1.id, `PACK-${WEEK}-v1`)
  assert.equal(p1.timeliness, "on-time")
  assert.equal(p1.origin, "martin-muse")
  assert.equal(s.audit[0].action, "pack-generated")
  assert.match(s.audit[0].detail, new RegExp(p1.agenda.checksum))
  const v2 = generatePack(items, s.packs, { nowMs: Date.parse(`${meetingDateFor(WEEK)}T08:00:00Z`), weekOf: WEEK, lastHeldAt: null, source: "test", origin: "app", actor: "Cosmin", onBehalfOf: "Cosmin" })
  assert.ok(v2.ok)
  assert.equal(v2.value.pack.version, 2)
  assert.equal(v2.value.pack.supersedes, p1.id)
  assert.equal(v2.value.pack.timeliness, "late")
  assert.ok(Object.isFrozen(p1.agenda), "pack agenda is a frozen snapshot")
})

test("pack: Martin's Muse only on Martin's behalf; owner requests and export carry source/as-of", () => {
  const bad = generatePack(items, [], { nowMs: MONDAY, weekOf: WEEK, lastHeldAt: null, source: "test", origin: "martin-muse", actor: "Martin's Muse", onBehalfOf: "Cosmin" })
  assert.equal(bad.ok, false)
  const p = packed().packs[0]
  assert.equal(p.ownerRequests.length, 5)
  const txt = exportPack(p)
  for (const s of p.agenda.sections) assert.ok(txt.includes(s.title))
  assert.ok(txt.includes(p.id) && txt.includes(p.agenda.asOf) && txt.includes("Source: test"))
})

// --- intake auth + scope ------------------------------------------------------------

test("intake: signed per source, secrets by env var name only, scoped actions", () => {
  assert.equal(loopSecretEnv("cosmin-muse"), "RAID_INTAKE_SECRET_COSMIN_MUSE")
  const raw = JSON.stringify({ source: "cosmin-muse", action: "submit-minutes" })
  const ts = String(Math.floor(NOW / 1000))
  const ok = { source: "cosmin-muse", timestamp: ts, signature: signBody("s3cret", ts, raw), rawBody: raw, secret: "s3cret", nowMs: NOW }
  assert.equal(loopAuthFailure(ok), null)
  assert.equal(loopAuthFailure({ ...ok, secret: "other" })?.status, 401)
  assert.equal(loopAuthFailure({ ...ok, secret: undefined })?.reason, "Intake is not enabled for this source.")
  assert.equal(loopAuthFailure({ ...ok, source: "feeds" })?.status, 401)
  assert.equal(loopAuthFailure({ ...ok, timestamp: String(Math.floor(NOW / 1000) - 3600) })?.status, 401)
  assert.ok(parseLoopRequest(raw, "cosmin-muse").ok)
  const r1 = parseLoopRequest(JSON.stringify({ source: "mario-muse", action: "generate-pack" }), "mario-muse")
  assert.equal(r1.ok ? 0 : r1.status, 403)
  const r2 = parseLoopRequest(JSON.stringify({ source: "martin-muse", action: "submit-minutes" }), "martin-muse")
  assert.equal(r2.ok ? 0 : r2.status, 403)
  const r3 = parseLoopRequest(raw, "mario-muse")
  assert.equal(r3.ok ? 0 : r3.status, 400)
})

test("intake: payload validated; each Muse only on its own person's behalf", () => {
  const s = packed()
  assert.equal(parseSubmission(body({ onBehalfOf: "Martin" }), s.packs, "Cosmin").ok, false)
  assert.equal(parseSubmission(body({ packId: "PACK-1999-01-04-v1" }), s.packs, "Cosmin").ok, false)
  const p = parseSubmission(body({ actions: [{ ref: "R-001", owner: "Luke", due: "soon", text: "x" }], extra: "dropped" }), s.packs, "Cosmin")
  assert.ok(p.ok)
  assert.equal(p.value.rejected[0].path, "actions[0]")
  assert.equal(p.value.drafts.length, 3)
})

// --- idempotency + no change before approval ---------------------------------------------

test("submission: pending only; identical resubmission returns originals; other Muse dedupes", () => {
  const s0 = packed()
  const a = submit(s0)
  assert.equal(a.created.length, 4)
  assert.ok(a.created.every((p) => p.status === "pending"))
  assert.equal(JSON.stringify(items), frozenItems, "RAID log untouched by submission")
  const again = submit(a.state)
  assert.equal(again.replay, true)
  assert.equal(again.created.length, 0)
  assert.deepEqual(again.originals.map((p) => p.id).sort(), a.created.map((p) => p.id).sort())
  assert.equal(again.state.proposals.length, 4)
  assert.equal(again.state.audit.at(-1)!.action, "submission-replayed")
  const clash = parseSubmission(body({ minutes: "different" }), s0.packs, "Cosmin")
  assert.ok(clash.ok)
  assert.equal(submitMinutes(a.state, clash.value, { channel: "intake", source: "cosmin-muse", submittedVia: "Cosmin's Muse", actor: "x", nowMs: NOW }).ok, false)
  const m = submit(a.state, body({ submissionId: "mario-1", onBehalfOf: "Mario" }), "mario-muse")
  assert.equal(m.created.length, 0)
  assert.equal(m.originals.length, 4)
  assert.equal(m.minutesDuplicate, true)
  assert.equal(m.state.proposals.length, 4)
})

test("in-app import of line-grammar minutes uses the same contract", () => {
  const s = packed()
  const payload = payloadFromMinutesText("ACTION: R-001 | Luke | 2026-12-22 | Confirm New Year cover with each site manager\nnotes", s.packs[0].id, "import-1", "Cosmin")
  const p = parseSubmission(payload, s.packs, null)
  assert.ok(p.ok)
  const r = submitMinutes(s, p.value, { channel: "import", source: "in-app", submittedVia: "RAID app import", actor: "Cosmin", nowMs: NOW })
  assert.ok(r.ok)
  assert.equal(r.value.created[0].kind, "action")
  const viaIntake = submit(r.value.state)
  assert.equal(viaIntake.originals.some((o) => o.id === r.value.created[0].id), true, "intake dedupes against the import")
})

// --- approval -------------------------------------------------------------------------

test("approval: escalated/strategy needs Martin; chair approves the rest; audited; applies the rule", () => {
  const a = submit(packed())
  const decision = a.created.find((p) => p.kind === "decision")!
  const action = a.created.find((p) => p.kind === "action")!
  assert.equal(requiredApprover(decision, items, NOW), "ceo")
  assert.equal(requiredApprover(action, items, NOW), "chair")
  const ctx = (approver: typeof martin) => ({ meeting: meeting(), items, approver, nowMs: NOW })
  assert.equal(approveProposal(a.state, decision.id, ctx(cosmin)).ok, false)
  assert.equal(approveProposal(a.state, action.id, ctx(mario)).ok, false)
  const d = approveProposal(a.state, decision.id, ctx(martin))
  assert.ok(d.ok, d.ok ? "" : d.error)
  assert.equal(d.value.after!.decisions.at(-1)!.decision, "Replace the terminal")
  assert.match(d.value.after!.history.at(-1)!.reason, /via Cosmin's Muse for Cosmin, approved by Martin/)
  const ac = approveProposal(d.value.state, action.id, ctx(cosmin))
  assert.ok(ac.ok, ac.ok ? "" : ac.error)
  assert.equal(ac.value.proposal.status, "approved")
  assert.equal(ac.value.state.audit.at(-1)!.action, "proposal-approved")
  assert.equal(approveProposal(ac.value.state, action.id, ctx(cosmin)).ok, false, "can't apply twice")
  assert.equal(JSON.stringify(items), frozenItems, "approval returns a new item; the input log is not mutated")
})

test("approval needs the meeting held; reject keeps the record with reason; edit is audited", () => {
  const a = submit(packed())
  const action = a.created.find((p) => p.kind === "action")!
  assert.equal(approveProposal(a.state, action.id, { meeting: meeting(WEEK, null), items, approver: cosmin, nowMs: NOW }).ok, false)
  assert.equal(rejectProposal(a.state, action.id, "Cosmin", " ", NOW).ok, false)
  const rj = rejectProposal(a.state, action.id, "Cosmin", "Already covered", NOW)
  assert.ok(rj.ok)
  assert.equal(rj.value.state.proposals.find((p) => p.id === action.id)!.reason, "Already covered")
  assert.equal(rj.value.state.proposals.length, 4)
  const nu = a.created.find((p) => p.kind === "new-item")!
  assert.equal(editProposal(a.state, nu.id, { ref: "R-001" }, "Cosmin", NOW).ok, false)
  const e = editProposal(a.state, nu.id, { title: "Assessor sickness delays Jan sign-offs" }, "Cosmin", NOW)
  assert.ok(e.ok)
  assert.equal(e.value.proposal.edits.length, 1)
  assert.equal(e.value.proposal.original.title, "Assessor sickness delays January sign-offs")
  assert.equal(e.value.state.audit.at(-1)!.action, "proposal-edited")
  assert.equal(editProposal(rj.value.state, action.id, { text: "x" }, "Cosmin", NOW).ok, false, "decided proposals can't be edited")
})

test("dedupe warnings at approval block re-applying existing work", () => {
  const s = submit(
    packed(),
    body({
      decisions: [],
      updates: [],
      actions: [{ ref: "R-001", owner: "Luke", due: "2026-12-22", text: r001Action }],
      newItems: [{ type: "I", area: "customer", owner: "Mario", title: items.find((i) => i.ref === "I-005")!.title }],
    }),
  )
  for (const p of s.created) {
    const w = dedupeWarnings(p, items, s.state.proposals)
    assert.ok(w.some((x) => x.level === "block"), `${p.kind} should warn`)
    assert.equal(approveProposal(s.state, p.id, { meeting: meeting(), items, approver: martin, nowMs: NOW }).ok, false)
  }
})

// --- cadence proof across the loop ------------------------------------------------------------

test("loop proof: full loop done, then missing pack / minutes / approval / carry-over exceptions", () => {
  const prev = weekOf(NOW - 7 * 86_400_000) // 2026-12-07
  let s = packed(Date.parse(`${prev}T07:00:00Z`), prev)
  s = submit(s, body({ packId: `PACK-${prev}-v1`, submissionId: "prev", decisions: [], updates: [], newItems: [] }), "cosmin-muse", Date.parse(`${meetingDateFor(prev)}T12:00:00Z`)).state
  const act = s.proposals[0]
  const ap = approveProposal(s, act.id, { meeting: meeting(prev), items, approver: cosmin, nowMs: Date.parse(`${meetingDateFor(prev)}T15:00:00Z`) })
  assert.ok(ap.ok)
  const after = items.map((i) => (i.ref === ap.value.after!.ref ? ap.value.after! : i))
  const next = generatePack(after, ap.value.state.packs, { nowMs: MONDAY, weekOf: WEEK, lastHeldAt: null, source: "test", origin: "app", actor: "RAID app", onBehalfOf: "Martin" })
  assert.ok(next.ok)
  const full: LoopState = { ...ap.value.state, packs: [...ap.value.state.packs, next.value.pack] }
  const weeks = loopProof(full, [meeting(prev), meeting(WEEK)], prev, NOW)
  const p = weeks.find((w) => w.weekOf === prev)!
  assert.deepEqual([p.pack.status, p.meeting.status, p.minutes.status, p.approval.status, p.carried.status], ["done", "done", "done", "done", "done"])
  assert.equal(p.exceptions.length, 0)
  assert.equal(weeks.find((w) => w.weekOf === WEEK)!.minutes.status, "pending", "held Tuesday; minutes due by Thursday")
  const cur = loopProof(full, [meeting(prev), meeting(WEEK)], prev, NOW + 86_400_000).find((w) => w.weekOf === WEEK)!
  assert.equal(cur.minutes.status, "missing", "still no minutes on Friday")
  assert.ok(cur.exceptions.some((e) => e.kind === "minutes-missing" && !e.routeTo.includes("martin@lessthanzerobarbers.com") && e.routeTo.includes("cosmin@lessthanzerobarbers.com")))

  const noPack = loopProof(emptyLoop(), [], WEEK, NOW)[0]
  assert.ok(noPack.exceptions.some((e) => e.kind === "pack-missing"))
  assert.ok(noPack.exceptions.some((e) => e.kind === "meeting-missed"))

  const pending = submit(packed(), body(), "cosmin-muse", Date.parse("2026-12-14T09:00:00Z")).state
  const pw = loopProof(pending, [meeting()], WEEK, NOW)[0]
  assert.equal(pw.approval.status, "late")
  assert.ok(pw.exceptions.some((e) => e.kind === "approval-overdue"))

  const notCarried = loopProof(ap.value.state, [meeting(prev), meeting(WEEK)], prev, NOW).find((w) => w.weekOf === prev)!
  assert.ok(notCarried.exceptions.some((e) => e.kind === "not-carried"), "approved, but no next pack generated by its due date")
})

// --- access ------------------------------------------------------------------------------

test("roles: who generates, imports, sees proposals and exceptions", () => {
  assert.ok(canGeneratePack(martin) && canGeneratePack(cosmin))
  assert.equal(canGeneratePack(mario), false)
  assert.ok(canImportMinutes(mario) && canImportMinutes(cosmin))
  assert.equal(canImportMinutes(ravi), false)
  const a = submit(packed())
  const m = submit(a.state, body({ submissionId: "m2", onBehalfOf: "Mario", decisions: [], actions: [], updates: [{ ref: "I-005", kind: "update", note: "Chasing Google" }], newItems: [] }), "mario-muse")
  assert.equal(visibleProposals(mario, m.state).length, 1)
  assert.equal(visibleProposals(martin, m.state).length, 5)
  assert.equal(visibleProposals(ravi, m.state).length, 0)
  const weeks = loopProof(m.state, [], WEEK, NOW)
  assert.ok(visibleLoopExceptions(cosmin, weeks).length > 0)
  assert.equal(visibleLoopExceptions(mario, weeks).length, 0)
})
