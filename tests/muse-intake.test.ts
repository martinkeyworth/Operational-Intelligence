import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { buildFactPack, factByKey, type FactInput } from "../lib/muse/fact-pack-shared"
import { aiMode, guardAi, AiDisabledError } from "../lib/ai/mode-shared"
import {
  ROLE_TYPES,
  buildManifest,
  buildPromptPack,
  canonicalJson,
  hashToken,
  narrativeDiff,
  parseSubmission,
  signIntakeBody,
  signManifest,
  validateSubmission,
  type IntakeContext,
  type Manifest,
} from "../lib/muse/intake-shared"
import { MemoryIntakeStore } from "../lib/muse/intake-memory-shared"
import { handleApiSubmission, handleCreateToken, handleExport, handlePasteSubmission, type IntakeDeps } from "../lib/muse/intake-handler-shared"

const SECRET = "s".repeat(40)
const NOW = Date.parse("2026-12-20T10:00:00Z")
const base: FactInput[] = [
  { key: "group.takings", area: "Revenue", scope: { kind: "group" }, label: "Group takings", unit: "GBP", actual: 12500, target: 14000, previous: 12000, better: "up", period: "w/e 2026-12-19", source: "weekly_takings", recordIds: ["wt:1"], freshness: "fresh", sampleSize: 11 },
  { key: "group.bookings", area: "Capacity", scope: { kind: "group" }, label: "Bookings", unit: "count", actual: null, period: "w/e 2026-12-19", source: "feeds", freshness: "missing" },
]
const pack = buildFactPack(base, { weekEnding: "2026-12-19", generatedAt: "2026-12-20T00:00:00Z" })
const F = factByKey(pack, "group.takings")!.id
const data = { pack, owners: ["Cosmin", "Martin"], open: [{ ref: "actions:1", title: "Rebook lapsed clients at Soresby" }], raidRefs: ["R-12"], todayISO: "2026-12-20" }

function signed(role: "ceo" | "coo" | "leadership" = "coo", over: Partial<Manifest> = {}) {
  const manifest = { ...buildManifest({ pack, issuer: { userId: "u1", role }, nowMs: NOW, nonce: "nonce12345" }), ...over }
  return { manifest, manifestSignature: signManifest(SECRET, manifest) }
}

function narrativeSub(extra: Record<string, unknown> = {}, role: "coo" | "ceo" = "coo") {
  return {
    schemaVersion: "muse-intake/1.0.0",
    ...signed(role),
    submissionType: role,
    muse: { name: "Cosmin Muse" },
    narrative: {
      headline: { text: "Group takings were £12,500.00 against a £14,000.00 target.", factIds: [F] },
      hardFacts: [{ text: "Variance to target is -£1,500.00.", factIds: [F] }],
      drivers: [],
      contradictions: [],
      unknowns: [],
      decisions: [],
      actions: [],
    },
    ...extra,
  }
}

const ctx = (over: Partial<IntakeContext> = {}): IntakeContext => ({ secret: SECRET, nowMs: NOW, ...data, allowedTypes: ROLE_TYPES.coo, token: null, ...over })
const check = (obj: unknown, over: Partial<IntakeContext> = {}) => {
  const p = parseSubmission(JSON.stringify(obj))
  if (!p.ok) return p.errors
  return validateSubmission(p.value, ctx(over))
}
const codes = (obj: unknown, over: Partial<IntakeContext> = {}) => check(obj, over).map((e) => e.code)

// ---- AI hard-disabled -------------------------------------------------------

test("AI mode defaults to none; only AI_PROVIDER=gateway enables it", () => {
  assert.equal(aiMode({}), "none")
  assert.equal(aiMode({ AI_PROVIDER: "openai" }), "none")
  assert.equal(aiMode({ AI_GATEWAY_API_KEY: "x" }), "none")
  assert.equal(aiMode({ AI_PROVIDER: "gateway" }), "gateway")
})

test("guarded AI function never calls through when disabled", async () => {
  let called = 0
  const g = guardAi(async () => { called++; return 1 }, () => "none")
  await assert.rejects(g(), AiDisabledError)
  assert.equal(called, 0)
})

