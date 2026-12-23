import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import {
  CRON_REGISTER,
  findCronEntry,
  isUkSlot,
  ukGateSkipReason,
  vercelCrons,
} from "../lib/cron-register-shared"
import { isDuplicateToday, isDailyDedupeKind } from "../lib/email-dedupe-shared"
import { applyHrSenderRule, HR_FROM, HR_REPLY_TO, isMartinSender } from "../lib/hr-sender-shared"
import { COMPANY_TEAM_EMAILS, isCompanyEmail } from "../lib/access-types"

const ROOT = join(__dirname, "..")

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}
const SOURCE = ["lib", "app", "components", "scripts"].flatMap((d) => walk(join(ROOT, d)))

// ---- Cron register ------------------------------------------------------

test("vercel.json crons equal the register exactly", () => {
  const vj = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8"))
  const norm = (a: { path: string; schedule: string }[]) =>
    a.map((c) => `${c.path} @ ${c.schedule}`).sort()
  assert.deepEqual(norm(vj.crons), norm(vercelCrons()))
})

test("each register job has one path and one schedule line in vercel.json", () => {
  const vj = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8")) as { path: string }[] & any
  const paths = (vj.crons as { path: string }[]).map((c) => c.path)
  for (const id of ["hr-daily", "cpd-chase", "decisions-notify"]) {
    const hits = paths.filter((p) => p.includes(`step=${id}`))
    assert.equal(hits.length, 1, `${id} must have exactly one schedule`)
  }
  assert.equal(new Set(CRON_REGISTER.map((e) => e.id)).size, CRON_REGISTER.length)
  for (const e of CRON_REGISTER) {
    assert.ok(e.ukTime && e.purpose, `${e.id} documented`)
    assert.ok(["HR", "Cosmin", "Mario"].includes(e.owner), `${e.id} owner`)
  }
})

const at = (iso: string) => new Date(iso)

test("CPD chase runs at 08:00 UK in both BST and GMT, never at the other UTC hour", () => {
  const e = findCronEntry("/api/cron/team", "cpd-chase")!
  assert.equal(isUkSlot(e, at("2026-07-01T07:00:30Z")), true) // BST 08:00
  assert.equal(isUkSlot(e, at("2026-07-01T08:00:30Z")), false) // BST 09:00
  assert.equal(isUkSlot(e, at("2026-12-23T08:00:30Z")), true) // GMT 08:00
  assert.equal(isUkSlot(e, at("2026-12-23T07:00:30Z")), false) // GMT 07:00
})

test("TaxAssist draft runs only at Saturday 00:00 UK", () => {
  const e = findCronEntry("/api/cron/team", "taxassist-generate")!
  assert.equal(isUkSlot(e, at("2026-07-03T23:00:30Z")), true) // Fri 23:00 UTC = Sat 00:00 BST
  assert.equal(isUkSlot(e, at("2026-07-04T00:00:30Z")), false) // Sat 01:00 BST
  assert.equal(isUkSlot(e, at("2026-12-26T00:00:30Z")), true) // Sat 00:00 GMT
  assert.equal(isUkSlot(e, at("2026-12-25T23:00:30Z")), false) // Fri 23:00 GMT
})

test("every 'at' job matches its UK hour exactly once per UK day across DST", () => {
  for (const e of CRON_REGISTER) {
    if (e.uk.kind !== "at") continue
    for (const day of ["2026-07-", "2026-12-"]) {
      let hits = 0
      for (let d = 1; d <= 7; d++) {
        for (let h = 0; h < 24; h++) {
          const iso = `${day}${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(e.uk.minute).padStart(2, "0")}:30Z`
          if (isUkSlot(e, at(iso))) hits++
        }
      }
      const days: number[] | "daily" = e.uk.days
      const expected: number = days === "daily" ? 7 : days.length
      assert.equal(hits, expected, `${e.id} in ${day}`)
    }
  }
})

