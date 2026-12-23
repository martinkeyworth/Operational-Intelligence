import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  MIGRATION_REGISTRY,
  diffInventory,
  planMigrations,
  schemaFingerprint,
  sqlSafetyIssues,
} from "../lib/db/migration-ledger-shared"
import {
  cronJobName,
  isCronAuthorized,
  ledgerRecordingAllowed,
  runWithLedger,
  statusFromResponse,
  summariseError,
  type CronLedgerStore,
  type CronRunFinish,
} from "../lib/cron-ledger-shared"
import { RETENTION_POLICIES, buildRetentionReport, retentionCutoff, subtractCalendar } from "../lib/retention-shared"
import { blobPathFor, blobReadiness, choosePdfSource, payslipBlobEnabled } from "../lib/payslip-storage-shared"
import { planAiErrorCleanup } from "../lib/ai-error-cleanup-shared"
import { canDownloadPayslipPdf, type RuleUser } from "../lib/access-rules"

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8")

// ---------- Schema / migration ledger ----------

test("schema fingerprint is order-independent and changes with a column type", () => {
  const a = [
    { table: "t", column: "a", type: "text" },
    { table: "t", column: "b", type: "integer" },
    { table: "u", column: "a", type: "text" },
  ]
  const fp = schemaFingerprint(a)
  assert.equal(fp.tables, 2)
  assert.equal(fp.columns, 3)
  assert.equal(schemaFingerprint([...a].reverse()).hash, fp.hash)
  assert.notEqual(schemaFingerprint([{ ...a[0], type: "bigint" }, a[1], a[2]]).hash, fp.hash)
})

test("inventory diff separates raw-SQL-only tables from code tables", () => {
  const d = diffInventory(["a", "b", "c"], ["b", "c", "z"])
  assert.deepEqual(d.liveOnly, ["a"])
  assert.deepEqual(d.both, ["b", "c"])
  assert.deepEqual(d.codeOnly, ["z"])
})

test("migration plan: no ledger means everything pending; checksum drift is flagged", () => {
  assert.equal(planMigrations(MIGRATION_REGISTRY, null).ledgerPresent, false)
  assert.deepEqual(planMigrations(MIGRATION_REGISTRY, null).pending, ["stage-c-ledgers"])
  const ok = planMigrations(MIGRATION_REGISTRY, [{ id: "stage-c-ledgers", checksum: "stage-c-ledgers/1" }])
  assert.deepEqual(ok.applied, ["stage-c-ledgers"])
  assert.deepEqual(ok.pending, [])
  const drift = planMigrations(MIGRATION_REGISTRY, [
    { id: "stage-c-ledgers", checksum: "other" },
    { id: "mystery", checksum: "x" },
  ])
  assert.deepEqual(drift.checksumMismatch, ["stage-c-ledgers"])
  assert.deepEqual(drift.unknownApplied, ["mystery"])
})

test("stage-c-ledgers.sql is additive and idempotent", () => {
  const sqlText = read("scripts/stage-c-ledgers.sql")
  assert.deepEqual(sqlSafetyIssues(sqlText), [])
  assert.match(sqlText, /NOT APPLIED/)
})

test("SQL safety check catches destructive or non-idempotent statements", () => {
  assert.ok(sqlSafetyIssues("drop table email_log;").length > 0)
  assert.ok(sqlSafetyIssues("delete from session;").length > 0)
  assert.ok(sqlSafetyIssues("create table foo (id int);").length > 0)
  assert.ok(sqlSafetyIssues("alter table x add column y text;").length > 0)
  assert.ok(sqlSafetyIssues("insert into t values (1);").length > 0)
})

test("Drizzle ledger definitions match the SQL tables", () => {
  const ts = read("lib/db/ledger-schema.ts")
  const sqlText = read("scripts/stage-c-ledgers.sql")
  for (const t of ["schema_migrations", "cron_runs"]) {
    assert.match(ts, new RegExp(`pgTable\\(\\s*"${t}"`))
    assert.match(sqlText, new RegExp(`create table if not exists ${t}`))
  }
  for (const col of ["started_at", "finished_at", "status", "error_summary", "before_fingerprint", "after_counts"]) {
    assert.ok(ts.includes(`"${col}"`), col)
    assert.ok(sqlText.includes(col), col)
  }
})