test("no module outside lib/ai/gateway.ts imports AI SDK generation functions", () => {
  const offenders: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name.startsWith(".")) continue
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(ts|tsx)$/.test(name) && p !== join("lib", "ai", "gateway.ts")) {
        const src = readFileSync(p, "utf8")
        if (/import\s*\{[^}]*\b(generateText|generateObject|streamText|streamObject|embed|embedMany)\b[^}]*\}\s*from\s*["']ai["']/.test(src)) offenders.push(p)
      }
    }
  }
  for (const d of ["app", "lib", "components"]) walk(d)
  assert.deepEqual(offenders, [])
})

test("/muse page never calls a model", () => {
  const src = readFileSync("app/muse/page.tsx", "utf8")
  assert.doesNotMatch(src, /generateMuseNarrative|guardedGenerate/)
})

// ---- signing ------------------------------------------------------------------

test("canonical JSON is key-order independent", () => {
  assert.equal(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] }), canonicalJson({ a: [{ c: 3, d: 2 }], b: 1 }))
})

test("valid signed COO narrative passes every check", () => {
  assert.deepEqual(check(narrativeSub()), [])
})

test("tampered manifest or wrong secret is rejected", () => {
  const sub = narrativeSub()
  assert.deepEqual(codes({ ...sub, manifest: { ...sub.manifest, weekEnding: "2026-12-12" } }), ["bad-signature"])
  assert.deepEqual(codes(sub, { secret: "x".repeat(40) }), ["bad-signature"])
})

test("expired manifest is rejected", () => {
  assert.deepEqual(codes(narrativeSub(), { nowMs: NOW + 8 * 24 * 3600_000 }), ["manifest-expired"])
})

test("stale pack, wrong week and wrong token hash are distinguished", () => {
  const changed = buildFactPack([{ ...base[0], actual: 12600 }, base[1]], { weekEnding: "2026-12-19", generatedAt: "x" })
  assert.deepEqual(codes(narrativeSub(), { pack: changed }), ["stale-pack"])
  const nextWeek = buildFactPack(base, { weekEnding: "2026-12-26", generatedAt: "x" })
  assert.deepEqual(codes(narrativeSub(), { pack: nextWeek }), ["wrong-week"])
  assert.deepEqual(codes(narrativeSub(), { token: { weekEnding: "2026-12-12", factPackHash: pack.hash } }), ["wrong-week"])
  assert.deepEqual(codes(narrativeSub(), { token: { weekEnding: "2026-12-19", factPackHash: "0".repeat(16) } }), ["wrong-hash"])
})

test("role scope: COO cannot submit a CEO narrative", () => {
  assert.deepEqual(codes(narrativeSub({}, "ceo")), ["type-not-allowed"])
  assert.deepEqual(codes(narrativeSub({}, "ceo"), { allowedTypes: ROLE_TYPES.ceo }), [])
})

// ---- strict schema + content ------------------------------------------------

test("extra fields, HTML and wrong payload field are rejected by the schema", () => {
  assert.ok(codes({ ...narrativeSub(), extra: 1 }).includes("schema"))
  const html = narrativeSub()
  html.narrative.hardFacts = [{ text: "<script>x</script> £12,500.00", factIds: [F] }]
  assert.ok(codes(html).includes("schema"))
  assert.ok(codes({ ...narrativeSub(), actions: [] }).includes("schema"))
  assert.deepEqual(codes("not json" as unknown), ["schema"])
})

test("invented numbers and unknown citations are rejected", () => {
  const a = narrativeSub()
  a.narrative.hardFacts = [{ text: "Takings rose 37% week on week.", factIds: [F] }]
  assert.ok(codes(a).includes("invented-number"))
  const b = narrativeSub()
  b.narrative.hardFacts = [{ text: "Takings were behind target.", factIds: ["F099"] }]
  assert.ok(codes(b).includes("unknown-fact"))
})

test("RAG language is rejected", () => {
  const a = narrativeSub()
  a.narrative.hardFacts = [{ text: "Takings are red this week.", factIds: [F] }]
  assert.ok(codes(a).includes("rag-language"))
})

test("social attribution without funnel data is rejected", () => {
  const sub = { schemaVersion: "muse-intake/1.0.0", ...signed(), submissionType: "social", muse: { name: "M" }, social: [{ text: "Instagram drove bookings this week.", factIds: [F], attribution: false }] }
  assert.ok(codes(sub).includes("unattributable-social"))
})

