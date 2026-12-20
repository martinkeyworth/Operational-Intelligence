import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { buildFactPack, factByKey, type FactInput } from "../lib/muse/fact-pack-shared"
import { fallbackNarrative, narrativeSchema, validateNarrative, type Narrative } from "../lib/muse/narrative-shared"
import { looksLikeProviderError, sanitizeStoredAiText, newCorrelationId } from "../lib/muse/sanitize-shared"
import { MUSE_SYSTEM_PROMPT, museTaskPrompt, PROMPT_VERSION } from "../lib/muse/prompts-shared"
import { evaluateOutcome, rankRaidFocus, reviewProposal, socialFunnel } from "../lib/muse/loop-shared"

const base: FactInput[] = [
  { key: "group.takings", area: "Revenue", scope: { kind: "group" }, label: "Group takings", unit: "GBP", actual: 12500, target: 14000, previous: 12000, better: "up", period: "w/e 2026-12-19", source: "weekly_takings", recordIds: ["wt:1"], freshness: "fresh", sampleSize: 11 },
  { key: "group.bookings", area: "Capacity", scope: { kind: "group" }, label: "Bookings", unit: "count", actual: null, period: "w/e 2026-12-19", source: "feeds", freshness: "missing" },
]
const pack = buildFactPack(base, { weekEnding: "2026-12-19", generatedAt: "2026-12-20T00:00:00Z" })
const takings = factByKey(pack, "group.takings")!
const bookings = factByKey(pack, "group.bookings")!
const ctx = { pack, owners: ["Cosmin", "Martin"], todayISO: "2026-12-20" }

function narrative(over: Partial<Narrative> = {}): Narrative {
  return {
    headline: { text: "Group takings were £12,500.00 against a £14,000.00 target.", factIds: [takings.id] },
    hardFacts: [{ text: "Variance to target is -£1,500.00.", factIds: [takings.id] }],
    drivers: [],
    contradictions: [],
    unknowns: [],
    decisions: [],
    actions: [],
    ...over,
  }
}