// ---------- Cron run ledger ----------

test("ledger only records in production once the table exists", () => {
  assert.equal(ledgerRecordingAllowed({ vercelEnv: "preview", tableReady: true }), false)
  assert.equal(ledgerRecordingAllowed({ vercelEnv: "development", tableReady: true }), false)
  assert.equal(ledgerRecordingAllowed({ vercelEnv: "production", tableReady: false }), false)
  assert.equal(ledgerRecordingAllowed({ vercelEnv: "production", tableReady: true }), true)
})

test("cron auth mirrors the routes; unset secret never authorises", () => {
  assert.equal(isCronAuthorized("Bearer s", null, "s"), true)
  assert.equal(isCronAuthorized(null, "s", "s"), true)
  assert.equal(isCronAuthorized("Bearer x", null, "s"), false)
  assert.equal(isCronAuthorized("Bearer ", null, undefined), false)
  assert.equal(cronJobName("/api/cron/team", "hr-daily"), "/api/cron/team?step=hr-daily")
  assert.equal(cronJobName("/api/cron/weekly", null), "/api/cron/weekly")
})

test("error summaries strip secrets, emails and long ids, and are capped", () => {
  const s = summariseError(new Error("Bearer abc.def failed for martin@x.com key re_12345678 token=zz 0123456789abcdef0123456789"))!
  assert.ok(!s.includes("abc.def"))
  assert.ok(!s.includes("martin@x.com"))
  assert.ok(!s.includes("re_12345678"))
  assert.ok(!s.includes("token=zz"))
  assert.ok(!s.includes("0123456789abcdef0123456789"))
  assert.equal(summariseError("x".repeat(500))!.length, 300)
  assert.equal(summariseError(null), null)
})

test("response status mapping", () => {
  assert.equal(statusFromResponse(200, { ok: true }).status, "ok")
  assert.equal(statusFromResponse(200, { skipped: "not last Saturday" }).status, "skipped")
  assert.equal(statusFromResponse(200, { held: true }).status, "skipped")
  assert.equal(statusFromResponse(500, { error: "boom" }).status, "error")
  assert.equal(statusFromResponse(200, { ok: false, error: "bad" }).error, "bad")
})

function memoryStore(opts: { failStart?: boolean; failFinish?: boolean } = {}) {
  const finishes: CronRunFinish[] = []
  const store: CronLedgerStore = {
    async start() {
      if (opts.failStart) throw new Error("db down")
      return 1
    },
    async finish(_id, r) {
      if (opts.failFinish) throw new Error("db down")
      finishes.push(r)
    },
  }
  return { store, finishes }
}
const quiet = () => {}

test("no store: the job's response passes through untouched", async () => {
  const original = Response.json({ ok: true, did: ["x"] }, { status: 202 })
  const res = await runWithLedger("j", "/r", null, async () => original, { log: quiet })
  assert.equal(res, original)
})

test("ledger start failure never blocks the job", async () => {
  const { store, finishes } = memoryStore({ failStart: true })
  let ran = 0
  const res = await runWithLedger("j", "/r", store, async () => (ran++, Response.json({ ok: true })), { log: quiet })
  assert.equal(ran, 1)
  assert.equal(res.status, 200)
  assert.equal(finishes.length, 0)
})

test("ledger finish failure never changes the response, job runs once", async () => {
  const { store } = memoryStore({ failFinish: true })
  let ran = 0
  const res = await runWithLedger("j", "/r", store, async () => (ran++, Response.json({ ok: true })), { log: quiet })
  assert.equal(ran, 1)
  assert.deepEqual(await res.json(), { ok: true })
})

