import { test } from "node:test"
import assert from "node:assert/strict"
import { canonicalJson } from "../lib/muse/canonical-shared"
import { buildFactPack, factByKey, factPackContentHash, type BridgeSpec, type FactInput, type FactPack } from "../lib/muse/fact-pack-shared"
import { ROLE_TYPES, buildManifest, parseSubmission, signIntakeBody, signManifest, validateSubmission, type Manifest } from "../lib/muse/intake-shared"
import { MemoryIntakeStore } from "../lib/muse/intake-memory-shared"
import { handleApiSubmission, handleCreateToken, handleExport, type IntakeDeps } from "../lib/muse/intake-handler-shared"

const SECRET = "s".repeat(40)
const NOW = Date.parse("2026-12-20T10:00:00Z")
const WEEK = "2026-12-19"

/** Inputs shaped like lib/muse/inputs.ts: feed facts carry asOf = load time. */
function inputs(asOf: string): FactInput[] {
  return [
    { key: "group.revenue", area: "Revenue", scope: { kind: "group" }, label: "Group takings", unit: "GBP", actual: 12500, target: 14000, previous: 12000, period: `w/e ${WEEK}`, source: "Weekly takings", recordIds: ["wt:2", "wt:1"], sampleSize: 11 },
    { key: "shop.1.revenue", area: "Revenue", scope: { kind: "shop", id: "1", name: "Soresby" }, label: "Soresby takings", unit: "GBP", actual: 5000, target: 6000, period: `w/e ${WEEK}`, source: "Weekly takings", recordIds: ["wt:site:1"] },
    { key: "shop.2.revenue", area: "Revenue", scope: { kind: "shop", id: "2", name: "Cavendish" }, label: "Cavendish takings", unit: "GBP", actual: 7500, target: 8000, period: `w/e ${WEEK}`, source: "Weekly takings", recordIds: ["wt:site:2"] },
    { key: "feed.people.headcount", area: "People", scope: { kind: "group" }, label: "Headcount", unit: "count", actual: 12, period: "last 7 days", source: "Internal", recordIds: ["barbers:active"], asOf, freshness: "live" },
    { key: "feed.training.overdue", area: "Training", scope: { kind: "group" }, label: "Overdue training", unit: "count", actual: 3, period: "last 7 days", source: "Internal", recordIds: ["lp:2", "lp:9"], asOf, freshness: "live" },
    { key: "group.bookings", area: "Capacity", scope: { kind: "group" }, label: "Bookings", unit: "count", actual: null, period: `w/e ${WEEK}`, source: "feeds", freshness: "missing" },
  ]
}
const bridges: BridgeSpec[] = [{ id: "revenue-bridge", label: "Shop takings to group", stepKeys: [{ label: "Soresby", key: "shop.1.revenue" }, { label: "Cavendish", key: "shop.2.revenue" }], totalKey: "group.revenue" }]

const build = (list: FactInput[], nowMs: number) => buildFactPack(list, { weekEnding: WEEK, generatedAt: new Date(nowMs).toISOString(), bridges })

/** Same object with keys in reverse insertion order (recursively). */
function reverseKeys<T>(v: T): T {
  if (Array.isArray(v)) return v.map(reverseKeys) as T
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as object).reverse().map(([k, x]) => [k, reverseKeys(x)])) as T
  return v
}

const viewer = { userId: "u1", name: "Cosmin", role: "coo" as const }

/** Like production: every load() rebuilds the pack, at a later time, with rows in a different order. */
function liveDeps(store: MemoryIntakeStore, mutate?: (list: FactInput[], call: number) => FactInput[]): IntakeDeps & { calls: () => number } {
  let call = 0
  return {
    secret: SECRET,
    store,
    calls: () => call,
    load: async () => {
      const at = NOW + call * 37 * 60_000
      let list = inputs(new Date(at).toISOString())
      if (call % 2 === 1) list = [...list].reverse().map(reverseKeys)
      if (mutate) list = mutate(list, call)
      call++
      const pack = build(list, at)
      return { pack, owners: ["Cosmin", "Martin"], open: [], raidRefs: [], todayISO: "2026-12-20" }
    },
  }
}

function narrativeFor(pack: FactPack) {
  const F = factByKey(pack, "group.revenue")!.id
  return {
    headline: { text: "Group takings were £12,500.00 against a £14,000.00 target.", factIds: [F] },
    hardFacts: [{ text: "Variance to target is -£1,500.00.", factIds: [F] }],
    drivers: [], contradictions: [], unknowns: [], decisions: [], actions: [],
  }
}

