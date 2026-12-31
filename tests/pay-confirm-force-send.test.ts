import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  buildPayConfirmRequestEmail,
  canForceSendPayRequest,
  FORCE_SEND_ACTION,
  forceSendWeek,
  mergeRequestHistory,
  PAY_CONFIRM_REQUEST_KIND,
  requestWeeks,
  runForceSendRequest,
  runPayConfirmRequest,
} from "../lib/pay-confirm-request-shared"
import { canManagePayslips, isHrUser, type RuleUser } from "../lib/access-rules"
import type { PayWeekRow } from "../lib/pay-oversight-shared"

type IndState = "confirmed" | "missing" | "disputed" | "not-due"
const wk = (weekEnding: string, state: IndState, opts: { gross?: number | null; finished?: boolean; excluded?: boolean } = {}) =>
  ({
    weekEnding,
    finished: opts.finished ?? true,
    gross: opts.gross === undefined ? 128 : opts.gross,
    individual: { state },
    scope: { kind: opts.excluded ? "excluded" : "apprentice" },
  }) as unknown as PayWeekRow

const user = (u: Partial<RuleUser>) => u as RuleUser

// Jake Wright live case: every earlier week settled, w/e 26 Dec 2026 paid per payroll
// but payment not yet recorded in the app → "Not due — awaiting HR: record payment".
const jake = { name: "Jake Wright", loginEmail: "jjwright2308@gmail.com" }
const jakeTimeline = [
  wk("2026-12-26", "not-due"),
  wk("2026-12-19", "confirmed"),
  wk("2026-12-12", "confirmed"),
  wk("2027-01-02", "not-due", { finished: false }),
]

function deps(isHr: boolean, weeks = jakeTimeline) {
  const sent: { to: string; subject: string; html: string; kind: string }[] = []
  const audits: { weekEnding: string; emailLogId: number | null; sent: boolean; actor: { id: string; name: string } }[] = []
  return {
    sent,
    audits,
    deps: {
      isHr,
      actor: { id: "luke-id", name: "Luke Dilly" },
      loadPerson: async () => jake,
      loadWeeks: async () => weeks,
      send: async (m: { to: string; subject: string; html: string; kind: string }) => {
        sent.push(m)
        return { ok: true }
      },
      latestLogId: async () => 5001,
      record: async (e: (typeof audits)[number]) => {
        audits.push(e)
        return { id: 9001, at: "2026-12-31T12:00:00.000Z" }
      },
    },
  }
}

// (a) Hidden from non-HR users
test("force-send is HR only: the same predicate as the app's HR check", () => {
  for (const u of [
    user({ isOwner: true }),
    user({ isHrLead: true }),
    user({}),
    user({ isOwner: false, isHrLead: false, canViewDashboard: true } as Partial<RuleUser>),
  ]) {
    assert.equal(canForceSendPayRequest(u), isHrUser(u))
    assert.equal(canForceSendPayRequest(u), canManagePayslips(u))
  }
  assert.equal(canForceSendPayRequest(user({ isOwner: true })), true)
  assert.equal(canForceSendPayRequest(user({ isHrLead: true })), true)
  assert.equal(canForceSendPayRequest(user({})), false)
  assert.equal(canForceSendPayRequest(null), false)
})

test("non-HR: the server refuses without sending or auditing", async () => {
  const { sent, audits, deps: d } = deps(false)
  const r = await runForceSendRequest(d)
  assert.equal(r.ok, false)
  assert.equal(sent.length, 0)
  assert.equal(audits.length, 0)
})