test("actions: bad owner, bad date, duplicate; zero actions is valid", () => {
  const action = (o: Record<string, unknown>) => ({ title: "Rebook lapsed clients at Soresby", owner: "Cosmin", baselineFactId: F, successMetricFactId: F, dueDate: "2026-12-30", reviewDate: "2027-01-06", effort: "S", expectedImpact: "Close the £1,500.00 gap", factIds: [F], ...o })
  const sub = (actions: unknown[]) => ({ schemaVersion: "muse-intake/1.0.0", ...signed(), submissionType: "actions", muse: { name: "M" }, actions })
  assert.deepEqual(codes(sub([])), [])
  const c = codes(sub([action({ owner: "Nobody", dueDate: "2026-01-01", title: "Rebook lapsed clients Soresby" })]))
  assert.ok(c.includes("bad-owner") && c.includes("bad-date") && c.includes("duplicate"))
})

test("RAID entries must reference open RAID refs; zero is valid", () => {
  const sub = (raid: unknown[]) => ({ schemaVersion: "muse-intake/1.0.0", ...signed(), submissionType: "raid", muse: { name: "M" }, raid })
  assert.deepEqual(codes(sub([])), [])
  assert.ok(codes(sub([{ ref: "R-99", reason: { text: "Takings are behind target.", factIds: [F] } }])).includes("raid-unknown-ref"))
})

test("prompt pack carries manifest, rules and fact pack", () => {
  const { manifest, manifestSignature } = signed()
  const txt = buildPromptPack({ manifest, signature: manifestSignature, pack, owners: data.owners, raidRefs: data.raidRefs, todayISO: data.todayISO })
  assert.ok(txt.includes(manifestSignature) && txt.includes(pack.hash) && txt.includes("Do not use RAG"))
})

test("diff against the fallback reports added and removed claims", () => {
  const p = parseSubmission(JSON.stringify(narrativeSub()))
  assert.ok(p.ok)
  const d = narrativeDiff(p.value.narrative!, pack, "coo")
  assert.ok(d.some((s) => s.added.length > 0 || s.removed.length > 0 || s.kept > 0))
})

// ---- end-to-end flow (preview memory store) ------------------------------------

const deps = (store: MemoryIntakeStore, secret: string | null = SECRET): IntakeDeps => ({ secret, store, load: async () => data })
const viewer = { userId: "u1", name: "Cosmin", role: "coo" as const }

async function post(store: MemoryIntakeStore, token: string, body: string, opts: { ts?: number; key?: string; sig?: string; ct?: string } = {}) {
  const ts = String(Math.floor((opts.ts ?? NOW) / 1000))
  const key = opts.key ?? "idem-key-0000000001"
  const headers: Record<string, string> = {
    "content-type": opts.ct ?? "application/json",
    authorization: `Bearer ${token}`,
    "x-muse-timestamp": ts,
    "x-muse-idempotency-key": key,
    "x-muse-signature": opts.sig ?? signIntakeBody(token, ts, key, body),
  }
  return handleApiSubmission({ header: (n) => headers[n] ?? null, rawBody: body, clientKey: "1.2.3.4", nowMs: NOW }, deps(store))
}

test("intake disabled when secret unset", async () => {
  const store = new MemoryIntakeStore()
  const r = await handleApiSubmission({ header: () => null, rawBody: "{}", clientKey: "x", nowMs: NOW }, deps(store, null))
  assert.equal(r.ok ? 0 : r.status, 503)
  const e = await handleExport(viewer, deps(store, null), NOW)
  assert.equal(e.ok, false)
})

test("export → token → signed API submission → pending draft → approve → live narrative", async () => {
  const store = new MemoryIntakeStore()
  const exp = await handleExport(viewer, deps(store), NOW)
  assert.ok(exp.ok)
  const file = JSON.parse(exp.bundle.file)
  const tok = await handleCreateToken(viewer, deps(store), NOW)
  assert.ok(tok.ok)
  assert.equal((await store.listTokens())[0].tokenHash, hashToken(tok.token))
  assert.ok(!JSON.stringify(await store.listTokens()).includes(tok.token), "raw token is never stored")

  const body = JSON.stringify({ ...narrativeSub(), manifest: file.manifest, manifestSignature: file.manifestSignature })
  const r = await post(store, tok.token, body)
  assert.ok(r.ok && r.status === 201)
  assert.equal(await store.approvedNarrative("2026-12-19", "coo"), null, "nothing live before approval")
  assert.equal((await store.listDrafts())[0].status, "pending")

  assert.equal((await post(store, tok.token, body, { key: "idem-key-0000000002" })).status, 409, "token is single-use")
  assert.ok((await store.decide(r.draftId, "approved", { userId: "u2", name: "Martin" }, NOW)).ok)
  assert.equal((await store.decide(r.draftId, "rejected", { userId: "u2", name: "Martin" }, NOW)).ok, false, "decisions are final")
  assert.equal((await store.approvedNarrative("2026-12-19", "coo"))?.id, r.draftId)
  assert.ok((await store.auditEvents()).every((a) => !JSON.stringify(a).includes(tok.token)))
})