async function post(deps: IntakeDeps, token: string, body: string) {
  const ts = String(Math.floor(NOW / 1000))
  const key = "idem-key-hash-000001"
  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${token}`,
    "x-muse-timestamp": ts,
    "x-muse-idempotency-key": key,
    "x-muse-signature": signIntakeBody(token, ts, key, body),
  }
  return handleApiSubmission({ header: (n) => headers[n] ?? null, rawBody: body, clientKey: "9.9.9.9", nowMs: NOW }, deps)
}

async function exportThenSubmit(mutate?: (list: FactInput[], call: number) => FactInput[]) {
  const store = new MemoryIntakeStore()
  const deps = liveDeps(store, mutate)
  const exp = await handleExport(viewer, deps, NOW)
  assert.ok(exp.ok)
  const file = JSON.parse(exp.bundle.file)
  const tok = await handleCreateToken(viewer, deps, NOW)
  assert.ok(tok.ok)
  const exportedPack = build(inputs(new Date(NOW).toISOString()), NOW)
  const body = JSON.stringify({ schemaVersion: "muse-intake/1.0.0", manifest: file.manifest, manifestSignature: file.manifestSignature, submissionType: "coo", muse: { name: "Cosmin Muse" }, narrative: narrativeFor(exportedPack) })
  const r = await post(deps, tok.token, body)
  return { r, file, store, deps }
}

// ---- KEY REGRESSION: unchanged export -> Muse -> submit round trip --------------

test("round trip: an unchanged exported pack is accepted on submit even though the pack is rebuilt later in a different order", async () => {
  const { r, file, store, deps } = await exportThenSubmit()
  assert.ok(deps.calls() >= 3, "export, token and submit each rebuilt the pack")
  assert.ok(r.ok, `expected acceptance, got ${JSON.stringify(r)}`)
  assert.equal(r.status, 201)
  const [draft] = await store.listDrafts()
  assert.equal(draft.status, "pending")
  assert.equal(draft.factPackHash, file.manifest.factPackHash, "stored draft is bound to the exported hash")
})

// ---- order independence -----------------------------------------------------

test("same facts with reordered object keys and reordered facts array produce the identical hash and IDs", () => {
  const asOf = "2026-12-20T10:00:00.000Z"
  const a = build(inputs(asOf), NOW)
  const b = build([...inputs(asOf)].reverse().map(reverseKeys), NOW)
  assert.equal(a.hash, b.hash)
  assert.deepEqual(a.facts.map((f) => [f.key, f.id]), b.facts.map((f) => [f.key, f.id]))
  assert.equal(factPackContentHash({ weekEnding: WEEK, facts: [...a.facts].reverse().map(reverseKeys), bridges: a.bridges.map(reverseKeys) }), a.hash)
  assert.equal(canonicalJson({ b: [1, { y: 2, x: 1 }], a: "z" }), canonicalJson(reverseKeys({ b: [1, { y: 2, x: 1 }], a: "z" })))
})

// ---- volatile metadata --------------------------------------------------------

test("different volatile metadata (asOf, generatedAt, manifest time/nonce) produce the identical hash", () => {
  const a = build(inputs("2026-12-20T09:00:00.000Z"), Date.parse("2026-12-20T09:00:00Z"))
  const b = build(inputs("2026-12-20T23:59:59.999Z"), Date.parse("2026-12-21T05:00:00Z"))
  assert.notEqual(a.generatedAt, b.generatedAt)
  assert.notEqual(factByKey(a, "feed.people.headcount")!.asOf, factByKey(b, "feed.people.headcount")!.asOf)
  assert.equal(a.hash, b.hash)
  const m1 = buildManifest({ pack: a, issuer: { userId: "u1", role: "coo" }, nowMs: NOW, nonce: "nonce-aaaaaaaa" })
  const m2 = buildManifest({ pack: b, issuer: { userId: "u2", role: "ceo" }, nowMs: NOW + 3_600_000, nonce: "nonce-bbbbbbbb" })
  assert.equal(m1.factPackHash, m2.factPackHash)
  const undef = build(inputs("x").map((i) => ({ ...i, note: undefined })), NOW)
  const nul = build(inputs("x").map((i) => ({ ...i, note: null })), NOW)
  assert.equal(undef.hash, nul.hash, "missing optional field and null hash the same")
})

test("canonicaliser normalises numbers and strings consistently", () => {
  assert.equal(canonicalJson({ n: -0 }), canonicalJson({ n: 0 }))
  assert.equal(canonicalJson({ n: Number.NaN, i: Infinity }), '{"i":null,"n":null}')
  assert.equal(canonicalJson({ s: "Cafe\u0301" }), canonicalJson({ s: "Caf\u00e9" }))
  assert.equal(canonicalJson({ a: undefined, b: null }), '{"b":null}')
  assert.equal(canonicalJson({ d: new Date("2026-12-20T10:00:00Z") }), '{"d":"2026-12-20T10:00:00.000Z"}')
})

// ---- genuinely changed content still changes the hash and is rejected -----------

test("changing any actual fact content changes the hash", () => {
  const asOf = "2026-12-20T10:00:00.000Z"
  const h = build(inputs(asOf), NOW).hash
  const tweak = (f: (i: FactInput) => FactInput) => build(inputs(asOf).map((i) => (i.key === "group.revenue" ? f(i) : i)), NOW).hash
  const variants = [
    tweak((i) => ({ ...i, actual: 12500.01 })),
    tweak((i) => ({ ...i, target: 14001 })),
    tweak((i) => ({ ...i, previous: null })),
    tweak((i) => ({ ...i, label: "Group takings (gross)" })),
    tweak((i) => ({ ...i, recordIds: [...(i.recordIds ?? []), "wt:3"] })),
    tweak((i) => ({ ...i, freshness: "stale" })),
    tweak((i) => ({ ...i, note: "late return" })),
    build(inputs(asOf).filter((i) => i.key !== "shop.2.revenue"), NOW).hash,
    buildFactPack(inputs(asOf), { weekEnding: "2026-12-12", generatedAt: asOf, bridges }).hash,
  ]
  for (const [n, v] of variants.entries()) assert.notEqual(v, h, `variant ${n} must change the hash`)
  assert.equal(new Set(variants).size, variants.length)
})

test("round trip with genuinely changed facts at submit is still rejected as a stale pack", async () => {
  const { r, store } = await exportThenSubmit((list, call) => (call >= 2 ? list.map((i) => (i.key === "shop.1.revenue" ? { ...i, actual: 5001 } : i)) : list))
  assert.equal(r.ok, false)
  assert.equal(r.status, 422)
  assert.ok(!r.ok && r.errors?.some((e) => e.code === "stale-pack"))
  assert.equal((await store.listDrafts()).length, 0)
})

test("tampered hash, bad signature and retired 1.0.0 packs are still rejected", () => {
  const pack = build(inputs("2026-12-20T10:00:00.000Z"), NOW)
  const manifest = buildManifest({ pack, issuer: { userId: "u1", role: "coo" }, nowMs: NOW, nonce: "nonce12345" })
  const ctx = { secret: SECRET, nowMs: NOW, pack, owners: ["Cosmin"], open: [], raidRefs: [], todayISO: "2026-12-20", allowedTypes: ROLE_TYPES.coo, token: null }
  const sub = (m: Manifest, sig = signManifest(SECRET, m)) => {
    const p = parseSubmission(JSON.stringify({ schemaVersion: "muse-intake/1.0.0", manifest: m, manifestSignature: sig, submissionType: "coo", muse: { name: "Cosmin Muse" }, narrative: narrativeFor(pack) }))
    assert.ok(p.ok)
    return validateSubmission(p.value, ctx).map((e) => e.code)
  }
  assert.deepEqual(sub(manifest), [])
  assert.deepEqual(sub({ ...manifest, factPackHash: "0".repeat(16) }, signManifest(SECRET, manifest)), ["bad-signature"], "edited hash breaks the signature")
  assert.deepEqual(sub({ ...manifest, factPackHash: "0".repeat(16) }), ["stale-pack"], "re-signed wrong hash is still a mismatch")
  assert.deepEqual(sub(manifest, signManifest("x".repeat(40), manifest)), ["bad-signature"])
  const legacy = { ...manifest, factPackVersion: "muse-facts/1.0.0" }
  const p = parseSubmission(JSON.stringify({ schemaVersion: "muse-intake/1.0.0", manifest: legacy, manifestSignature: signManifest(SECRET, legacy), submissionType: "coo", muse: { name: "Cosmin Muse" }, narrative: narrativeFor(pack) }))
  assert.ok(p.ok)
  const errs = validateSubmission(p.value, ctx)
  assert.deepEqual(errs.map((e) => e.code), ["stale-pack"])
  assert.match(errs[0].detail, /export again/)
})