test("route gate skips off-slot, force bypasses, unknown steps run", () => {
  assert.match(ukGateSkipReason("/api/cron/team", "hr-daily", at("2026-12-23T08:00:30Z"), false) ?? "", /Not Daily 09:00 UK/)
  assert.equal(ukGateSkipReason("/api/cron/team", "hr-daily", at("2026-12-23T09:00:30Z"), false), null)
  assert.equal(ukGateSkipReason("/api/cron/team", "hr-daily", at("2026-12-23T08:00:30Z"), true), null)
  assert.equal(ukGateSkipReason("/api/cron/team", "not-registered", at("2026-12-23T03:00:00Z"), false), null)
})

// ---- Daily chase dedupe -------------------------------------------------

test("same chase to the same person twice in one UK day is a duplicate", () => {
  const send = { kind: "cpd-chase", recipient: "luke@x.com", subject: "CPD due" }
  const log = [{ ...send, recipient: "LUKE@x.com", status: "sent", londonDate: "2026-12-23" }]
  assert.equal(isDuplicateToday(send, "2026-12-23", log), true)
  assert.equal(isDuplicateToday(send, "2026-12-24", log), false)
  assert.equal(isDuplicateToday({ ...send, recipient: "ravi@x.com" }, "2026-12-23", log), false)
  assert.equal(isDuplicateToday(send, "2026-12-23", [{ ...log[0], status: "failed" }]), false)
  assert.equal(isDailyDedupeKind("board_report"), false)
  assert.equal(isDailyDedupeKind("hr_reminder"), true)
  assert.equal(isDailyDedupeKind("decision-request"), true)
})

// ---- HR sender ----------------------------------------------------------

test("Martin is never From or Reply-To on a chase/briefing", () => {
  const r = applyHrSenderRule({ from: "Martin Wallis-Keyworth <noreply@theltzgroup.com>", replyTo: ["martin@lessthanzerobarbers.com"] })
  assert.equal(r.from, HR_FROM)
  assert.deepEqual(r.replyTo, [HR_REPLY_TO])
  assert.equal(isMartinSender(r.from), false)
  const own = applyHrSenderRule({ from: "Martin <noreply@theltzgroup.com>", replyTo: [], ceoOwned: true })
  assert.equal(own.rewritten, false)
})

test("no source file hard-codes Martin as a sender or reply-to", () => {
  for (const f of SOURCE) {
    if (f.endsWith("hr-sender-shared.ts")) continue
    const src = readFileSync(f, "utf8")
    assert.doesNotMatch(src, /Martin Wallis-Keyworth\s*</, f)
    assert.doesNotMatch(src, /replyTo:\s*\[?\s*["'`]martin@/i, f)
  }
  const brief = readFileSync(join(ROOT, "scripts/send-1-2-1-manager-briefing.ts"), "utf8")
  assert.match(brief, /HR_FROM|LTZ HR/)
  assert.match(brief, /HR_REPLY_TO|hr@lessthanzerobarbers\.com/)
})

// ---- Company team -------------------------------------------------------

test("Company team is exactly the five named leaders", () => {
  assert.deepEqual([...COMPANY_TEAM_EMAILS].sort(), [
    "cosmin@lessthanzerobarbers.com",
    "luke@lessthanzerobarbers.com",
    "mario@lessthanzerobarbers.com",
    "martin@lessthanzerobarbers.com",
    "ravi@lessthanzerobarbers.com",
  ])
  assert.equal(isCompanyEmail("kieran@lessthanzerobarbers.com"), false)
  assert.equal(isCompanyEmail("anyone@lessthanzerobarbers.com"), false)
  assert.equal(isCompanyEmail(" Cosmin@LessThanZeroBarbers.com "), true)
})

// ---- RAG / Critical -----------------------------------------------------

test("no RAG components or 'Critical' label in UI or email code", () => {
  for (const f of SOURCE) {
    const src = readFileSync(f, "utf8")
    assert.doesNotMatch(src, /\bRagDot\b|\bRagBadge\b|rag-select|\bRagSelect\b|\bragChip\b/, f)
    if (/\/(app|components)\//.test(f)) assert.doesNotMatch(src, /["'>]\s*Critical\b/, f)
  }
  const wf = readFileSync(join(ROOT, "lib/weekly-workflow.ts"), "utf8")
  assert.doesNotMatch(wf, /RAG|rated red|\b(?:GREEN|AMBER|RED)\b/)
})