test("job success and skip are recorded with duration", async () => {
  const { store, finishes } = memoryStore()
  let t = 1000
  const now = () => new Date((t += 250))
  await runWithLedger("j", "/r", store, async () => Response.json({ ok: true }), { now, log: quiet })
  await runWithLedger("j", "/r", store, async () => Response.json({ skipped: "gate" }), { now, log: quiet })
  assert.equal(finishes[0].status, "ok")
  assert.equal(finishes[0].durationMs, 250)
  assert.equal(finishes[1].status, "skipped")
})

test("a thrown job error is recorded and rethrown unchanged", async () => {
  const { store, finishes } = memoryStore()
  const err = new Error("step exploded")
  await assert.rejects(runWithLedger("j", "/r", store, async () => { throw err }, { log: quiet }), (e) => e === err)
  assert.equal(finishes[0].status, "error")
  assert.match(finishes[0].errorSummary ?? "", /step exploded/)
})

test("cron routes are wrapped, schedules unchanged, ledger never creates tables", () => {
  for (const route of ["app/api/cron/weekly/route.ts", "app/api/cron/team/route.ts"]) {
    const src = read(route)
    assert.match(src, /return withCronLedger\(req, "\/api\/cron\/(weekly|team)", handleCron\)/)
  }
  const crons = JSON.parse(read("vercel.json")).crons
  assert.equal(crons.length, 21) // 19 jobs; cadence needs 3 expressions (lib/cron-register-shared.ts)
  const ledger = read("lib/cron-ledger.ts")
  assert.ok(!/create\s+table/i.test(ledger))
  assert.match(ledger, /if \(vercelEnv !== "production"\) return null/)
  assert.ok(!/sendEmail|resend/i.test(ledger + read("lib/cron-ledger-shared.ts")))
})

// ---------- Retention (dry run) ----------

test("retention cutoffs: 13 months, 6 years, month-end clamping", () => {
  const now = new Date("2026-12-20T10:00:00Z")
  const byKey = Object.fromEntries(RETENTION_POLICIES.map((p) => [p.key, retentionCutoff(p, now).toISOString()]))
  assert.equal(byKey["email-log"], "2025-11-20T10:00:00.000Z")
  assert.equal(byKey["hr-audit"], "2020-12-20T10:00:00.000Z")
  assert.equal(byKey["expired-sessions"], now.toISOString())
  assert.equal(subtractCalendar(new Date("2028-03-31T00:00:00Z"), 1).toISOString(), "2028-02-29T00:00:00.000Z")
  assert.equal(subtractCalendar(new Date("2027-01-31T00:00:00Z"), 13).toISOString(), "2025-12-31T00:00:00.000Z")
})

test("retention report is dry-run with purge disabled", () => {
  const r = buildRetentionReport([{ key: "email-log", total: 10, wouldPurge: 3, oldest: null }], new Date("2026-12-20T00:00:00Z"))
  assert.equal(r.mode, "dry-run")
  assert.equal(r.purgeEnabled, false)
  const email = r.items.find((i) => i.key === "email-log")!
  assert.equal(email.wouldKeep, 7)
  assert.equal(r.items.length, RETENTION_POLICIES.length)
  assert.equal(r.items.find((i) => i.key === "hr-audit")!.total, 0)
})