test("API rejects bad signature, replay, skew, wrong content type and revoked/expired tokens", async () => {
  const store = new MemoryIntakeStore()
  const body = JSON.stringify(narrativeSub())
  const t1 = await handleCreateToken(viewer, deps(store), NOW)
  assert.ok(t1.ok)
  assert.equal((await post(store, t1.token, body, { sig: "0".repeat(64) })).status, 401)
  assert.equal((await post(store, t1.token, body, { ts: NOW - 10 * 60_000 })).status, 401)
  assert.equal((await post(store, t1.token, body, { ct: "text/plain" })).status, 415)
  assert.equal((await post(store, "mit_" + "A".repeat(43), body)).status, 401)
  // invalid content uses an idempotency key; replaying that key is refused
  const bad = JSON.stringify({ ...narrativeSub(), extra: 1 })
  assert.equal((await post(store, t1.token, bad, { key: "replay-key-00000001" })).status, 422)
  assert.equal((await post(store, t1.token, bad, { key: "replay-key-00000001" })).status, 409)

  await store.revokeToken((await store.listTokens())[0].id, "u1", NOW)
  assert.equal((await post(store, t1.token, body, { key: "idem-key-0000000009" })).status, 401)

  const t2 = await handleCreateToken(viewer, deps(store), NOW - 3 * 3600_000)
  assert.ok(t2.ok)
  assert.equal((await post(store, t2.token, body)).status, 401, "expired")
})

test("token auto-revokes after repeated invalid submissions", async () => {
  const store = new MemoryIntakeStore()
  const t = await handleCreateToken(viewer, deps(store), NOW)
  assert.ok(t.ok)
  const bad = JSON.stringify({ ...narrativeSub(), extra: 1 })
  for (let i = 0; i < 5; i++) await post(store, t.token, bad, { key: `attempt-key-00000${i}0` })
  assert.ok((await store.listTokens())[0].revokedAt)
})

test("paste: valid draft, duplicate content is idempotent, reject never goes live", async () => {
  const store = new MemoryIntakeStore()
  const raw = JSON.stringify(narrativeSub())
  const a = await handlePasteSubmission(raw, viewer, deps(store), NOW)
  const b = await handlePasteSubmission(raw, viewer, deps(store), NOW)
  assert.ok(a.ok && b.ok && b.duplicate && a.draftId === b.draftId)
  await store.decide(a.draftId, "rejected", { userId: "u2", name: "Martin" }, NOW)
  assert.equal(await store.approvedNarrative("2026-12-19", "coo"), null)
})

test("approved actions land only in the preview register", async () => {
  const store = new MemoryIntakeStore()
  const sub = { schemaVersion: "muse-intake/1.0.0", ...signed(), submissionType: "actions", muse: { name: "M" }, actions: [{ title: "Run a Tuesday rebooking push", owner: "Cosmin", baselineFactId: F, successMetricFactId: F, dueDate: "2026-12-30", reviewDate: "2027-01-06", effort: "S", expectedImpact: "Close the £1,500.00 gap", factIds: [F] }] }
  const r = await handlePasteSubmission(JSON.stringify(sub), viewer, deps(store), NOW)
  assert.ok(r.ok)
  assert.equal((await store.register()).length, 0)
  await store.decide(r.draftId, "approved", { userId: "u2", name: "Martin" }, NOW)
  assert.equal((await store.register()).length, 1)
  const again = await handlePasteSubmission(JSON.stringify({ ...sub, muse: { name: "M2" } }), viewer, deps(store), NOW)
  assert.ok(!again.ok && again.errors?.some((e) => e.code === "duplicate"), "approved register is deduped against")
})
