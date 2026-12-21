import "server-only"
// Daily decisions-notify step. Production only: preview shares the production
// database, so it never sends or writes from there. Each notice is recorded in
// decision_notifications before the email goes, so re-runs never double-send.
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { sendEmail } from "@/lib/email"
import {
  CEO,
  NOTIFY_KIND,
  groupNoticesByRecipient,
  leaderName,
  planNotices,
  viewAll,
  type DecisionEvent,
  type NotificationStage,
  type PlannedNotice,
} from "@/lib/decisions/decision-shared"
import { SEED_DECISIONS } from "@/lib/decisions/seed-shared"
import { schemaReady } from "@/lib/decisions/store"

type Row = Record<string, unknown>
async function rows(q: ReturnType<typeof sql>): Promise<Row[]> {
  const res = await db.execute(q)
  return (res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])
}

const STAGE_RANK: Record<NotificationStage, number> = { request: 0, overdue: 1, escalation: 2 }
const SUBJECT: Record<NotificationStage, string> = {
  request: "Decision needed",
  overdue: "Decision overdue",
  escalation: "Decision escalated",
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)
const fmt = (ymd: string | null) =>
  ymd ? new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "not set"

function render(recipient: string, items: PlannedNotice[], baseUrl: string): { subject: string; html: string; stage: NotificationStage } {
  const stage = items.reduce<NotificationStage>((a, n) => (STAGE_RANK[n.stage] > STAGE_RANK[a] ? n.stage : a), "request")
  const lines = items
    .map((n) => {
      const late = n.stage === "request" ? "" : ` — ${n.daysOverdue} day(s) overdue${n.stage === "escalation" ? ", escalated to Cosmin" : ""}`
      return `<li><a href="${baseUrl}/decisions/${encodeURIComponent(n.decisionId)}">${esc(n.title)}</a> · decide by ${fmt(n.decideBy)}${late}</li>`
    })
    .join("")
  const subject = `${SUBJECT[stage]}: ${items.length === 1 ? items[0].title : `${items.length} decisions`}`
  const html = `<p>Hi ${esc(leaderName(recipient).split(" ")[0])},</p><p>These decisions need you:</p><ul>${lines}</ul><p><a href="${baseUrl}/decisions">Open the decision queue</a></p>`
  return { subject, html, stage }
}

export type NotifyResult = { ok: boolean; mode: "skipped" | "sent"; reason?: string; planned: number; emails: number; failed: number }

export async function runDecisionNotifications(now = new Date()): Promise<NotifyResult> {
  if (process.env.VERCEL_ENV !== "production") return { ok: true, mode: "skipped", reason: "not production", planned: 0, emails: 0, failed: 0 }
  if (!(await schemaReady())) return { ok: true, mode: "skipped", reason: "decision-layer.sql not applied", planned: 0, emails: 0, failed: 0 }

  const events = (await rows(sql`select payload from decision_events order by id asc`)).map(
    (r) => (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) as DecisionEvent,
  )
  const sent = new Set((await rows(sql`select notice_key from decision_notifications`)).map((r) => String(r.notice_key)))
  const notices = planNotices(viewAll(SEED_DECISIONS, events, now), now, sent).filter((n) => n.recipient !== CEO)
  const baseUrl = (process.env.BETTER_AUTH_URL ?? "").replace(/\/$/, "")

  let emails = 0
  let failed = 0
  for (const [recipient, items] of groupNoticesByRecipient(notices)) {
    const claimed: PlannedNotice[] = []
    for (const n of items) {
      const r = await rows(
        sql`insert into decision_notifications (notice_key, decision_id, recipient, stage) values (${n.key}, ${n.decisionId}, ${n.recipient}, ${n.stage}) on conflict (notice_key) do nothing returning id`,
      )
      if (r.length) claimed.push(n)
    }
    if (!claimed.length) continue
    const { subject, html, stage } = render(recipient, claimed, baseUrl)
    const res = await sendEmail({ to: recipient, subject, html, kind: NOTIFY_KIND[stage] })
    if (res.ok) emails++
    else {
      failed++
      for (const n of claimed) await db.execute(sql`delete from decision_notifications where notice_key = ${n.key}`)
    }
  }
  return { ok: failed === 0, mode: "sent", planned: notices.length, emails, failed }
}