// Stage 3: the delete path exists but only behind purgeAllowed() (production +
// Martin's approval) and only for non-NMW purge targets.
test("retention delete path is gated and never touches NMW tables", () => {
  const src = read("lib/retention.ts")
  assert.ok(!/truncate/i.test(src))
  assert.match(src, /purgeAllowed\(/)
  for (const p of RETENTION_POLICIES.filter((p) => p.nmw)) {
    assert.ok(!new RegExp(`delete\\s+from\\s+"?${p.table}\\b`, "i").test(src), p.table)
  }
})

// ---------- Payslip PDF storage + permissions ----------

test("Blob flag is off unless explicitly 'on'", () => {
  assert.equal(payslipBlobEnabled({}), false)
  assert.equal(payslipBlobEnabled({ PAYSLIP_BLOB_STORAGE: "true" }), false)
  assert.equal(payslipBlobEnabled({ PAYSLIP_BLOB_STORAGE: "on" }), true)
})

test("storage selection defaults to bytea and needs flag + config + pointer for Blob", () => {
  const base = { blobEnabled: false, blobConfigured: true, blobPathname: "p", hasBytea: true }
  assert.deepEqual(choosePdfSource(base), { kind: "bytea" })
  assert.deepEqual(choosePdfSource({ ...base, blobEnabled: true, blobConfigured: false }), { kind: "bytea" })
  assert.deepEqual(choosePdfSource({ ...base, blobEnabled: true, blobPathname: null }), { kind: "bytea" })
  assert.deepEqual(choosePdfSource({ ...base, blobEnabled: true }), { kind: "blob", pathname: "p" })
  assert.deepEqual(choosePdfSource({ ...base, hasBytea: false }), { kind: "none" })
  assert.equal(blobPathFor(17, 42), "payslips/17/42.pdf")
})

test("Blob readiness lists everything Martin must provide", () => {
  const r = blobReadiness({ env: {}, packageInstalled: false, pointerColumnPresent: false })
  assert.equal(r.ready, false)
  assert.equal(r.missing.length, 4)
})

test("payslip PDF permission rule is unchanged", () => {
  const person = { userId: "u1" }
  const base: RuleUser = { id: "u1", isCompany: false, isOwner: false, isHrLead: false, canViewDashboard: false }
  assert.equal(canDownloadPayslipPdf(null, person), false)
  assert.equal(canDownloadPayslipPdf(base, person), true)
  assert.equal(canDownloadPayslipPdf({ ...base, id: "u2" }, person), false)
  assert.equal(canDownloadPayslipPdf({ ...base, id: "u2", siteManagerSiteIds: [1], managesTeam: true }, person), false)
  assert.equal(canDownloadPayslipPdf({ ...base, id: "hr", isHrLead: true }, person), true)
})

test("getPayslipPdf checks permission before choosing storage; route keeps 401/404", () => {
  const src = read("lib/payslips.ts")
  const fn = src.slice(src.indexOf("export async function getPayslipPdf"))
  const perm = fn.indexOf("canDownloadPayslipPdf(user, owner)")
  const pick = fn.indexOf("choosePdfSource(")
  assert.ok(perm > 0 && pick > perm)
  const route = read("app/api/payslips/[id]/route.ts")
  assert.match(route, /if \(!user\) return new Response\("Sign in required", \{ status: 401 \}\)/)
  assert.match(route, /if \(!file\) return new Response\("Not found", \{ status: 404 \}\)/)
})

// ---------- AI error suppression ----------

test("AI cleanup plan is dry-run and finds provider errors only", () => {
  const p = planAiErrorCleanup([
    { weekEnding: "2026-12-19", aiAnalysis: "AI Gateway error: free credits exhausted, insufficient_quota" },
    { weekEnding: "2026-12-12", aiAnalysis: "Takings up 4% at Soresby; Cavendish subletting late." },
    { weekEnding: "2026-12-05", aiAnalysis: null },
  ])
  assert.equal(p.mode, "dry-run")
  assert.equal(p.total, 3)
  assert.equal(p.withText, 2)
  assert.equal(p.errorRows, 1)
  assert.deepEqual(p.errorWeeks, ["2026-12-19"])
})

test("board email and AI prompts use sanitised stored analysis", () => {
  const wf = read("lib/weekly-workflow.ts")
  assert.ok(!/report\.aiAnalysis \?\?/.test(wf))
  assert.match(wf, /sanitizeStoredAiText\(report\.aiAnalysis\) \?\? "Analysis pending\."/)
  assert.ok(!/report\.aiAnalysis \?\?/.test(read("lib/reporting.ts")))
})

test("Stage C adds no AI calls", () => {
  const src = ["lib/data-governance.ts", "lib/cron-ledger.ts", "lib/retention.ts", "lib/ai-error-cleanup-shared.ts"]
    .map(read)
    .join("\n")
  assert.ok(!/generateText|generateObject|streamText|from "ai"/.test(src))
})
