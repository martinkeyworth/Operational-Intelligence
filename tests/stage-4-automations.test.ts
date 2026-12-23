import { test } from "node:test"
import assert from "node:assert/strict"
import { planAgeing } from "@/lib/routing/ageing-shared"
import type { Person, RoutedItem, RoutingDirectory } from "@/lib/routing/routing-shared"
import { statusFromResponse } from "@/lib/cron-ledger-shared"
import { summariseCronHealth, jobKey, type LedgerRun } from "@/lib/cron-health-shared"
import { CRON_REGISTER } from "@/lib/cron-register-shared"
import { canViewPayslips } from "@/lib/access-rules"

// Synthetic people only.
const martin: Person = { userId: "u-martin", email: "martin@example.test", name: "Martin" }
const cosmin: Person = { userId: "u-cosmin", email: "cosmin@example.test", name: "Cosmin" }
const luke: Person = { userId: "u-luke", email: "luke@example.test", name: "Luke" }
const rossco: Person = { userId: "u-rossco", email: "rossco@example.test", name: "Rossco" }
const people = [martin, cosmin, luke, rossco]
const dir: RoutingDirectory = {
  ceo: martin,
  coo: cosmin,
  hr: luke,
  training: null,
  marketing: null,
  siteManagers: { 2: [rossco] },
  siteNames: { 2: "Cavendish" },
}
const ctx = { people, dir, todayIso: "2026-12-17" }

const item = (over: Partial<RoutedItem> = {}): RoutedItem => ({
  key: "payslip:1:individual",
  category: "Payslip",
  title: "Payslip individual side cannot be confirmed",
  detail: "",
  href: null,
  siteId: 2,
  ownerUserIds: [rossco.userId],
  ownerLabel: "Rossco",
  rule: "site-confirmation",
  reason: "Named site manager",
  unrouted: false,
  escalated: false,
  overdue: false,
  dueDate: "2026-12-01",
  ...over,
})

test("Two aged actions with the same title in one run create ONE RAID item and link the second", () => {
  const a = item({ key: "payslip:1:individual" })
  const b = item({ key: "payslip:2:individual" })
  const { ops } = planAgeing({ items: [a, b], links: [], raid: [], ctx })
  const creates = ops.filter((o) => o.op === "create")
  const planned = ops.filter((o) => o.op === "link-planned")
  assert.equal(creates.length, 1)
  assert.equal(planned.length, 1)
  assert.equal(planned[0].op === "link-planned" && planned[0].primaryActionKey, a.key)
})

test("Different titles still create separate RAID items", () => {
  const a = item({ key: "k1" })
  const b = item({ key: "k2", title: "Approve holiday: someone" })
  const { ops } = planAgeing({ items: [a, b], links: [], raid: [], ctx })
  assert.equal(ops.filter((o) => o.op === "create").length, 2)
})

test("Paused channel is recorded as skipped with the reason, not ok", () => {
  const r = statusFromResponse(200, { ok: true, step: "x", paused: "raid-ai" })
  assert.equal(r.status, "skipped")
  assert.match(r.error ?? "", /^paused: channel raid-ai/)
  assert.equal(statusFromResponse(200, { skipped: "London hour is 7" }).error, "skipped: London hour is 7")
})

const reg = CRON_REGISTER.find((e) => e.id === "escalate")!
const feeds = CRON_REGISTER.find((e) => e.id === "feeds-poll")!
const run = (job: string, startedAt: string, status = "ok", errorSummary: string | null = null): LedgerRun => ({
  job,
  startedAt,
  status,
  errorSummary,
})

test("Health: never-run, error-then-recovered and double fire are flagged", () => {
  const j = jobKey(reg)
  const health = summariseCronHealth(
    [
      run(j, "2026-12-21T07:05:00Z", "error", "boom"),
      run(j, "2026-12-22T07:05:00Z"),
      run(j, "2026-12-22T09:05:00Z"),
    ],
    [reg, CRON_REGISTER.find((e) => e.id === "retention")!],
  )
  const esc = health[0]
  assert.deepEqual(esc.flags.sort(), ["double-fire", "error-then-recovered"])
  assert.deepEqual(esc.doubleFireDays, ["2026-12-22"])
  assert.deepEqual(health[1].flags, ["never-run"])
})

test("Health: hourly jobs are never flagged as double fire; paused is surfaced", () => {
  const j = jobKey(feeds)
  const h = summariseCronHealth(
    [run(j, "2026-12-22T10:15:00Z"), run(j, "2026-12-22T11:15:00Z"), run(j, "2026-12-22T12:15:00Z", "skipped", "paused: channel x is off")],
    [feeds],
  )[0]
  assert.deepEqual(h.flags, ["paused"])
})

test("Health covers every register entry exactly once", () => {
  const h = summariseCronHealth([])
  assert.equal(h.length, CRON_REGISTER.length)
  assert.equal(new Set(h.map((x) => x.job)).size, CRON_REGISTER.length)
})

test("Payslips: self or HR only", () => {
  const hr = { id: "u-luke", email: "luke@lessthanzerobarbers.com", isOwner: false, isHrLead: true } as never
  const barber = { id: "u-b", email: "b@example.test", isOwner: false, isHrLead: false } as never
  assert.equal(canViewPayslips(barber, { userId: "u-b" }), true)
  assert.equal(canViewPayslips(barber, { userId: "u-other" }), false)
  assert.equal(canViewPayslips(hr, { userId: "u-other" }), true)
})
