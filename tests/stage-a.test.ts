import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  EMAIL_MAX_ATTEMPTS,
  EMAIL_MIN_SPACING_MS,
  EMAIL_BACKOFF_MAX_MS,
  createSlotScheduler,
  isRateLimited,
  parseRetryAfterMs,
  retryDelayMs,
  runWithRateLimitRetry,
  type AttemptOutcome,
  type Clock,
} from "@/lib/email-throttle-shared"
import { groupByOwner, isValidEmailAddress, resolveDigestGroups, type OwnerGroup } from "@/lib/exceptions-shared"
import { handleTestEmail } from "@/lib/test-email-shared"
import { buildNavSections, type NavUser } from "@/lib/nav"
import { failedEmailLine, summariseFailedEmails } from "@/lib/email-failures-shared"

function fakeClock(): Clock & { t: number; sleeps: number[] } {
  const c = {
    t: 1_000_000,
    sleeps: [] as number[],
    now: () => c.t,
    sleep: async (ms: number) => {
      c.sleeps.push(ms)
      c.t = Math.max(c.t, c.t + ms)
    },
  }
  return c
}

// ---- 1. throttle + 429 retry ------------------------------------------------

test("throttle: a burst of 30 sends never exceeds 8 starts in any 1s window, in call order", async () => {
  const clock = fakeClock()
  const acquire = createSlotScheduler(EMAIL_MIN_SPACING_MS, clock)
  const starts = await Promise.all(Array.from({ length: 30 }, () => acquire()))
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] > starts[i - 1], "FIFO order")
  for (const s of starts) {
    const inWindow = starts.filter((x) => x >= s && x < s + 1000).length
    assert.ok(inWindow <= 8, `window from ${s} had ${inWindow}`)
  }
  assert.ok(inWindowMax(starts) < 10, "stays under Resend's 10/s")
})

function inWindowMax(starts: number[]) {
  return Math.max(...starts.map((s) => starts.filter((x) => x >= s && x < s + 1000).length))
}

test("throttle: sequential sends after an idle gap are not delayed", async () => {
  const clock = fakeClock()
  const acquire = createSlotScheduler(EMAIL_MIN_SPACING_MS, clock)
  await acquire()
  clock.t += 5000
  const before = clock.sleeps.length
  await acquire()
  assert.equal(clock.sleeps.length, before)
})

const deps = (clock: ReturnType<typeof fakeClock>) => ({
  acquire: createSlotScheduler(EMAIL_MIN_SPACING_MS, clock),
  sleep: clock.sleep,
  rand: () => 0.5,
})

test("429 then success: retried, one success, honours Retry-After", async () => {
  const clock = fakeClock()
  const seq: AttemptOutcome[] = [{ kind: "rate-limited", error: "Too many requests", retryAfterMs: 2000 }, { kind: "sent" }]
  let calls = 0
  const r = await runWithRateLimitRetry(async () => seq[calls++], deps(clock))
  assert.deepEqual(r, { ok: true, attempts: 2 })
  assert.equal(calls, 2)
  assert.ok(clock.sleeps.includes(2000 + 125), "Retry-After 2s + jitter")
})

test("429 exhaustion: bounded attempts, final failure reported (caller logs failed once)", async () => {
  const clock = fakeClock()
  let calls = 0
  const r = await runWithRateLimitRetry(async () => {
    calls++
    return { kind: "rate-limited", error: "Too many requests", retryAfterMs: null }
  }, deps(clock))
  assert.equal(calls, EMAIL_MAX_ATTEMPTS)
  assert.equal(r.ok, false)
  if (!r.ok) {
    assert.equal(r.rateLimited, true)
    assert.match(r.error, /still rate limited/)
  }
})

test("non-429 failure is not retried", async () => {
  const clock = fakeClock()
  let calls = 0
  const r = await runWithRateLimitRetry(async () => {
    calls++
    return { kind: "failed", error: "Invalid `to` field" }
  }, deps(clock))
  assert.equal(calls, 1)
  assert.deepEqual(r, { ok: false, error: "Invalid `to` field", attempts: 1, rateLimited: false })
})

