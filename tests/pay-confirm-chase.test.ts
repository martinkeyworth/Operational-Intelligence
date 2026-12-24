import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import {
  PAY_CONFIRM_CHASE_KIND,
  buildPayConfirmChaseEmail,
  isChaseDue,
  londonDate,
  planPayConfirmChases,
  type ChasePerson,
} from "@/lib/pay-confirm-chase-shared"
import { CRON_REGISTER } from "@/lib/cron-register-shared"
import { KIND_POLICY } from "@/lib/ceo-chase-policy-shared"
import { HR_FROM, HR_REPLY_TO } from "@/lib/hr-sender-shared"
import type { PayWeekRow } from "@/lib/pay-oversight-shared"

const week = (weekEnding: string, individual: string = "missing"): PayWeekRow =>
  ({ weekEnding, scope: { kind: "in-scope" }, individual: { state: individual } }) as unknown as PayWeekRow

const jake = (weeks: PayWeekRow[], loginEmail: string | null = "jake@example.com"): ChasePerson => ({
  barberId: 17,
  name: "Jake Wright",
  loginEmail,
  weeks,
})

const NOW = new Date("2026-12-25T09:00:00Z")

test("first contact today counts as today's chase; next day is due", () => {
  assert.equal(isChaseDue(null, NOW), true)
  assert.equal(isChaseDue("2026-12-25T07:00:00Z", NOW), false)
  assert.equal(isChaseDue("2026-12-24T15:00:00Z", NOW), true)
  assert.equal(londonDate(new Date("2026-06-30T23:30:00Z")), "2026-07-01")
})

test("HR@ email logged 24 Dec → Jake chased 25 Dec, not again the same day", () => {
  const people = [jake([week("2026-10-24"), week("2026-10-31")])]
  const ext = { barberId: 17, at: "2026-12-24T12:00:00Z", source: "external" as const }
  const day1 = planPayConfirmChases({ people, prior: [ext], now: NOW })
  assert.equal(day1[0].decision, "send")
  assert.equal(day1[0].chaseNumber, 1)
  const after = planPayConfirmChases({
    people,
    prior: [ext, { barberId: 17, at: "2026-12-25T09:00:05Z", source: "app-chase" }],
    now: new Date("2026-12-25T10:00:00Z"),
  })
  assert.equal(after[0].decision, "already-chased-today")
  const day2 = planPayConfirmChases({
    people,
    prior: [ext, { barberId: 17, at: "2026-12-25T09:00:05Z", source: "app-chase" }],
    now: new Date("2026-12-26T09:00:00Z"),
  })
  assert.equal(day2[0].decision, "send")
  assert.equal(day2[0].chaseNumber, 2)
})

test("stops immediately when every week is confirmed or disputed", () => {
  const done = jake([week("2026-10-24", "confirmed"), week("2026-10-31", "disputed")])
  assert.deepEqual(planPayConfirmChases({ people: [done], prior: [], now: NOW }), [])
})

test("everyone with outstanding weeks is in scope; never Martin; no login flagged", () => {
  const plan = planPayConfirmChases({
    people: [
      jake([week("2026-10-24")]),
      { barberId: 14, name: "Martin", loginEmail: "Martin@lessthanzerobarbers.com", weeks: [week("2026-10-24")] },
      { barberId: 9, name: "Ann", loginEmail: null, weeks: [week("2026-10-24")] },
    ],
    prior: [],
    now: NOW,
  })
  const by = Object.fromEntries(plan.map((p) => [p.barberId, p.decision]))
  assert.deepEqual(by, { 17: "send", 14: "ceo-excluded", 9: "no-login-email" })
})

test("email is From LTZ HR, Reply-To HR@, individual wording, escapes names", () => {
  const m = buildPayConfirmChaseEmail("<b>Jake</b>", ["2026-10-24"])
  assert.equal(m.from, HR_FROM)
  assert.equal(m.replyTo, HR_REPLY_TO)
  assert.match(m.subject, /1 week outstanding/)
  assert.match(m.html, /every 24 hours/)
  assert.ok(!m.html.includes("<b>Jake"))
})

test("cron: daily 09:00 UK, both UTC hours, matches vercel.json; kind is own-item", () => {
  const e = CRON_REGISTER.find((x) => x.id === "pay-confirm-chase")
  assert.ok(e)
  assert.deepEqual(e.schedules, ["0 8,9 * * *"])
  assert.equal(e.uk.kind, "at")
  const cfg = JSON.parse(fs.readFileSync("vercel.json", "utf8"))
  assert.ok(cfg.crons.some((c: { path: string; schedule: string }) => c.path === "/api/cron/team?step=pay-confirm-chase" && c.schedule === "0 8,9 * * *"))
  assert.equal(KIND_POLICY[PAY_CONFIRM_CHASE_KIND].decision, "own-item")
})