test("non-HR: the control is not rendered (page passes forceSend only for HR; component renders only when set)", () => {
  const page = readFileSync(new URL("../app/people/[id]/page.tsx", import.meta.url), "utf8")
  assert.match(page, /const isHr = canManagePayslips\(user\)/)
  assert.match(page, /const forceSend = isHr && timeline \? \{ weekEnding: forceSendWeek\(timeline\.weeks\) \} : null/)
  assert.match(page, /forceSend=\{forceSend\}/)
  const comp = readFileSync(new URL("../components/pay/pay-confirm-request-button.tsx", import.meta.url), "utf8")
  assert.match(comp, /\{forceSend && maskedRecipient && !forcing && \(/)
  const action = readFileSync(new URL("../app/pay-oversight/request-actions.ts", import.meta.url), "utf8")
  assert.match(action, /canForceSendPayRequest\(user\)/)
})

// (b) Jake Wright w/e 26 Dec 2026, Not due
test("Jake w/e 26 Dec 2026 (Not due, awaiting HR payment record): normal request has 0 weeks, force-send targets it", () => {
  assert.deepEqual(requestWeeks(jakeTimeline), [])
  assert.equal(forceSendWeek(jakeTimeline), "2026-12-26")
})

test("force-send sends the standard email for the Not due week and audits who/person/week", async () => {
  const { sent, audits, deps: d } = deps(true)
  const r = await runForceSendRequest(d)
  assert.equal(r.ok, true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].to, "jjwright2308@gmail.com")
  assert.equal(sent[0].kind, PAY_CONFIRM_REQUEST_KIND)
  const standard = buildPayConfirmRequestEmail("Jake Wright", ["2026-12-26"])
  assert.equal(sent[0].subject, standard.subject)
  assert.equal(sent[0].html, standard.html)
  assert.ok(sent[0].html.includes("26 Dec 2026"))
  assert.match(sent[0].html, /Nobody can do it for you/)
  assert.deepEqual(audits, [
    { weekEnding: "2026-12-26", emailLogId: 5001, sent: true, error: null, actor: { id: "luke-id", name: "Luke Dilly" } },
  ])
  if (r.ok) assert.equal(r.auditId, 9001)
  assert.equal(FORCE_SEND_ACTION, "force-sent")
})

test("force-send picks the LATEST unconfirmed week; skips unfinished, unpriced, excluded and settled weeks", () => {
  assert.equal(
    forceSendWeek([
      wk("2026-12-05", "missing"),
      wk("2026-12-12", "not-due"),
      wk("2026-12-19", "disputed"),
      wk("2026-12-26", "not-due", { gross: null }),
      wk("2027-01-02", "not-due", { finished: false }),
      wk("2026-12-24", "not-due", { excluded: true }),
    ]),
    "2026-12-12",
  )
  assert.equal(forceSendWeek([wk("2026-12-19", "confirmed")]), null)
})

test("failed send is still audited and reported as failed", async () => {
  const { audits, deps: d } = deps(true)
  const r = await runForceSendRequest({ ...d, send: async () => ({ ok: false, error: "Resend 429" }) })
  assert.equal(r.ok, false)
  assert.equal(audits.length, 1)
  assert.equal(audits[0].sent, false)
})

test("force-sends appear in the record's request history, newest first", () => {
  const h = mergeRequestHistory(
    [{ source: "app", id: 1, at: "2026-12-20T09:00:00.000Z", status: "sent", chase: false } as never],
    [],
    [
      {
        source: "override",
        id: 9001,
        at: "2026-12-31T12:00:00.000Z",
        weekEnding: "2026-12-26",
        triggeredBy: "Luke Dilly",
        emailLogId: 5001,
        sent: true,
      },
    ],
  )
  assert.equal(h[0].source, "override")
  assert.equal(h.length, 2)
})

// (c) Normal flow unchanged
test("normal request is unchanged: Not due weeks are still excluded and nothing is sent", async () => {
  const sent: unknown[] = []
  const r = await runPayConfirmRequest({
    isOwner: true,
    loadPerson: async () => jake,
    loadWeeks: async () => jakeTimeline,
    send: async (m) => {
      sent.push(m)
      return { ok: true }
    },
    latestLogId: async () => 1,
  })
  assert.equal(r.ok, false)
  assert.equal(sent.length, 0)
})

test("normal request still lists only missing finished weeks and keeps its owner-only rule and button gate", async () => {
  const weeks = [wk("2026-12-12", "missing"), wk("2026-12-19", "not-due")]
  assert.deepEqual(requestWeeks(weeks), ["2026-12-12"])
  const r = await runPayConfirmRequest({
    isOwner: false,
    loadPerson: async () => jake,
    loadWeeks: async () => weeks,
    send: async () => ({ ok: true }),
    latestLogId: async () => 1,
  })
  assert.equal(r.ok, false)
  const comp = readFileSync(new URL("../components/pay/pay-confirm-request-button.tsx", import.meta.url), "utf8")
  assert.match(comp, /disabled=\{pending \|\| outstanding === 0\}/)
  const page = readFileSync(new URL("../app/people/[id]/page.tsx", import.meta.url), "utf8")
  assert.match(page, /showStandard=\{user\.isOwner\}/)
})