test("429 detection, Retry-After parsing and capped exponential backoff", () => {
  assert.equal(isRateLimited({ statusCode: 429 }), true)
  assert.equal(isRateLimited({ name: "rate_limit_exceeded" }), true)
  assert.equal(isRateLimited({ statusCode: 422, name: "validation_error" }), false)
  assert.equal(parseRetryAfterMs("2", 0), 2000)
  assert.equal(parseRetryAfterMs(null, 0), null)
  assert.equal(parseRetryAfterMs(new Date(5000).toUTCString(), 0), 5000)
  assert.equal(retryDelayMs(1, null, 0), 500)
  assert.equal(retryDelayMs(2, null, 0), 1000)
  assert.equal(retryDelayMs(3, null, 0), 2000)
  assert.equal(retryDelayMs(10, null, 0), EMAIL_BACKOFF_MAX_MS)
  assert.equal(retryDelayMs(1, 60_000, 0), EMAIL_BACKOFF_MAX_MS)
})

test("every app email path goes through sendEmail (no direct Resend use outside lib/email.ts)", () => {
  const email = readFileSync("lib/email.ts", "utf8")
  assert.match(email, /runWithRateLimitRetry\(/)
  assert.match(email, /idempotencyKey/)
  assert.equal((email.match(/resend\.emails\.send\(/g) ?? []).length, 1, "single send call, inside the retry")
})

// ---- 2. digest recipients -----------------------------------------------------

const g = (ownerEmail: string, ownerName: string, total: number): OwnerGroup => ({
  ownerEmail,
  ownerName,
  total,
  oldestDays: total,
  byKind: [{ kind: "payslip-unconfirmed" as never, label: "x", count: total, oldestDays: total, href: "/" }],
})
const fallback = { email: "cosmin@lessthanzerobarbers.com", name: "Cosmin" }

test("digest: valid owners kept as-is", () => {
  const r = resolveDigestGroups([g("luke@lessthanzerobarbers.com", "Luke", 2), g("mario@lessthanzerobarbers.com", "Mario", 1)], fallback)
  assert.deepEqual(r.map((x) => [x.ownerEmail, x.total, x.reassignedFrom.length]), [
    ["luke@lessthanzerobarbers.com", 2, 0],
    ["mario@lessthanzerobarbers.com", 1, 0],
  ])
})

test("digest: invalid/empty owner (e.g. 'hr') filtered and merged into programme lead, no items lost", () => {
  const r = resolveDigestGroups([g("hr", "HR", 3), g("", "", 1), g("luke@lessthanzerobarbers.com", "Luke", 2)], fallback)
  assert.ok(r.every((x) => isValidEmailAddress(x.ownerEmail)))
  assert.equal(r.reduce((s, x) => s + x.total, 0), 6)
  const fb = r.find((x) => x.ownerEmail === fallback.email)!
  assert.equal(fb.total, 4)
  assert.deepEqual(fb.reassignedFrom, ["hr", "(blank)"])
})

test("digest: fallback merges with the programme lead's own items", () => {
  const r = resolveDigestGroups([g("COSMIN@lessthanzerobarbers.com", "Cosmin (COO)", 1), g("hr", "HR", 2)], fallback)
  assert.equal(r.length, 1)
  assert.equal(r[0].total, 3)
  assert.equal(r[0].ownerName, "Cosmin (COO)")
})

test("digest: groupByOwner output feeds resolver unchanged for valid owners", () => {
  const lines = [{ kind: "payslip-unconfirmed", label: "x", ownerEmail: "luke@lessthanzerobarbers.com", ownerName: "Luke", since: null, href: "/" }]
  const groups = groupByOwner(lines as never, "2026-12-20")
  assert.equal(resolveDigestGroups(groups, fallback)[0].ownerEmail, "luke@lessthanzerobarbers.com")
})

// ---- 3. test-email fail closed -------------------------------------------------

function sender() {
  const sent: string[] = []
  return { sent, send: async (to: string) => (sent.push(to), { ok: true }) }
}

test("test-email: CRON_SECRET unset → 503, nothing sent", async () => {
  const s = sender()
  const r = await handleTestEmail("https://x/api/test-email?to=a@b.co&secret=anything", null, { secret: undefined, send: s.send })
  assert.equal(r.status, 503)
  assert.equal(s.sent.length, 0)
})

test("test-email: missing or wrong secret → 401, nothing sent", async () => {
  const s = sender()
  for (const [url, auth] of [
    ["https://x/api/test-email?to=a@b.co", null],
    ["https://x/api/test-email?to=a@b.co&secret=wrong", null],
    ["https://x/api/test-email?to=a@b.co", "Bearer wrong"],
  ] as const) {
    const r = await handleTestEmail(url, auth, { secret: "s3cret", send: s.send })
    assert.equal(r.status, 401)
  }
  assert.equal(s.sent.length, 0)
})

test("test-email: correct secret (param or bearer) sends once (mocked)", async () => {
  const s = sender()
  const a = await handleTestEmail("https://x/api/test-email?to=a@b.co&secret=s3cret", null, { secret: "s3cret", send: s.send })
  const b = await handleTestEmail("https://x/api/test-email?to=c@d.co", "Bearer s3cret", { secret: "s3cret", send: s.send })
  assert.equal(a.status, 200)
  assert.equal(b.status, 200)
  assert.deepEqual(s.sent, ["a@b.co", "c@d.co"])
})

test("_envcheck route deleted", () => {
  assert.throws(() => readFileSync("app/api/_envcheck/route.ts"))
})

// ---- 4. nav dedupe ---------------------------------------------------------------

const personas: Record<string, NavUser> = {
  owner: { email: "martin@lessthanzerobarbers.com", isCompany: true, isOwner: true, canViewDashboard: true },
  siteManager: { email: "luke@example.com", isBarber: true, hasBarberRecord: true, siteManagerSiteIds: [3], managedSiteIds: [3] },
  barber: { email: "b@example.com", isBarber: true, hasBarberRecord: true },
}

test("nav: section ids and in-section labels unique for every persona", () => {
  for (const [name, u] of Object.entries(personas)) {
    const s = buildNavSections(u)
    const ids = s.map((x) => x.id)
    assert.equal(new Set(ids).size, ids.length, `${name} ids`)
    for (const sec of s) {
      const labels = sec.items.map((i) => i.label)
      assert.equal(new Set(labels).size, labels.length, `${name}/${sec.id} labels`)
      assert.notEqual(sec.title, undefined)
    }
  }
})

test("nav: 'sites' id defined once in the model; site manager keeps the site check link", () => {
  const src = readFileSync("lib/nav.ts", "utf8")
  assert.equal((src.match(/id: "sites"/g) ?? []).length, 1)
  const sm = buildNavSections(personas.siteManager)
  const check = sm.find((x) => x.id === "site-check")
  assert.ok(check, "site manager still sees site check section")
  assert.equal(check!.items.length, 1)
  assert.equal(check!.items[0].href, check!.href)
  assert.equal(check!.items.filter((i) => i.label === "Weekly site check").length, 0)
  assert.equal(buildNavSections(personas.barber).some((x) => x.id === "site-check" || x.id === "sites"), false)
  const owner = buildNavSections(personas.owner)
  assert.ok(owner.find((x) => x.id === "sites")?.items.some((i) => i.href === "/data-entry"))
  assert.equal(owner.some((x) => x.id === "site-check"), false)
})

// ---- 5. cron schedule ---------------------------------------------------------------

test("vercel.json: raid-ai-analysis unscheduled, 20 schedules from the cron register (Stage 3 retention)", () => {
  const cfg = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] }
  assert.equal(cfg.crons.length, 24)
  assert.equal(cfg.crons.some((c) => c.path.includes("raid-ai-analysis")), false)
  const paths = cfg.crons.map((c) => c.path)
  assert.equal(new Set(paths.map((p, i) => p + cfg.crons[i].schedule)).size, 24)
  for (const p of ["step=feeds-poll", "step=my-actions-ageing&apply=1", "step=taxassist-generate", "step=stalled-reports"]) {
    assert.ok(paths.some((x) => x.includes(p)), p)
  }
  assert.ok(readFileSync("app/api/cron/weekly/route.ts", "utf8").includes("raid-ai-analysis"), "route kept for re-enable")
})

// ---- 6. failed-email count ---------------------------------------------------------------

test("failed emails: zero is shown explicitly", () => {
  const s = summariseFailedEmails([])
  assert.equal(s.total, 0)
  assert.equal(failedEmailLine(s), "Failed emails in the last 24 hours: 0")
})

test("failed emails: totals and by-kind breakdown, sorted, kinds only", () => {
  const s = summariseFailedEmails([
    { kind: "team-1-2-1-reminder", count: 3 },
    { kind: "automation-digest", count: 1 },
    { kind: "x", count: 0 },
  ])
  assert.equal(s.total, 4)
  assert.equal(failedEmailLine(s), "Failed emails in the last 24 hours: 4 (team-1-2-1-reminder 3, automation-digest 1)")
})