test("fact pack: stable IDs, variance computed in code, versioned hash", () => {
  assert.equal(takings.id, "F001")
  assert.equal(takings.variance, -1500)
  assert.equal(takings.wowDelta, 500)
  assert.equal(takings.status, "behind")
  assert.match(pack.version, /^muse-facts\//)
  assert.equal(pack.hash, buildFactPack(base, { weekEnding: "2026-12-19", generatedAt: "2026-12-21T00:00:00Z" }).hash)
})

test("fact pack: missing data is explicit insufficient data, never on target", () => {
  assert.equal(bookings.missing, true)
  assert.equal(bookings.status, "insufficient-data")
  assert.equal(bookings.actual, null)
  assert.equal(pack.coverage.missing, 1)
})

test("validation: grounded narrative passes", () => {
  assert.deepEqual(validateNarrative(narrative(), ctx), [])
})

test("validation: invented number is rejected", () => {
  const errs = validateNarrative(narrative({ hardFacts: [{ text: "Takings rose 37% week on week.", factIds: [takings.id] }] }), ctx)
  assert.ok(errs.some((e) => e.code === "invented-number"))
})

test("validation: citation to a non-existent fact is rejected", () => {
  const errs = validateNarrative(narrative({ hardFacts: [{ text: "Takings were behind target.", factIds: ["F099"] }] }), ctx)
  assert.ok(errs.some((e) => e.code === "unknown-fact"))
})

test("validation: unknown owner and bad dates rejected", () => {
  const errs = validateNarrative(
    narrative({
      actions: [{ title: "Fill Tuesday gaps", owner: "Nobody", baselineFactId: takings.id, successMetricFactId: takings.id, dueDate: "2020-01-01", reviewDate: "2020-01-02", effort: "S", expectedImpact: "More takings", factIds: [takings.id] }],
    }),
    ctx,
  )
  assert.ok(errs.some((e) => e.code === "bad-owner"))
  assert.ok(errs.some((e) => e.code === "bad-date"))
})

test("fallback: deterministic narrative is schema-valid and passes its own validation", () => {
  for (const kind of ["coo", "ceo"] as const) {
    const n = fallbackNarrative(pack, kind)
    assert.ok(narrativeSchema.safeParse(n).success)
    assert.deepEqual(validateNarrative(n, ctx), [])
  }
  const coo = fallbackNarrative(pack, "coo")
  assert.ok(coo.unknowns.some((u) => u.factIds.includes(bookings.id) && /insufficient data/.test(u.text)))
  assert.ok(!JSON.stringify(coo).includes("100%"))
})

test("sanitize: stored provider/free-tier errors never shown", () => {
  const stored = "AI analysis could not be generated this week (Free tier credits exhausted for openai/gpt-5.4-mini, status 402)."
  assert.equal(looksLikeProviderError(stored), true)
  assert.equal(sanitizeStoredAiText(stored), null)
  assert.equal(sanitizeStoredAiText("Woodseats takings fell £200 against target."), "Woodseats takings fell £200 against target.")
  assert.match(newCorrelationId(0, () => 0.5), /^muse-0-/)
})

test("no-RAG guard: prompts and preview AI UI contain no RAG wording", () => {
  const rag = /\bRAG\b|\bred\/amber\/green\b|\b(red|amber|green) (status|band|rating)\b/i
  assert.doesNotMatch(MUSE_SYSTEM_PROMPT, rag)
  assert.doesNotMatch(museTaskPrompt({ kind: "coo", packJson: JSON.stringify(pack), owners: ctx.owners, todayISO: ctx.todayISO, horizonDays: 28 }), rag)
  assert.doesNotMatch(museTaskPrompt({ kind: "ceo", packJson: JSON.stringify(pack), owners: ctx.owners, todayISO: ctx.todayISO, horizonDays: 28 }), rag)
  assert.match(PROMPT_VERSION, /^muse-prompt\//)
  for (const f of ["components/muse/narrative-card.tsx", "components/muse/fact-table.tsx", "app/muse/page.tsx", "components/ai-commentary.tsx", "lib/raid-ai.ts", "lib/muse/fact-pack-shared.ts"]) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8")
    assert.doesNotMatch(src.replace(/\/\/.*$/gm, ""), /["'`][^"'`]*\bRAG\b[^"'`]*["'`]/, f)
  }
})

test("RAID coach: may return zero items, ranks by exposure/age/dependency", () => {
  assert.deepEqual(rankRaidFocus([]), [])
  assert.deepEqual(rankRaidFocus([{ ref: "R1", title: "Low", exposure: 1, ageDays: 2, dependents: 0, live: true }]), [])
  const ranked = rankRaidFocus([
    { ref: "R1", title: "Old", exposure: 3, ageDays: 40, dependents: 0, live: true },
    { ref: "R2", title: "High", exposure: 5, ageDays: 5, dependents: 2, live: true },
    { ref: "R3", title: "Closed", exposure: 5, ageDays: 90, dependents: 5, live: false },
  ])
  assert.deepEqual(ranked.map((r) => r.ref), ["R2", "R1"])
})

test("closed loop: proposals need baseline, metric, dedupe and human approval", () => {
  const a = { title: "Fill Tuesday afternoon gaps", owner: "Cosmin", baselineFactId: takings.id, successMetricFactId: takings.id, dueDate: "2026-12-27", reviewDate: "2027-01-10", effort: "S" as const, expectedImpact: "Higher takings", factIds: [takings.id] }
  assert.deepEqual(reviewProposal(a, { pack, open: [], approvedBy: null }), { ok: false, reason: "not-approved", detail: "Awaiting human approval" })
  assert.equal(reviewProposal({ ...a, baselineFactId: bookings.id }, { pack, open: [], approvedBy: "Martin" }).ok, false)
  const dup = reviewProposal(a, { pack, open: [{ ref: "A-12", title: "Fill tuesday afternoon gaps at Soresby" }], approvedBy: "Martin" })
  assert.equal(dup.ok, false)
  assert.equal(reviewProposal(a, { pack, open: [], approvedBy: "Martin" }).ok, true)
})

test("closed loop: outcome evaluation vs baseline", () => {
  const o = { better: "up" as const, completed: true, todayISO: "2027-01-10", reviewDate: "2027-01-10" }
  assert.equal(evaluateOutcome({ ...o, baseline: 100, current: 110 }), "worked")
  assert.equal(evaluateOutcome({ ...o, baseline: 100, current: 100.5 }), "no-effect")
  assert.equal(evaluateOutcome({ ...o, baseline: 100, current: 90 }), "harmful")
  assert.equal(evaluateOutcome({ ...o, completed: false, baseline: 100, current: 110 }), "not-done")
  assert.equal(evaluateOutcome({ ...o, todayISO: "2027-01-01", baseline: 100, current: 110 }), "too-early")
  assert.equal(evaluateOutcome({ ...o, baseline: null, current: 110 }), "insufficient-data")
})

test("social funnel: attribution unavailable when funnel data missing", () => {
  const f = socialFunnel(pack)
  assert.equal(f.attribution, "unavailable")
  assert.ok(f.stages.every((s) => s.value === null))
  assert.ok(f.reason.length > 0)
})
