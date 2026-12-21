import { test } from "node:test"
import assert from "node:assert/strict"
import {
  CHAIR_TERMS,
  allowedNextStages,
  approvalHash,
  canMarkSent,
  canTransition,
  classifyReply,
  isApprover,
  isChaseable,
  mapLegacyStage,
  missingHireFields,
  planCrawlLoad,
  planOnboarding,
  renderOutreach,
  type ApprovalRecord,
  type HireDetails,
} from "../lib/recruitment/pipeline-shared"

const P = { name: "Sam", workLiked: "your skin fades", shop: "Sam's Shop", channel: "Instagram" }
const R = { candidateId: 9, channel: "Instagram", handle: "@sam.cuts" }

function approval(text: string, over: Partial<ApprovalRecord> = {}): ApprovalRecord {
  return {
    id: 1,
    candidateId: 9,
    channel: R.channel,
    handle: R.handle,
    text,
    hash: approvalHash(R, text),
    approvedByEmail: "martin@lessthanzerobarbers.com",
    approvedAt: "2026-12-21T10:00:00Z",
    revokedAt: null,
    sentAt: null,
    ...over,
  }
}

test("template contains every chair term verbatim and nothing else numeric", () => {
  const r = renderOutreach(P)
  assert.ok(r.ok)
  if (!r.ok) return
  for (const t of CHAIR_TERMS) assert.ok(r.text.includes(t), t)
  const numbers = r.text.match(/\d+/g) ?? []
  assert.deepEqual([...new Set(numbers)].sort(), ["20", "80"])
  assert.match(r.text, /reply INTERESTED and Luke or Cosmin will set up a short call/)
  assert.match(r.text, /reply NOT INTERESTED and we won't chase you/)
  assert.match(r.text, /CEO, Less Than Zero Barbers$/)
  assert.ok(r.text.includes("Hi Sam,") && r.text.includes("at Sam's Shop on Instagram") && r.text.includes("your skin fades"))
})

test("template omits the shop clause when no shop and refuses missing fields", () => {
  const r = renderOutreach({ ...P, shop: null })
  assert.ok(r.ok && !r.text.includes(" at "))
  const bad = renderOutreach({ name: "Sam", shop: null })
  assert.deepEqual(bad.ok ? [] : bad.missing, ["workLiked", "channel"])
})

test("stage transitions follow Connected -> Interested/Not interested -> Interview -> Rejected/Hired", () => {
  assert.deepEqual(allowedNextStages("Connected"), ["Interested", "Not interested"])
  assert.ok(canTransition("Interested", "Interview"))
  assert.ok(canTransition("Interview", "Hired") && canTransition("Interview", "Rejected"))
  assert.ok(!canTransition("Connected", "Hired"))
  assert.ok(!canTransition("Hired", "Connected") && !canTransition("Rejected", "Interview"))
})

test("Not interested is never chased", () => {
  assert.equal(isChaseable("Not interested"), false)
  assert.equal(isChaseable("Rejected"), false)
  assert.equal(isChaseable("Hired"), false)
  assert.equal(isChaseable("Connected"), true)
})

test("legacy Contacted maps to Connected; other legacy values mapped without loss", () => {
  assert.deepEqual(mapLegacyStage("Contacted", "Active"), { stage: "Connected", note: null })
  assert.equal(mapLegacyStage("Interview", "Rejected").stage, "Rejected")
  assert.equal(mapLegacyStage("Contacted", "Withdrawn").stage, "Not interested")
  assert.equal(mapLegacyStage("Offer", "Active").stage, "Interview")
  assert.ok(mapLegacyStage("Offer", "Active").note)
  assert.equal(mapLegacyStage("Hired", "Active").stage, "Hired")
})

test("the 7 live legacy candidates all map to Connected", () => {
  const live = Array.from({ length: 7 }, () => mapLegacyStage("Contacted", "Active").stage)
  assert.deepEqual(live, Array(7).fill("Connected"))
})

test("reply classification", () => {
  assert.equal(classifyReply("INTERESTED"), "Interested")
  assert.equal(classifyReply("yes interested!"), "Interested")
  assert.equal(classifyReply("Not interested, thanks"), "Not interested")
  assert.equal(classifyReply("maybe later"), null)
})

test("only Martin is an approver", () => {
  assert.ok(isApprover("Martin@lessthanzerobarbers.com"))
  assert.ok(!isApprover("cosmin@lessthanzerobarbers.com"))
  assert.ok(!isApprover("luke@lessthanzerobarbers.com"))
})

test("send gate: exact approved recipient + text passes once", () => {
  const r = renderOutreach(P)
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual(canMarkSent({ approval: approval(r.text), recipient: R, text: r.text, stage: "Connected" }), { ok: true, approvalId: 1 })
})

test("send gate: refuses with no approval, non-Martin, revoked, already sent", () => {
  const text = "hello"
  const base = { recipient: R, text, stage: "Connected" as const }
  assert.equal(canMarkSent({ ...base, approval: null }).ok, false)
  assert.equal(canMarkSent({ ...base, approval: approval(text, { approvedByEmail: "cosmin@lessthanzerobarbers.com" }) }).ok, false)
  assert.equal(canMarkSent({ ...base, approval: approval(text, { revokedAt: "x" }) }).ok, false)
  assert.equal(canMarkSent({ ...base, approval: approval(text, { sentAt: "x" }) }).ok, false)
})

test("send gate: any change to text, handle or channel needs re-approval", () => {
  const a = approval("hello")
  assert.equal(canMarkSent({ approval: a, recipient: R, text: "hello ", stage: "Connected" }).ok, false)
  assert.equal(canMarkSent({ approval: a, recipient: { ...R, handle: "@other" }, text: "hello", stage: "Connected" }).ok, false)
  assert.equal(canMarkSent({ approval: a, recipient: { ...R, channel: "TikTok" }, text: "hello", stage: "Connected" }).ok, false)
  assert.equal(canMarkSent({ approval: a, recipient: { ...R, candidateId: 10 }, text: "hello", stage: "Connected" }).ok, false)
})

test("send gate: tampered stored approval is rejected", () => {
  const a = approval("hello", { text: "goodbye" })
  assert.equal(canMarkSent({ approval: a, recipient: R, text: "hello", stage: "Connected" }).ok, false)
})

test("send gate: Not interested candidate cannot be messaged even with approval", () => {
  assert.equal(canMarkSent({ approval: approval("hello"), recipient: R, text: "hello", stage: "Not interested" }).ok, false)
})

const empty: HireDetails = {
  jobRole: null, siteId: null, managerUserId: null, email: null, emergencyContactName: null,
  emergencyContactPhone: null, startDate: null, employmentType: null, barberSplitPct: null, careerPath: null,
}

test("Hired with nothing captured flags every field and creates nothing", () => {
  const p = planOnboarding("Sam", "Hired", empty)
  assert.equal(p.ok, false)
  assert.deepEqual(missingHireFields(empty).length, 9)
})

test("onboarding refuses unless Hired", () => {
  const full: HireDetails = { ...empty, jobRole: "Barber", siteId: 1, startDate: "2027-01-04", employmentType: "salaried-training-assessor" }
  assert.equal(planOnboarding("Sam", "Interview", full).ok, false)
})

test("onboarding with core fields creates inactive record and still flags the rest", () => {
  const d: HireDetails = { ...empty, jobRole: "Barber", siteId: 3, startDate: "2027-01-04", employmentType: "self-employed-split" }
  const p = planOnboarding(" Sam ", "Hired", d)
  assert.ok(p.ok)
  if (!p.ok) return
  assert.equal(p.barber.name, "Sam")
  assert.equal(p.barber.active, false)
  assert.equal(p.barber.barberPct, null)
  assert.deepEqual(p.missing.sort(), ["barberSplitPct", "careerPath", "email", "emergencyContactName", "emergencyContactPhone", "managerUserId"].sort())
})

test("split above 80% or on salaried is rejected", () => {
  const base: HireDetails = { ...empty, jobRole: "Barber", siteId: 1, startDate: "2027-01-04", employmentType: "self-employed-split" }
  assert.equal(planOnboarding("Sam", "Hired", { ...base, barberSplitPct: 85 }).ok, false)
  assert.equal(planOnboarding("Sam", "Hired", { ...base, barberSplitPct: 80 }).ok, true)
  assert.equal(planOnboarding("Sam", "Hired", { ...base, employmentType: "salaried-training-assessor", barberSplitPct: 60 }).ok, false)
})

test("crawl load plan for the 21 Dec candidates: insert at Connected, flag missing, never sendable", () => {
  const crawl = ["Rowan Stancer", "Sam's Mobile", "Trimz by Kenzo"].map((name) => ({
    name, handle: null, channel: null, location: null, sourceCrawlDate: "2026-12-21", workLiked: null, shop: null,
  }))
  const plan = planCrawlLoad(crawl, [{ name: "Finn Wattam", handle: null }])
  assert.equal(plan.length, 3)
  for (const row of plan) {
    assert.equal(row.action, "insert")
    assert.equal(row.stage, "Connected")
    assert.equal(row.sendable, false)
    assert.deepEqual(row.missing, ["handle", "channel", "location", "specific work liked"])
  }
})

test("crawl load skips duplicates by name or handle", () => {
  const plan = planCrawlLoad(
    [
      { name: "finn  wattam", handle: null, channel: null, location: null, sourceCrawlDate: "2026-12-21", workLiked: null, shop: null },
      { name: "New", handle: "@x", channel: "Instagram", location: "Sheffield", sourceCrawlDate: "2026-12-21", workLiked: "fades", shop: null },
      { name: "New 2", handle: "@X", channel: "Instagram", location: null, sourceCrawlDate: "2026-12-21", workLiked: null, shop: null },
    ],
    [{ name: "Finn Wattam", handle: null }],
  )
  assert.deepEqual(plan.map((p) => p.action), ["skip-duplicate", "insert", "skip-duplicate"])
})
