import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { hrAuditLog } from "@/lib/db/schema"
import { sendEmail } from "@/lib/email"
import { loadPayTimelines } from "@/lib/pay-oversight"
import {
  EXTERNAL_REQUEST_ACTION,
  EXTERNAL_REQUEST_ENTITY,
  PAY_CONFIRM_REQUEST_KIND,
} from "@/lib/pay-confirm-request-shared"
import {
  CHASE_AUDIT_ACTION,
  CHASE_AUDIT_ENTITY,
  PAY_CONFIRM_CHASE_KIND,
  PAY_CONFIRM_CHASE_RULE,
  buildPayConfirmChaseEmail,
  planPayConfirmChases,
  type ChasePerson,
  type ChasePlanRow,
  type PriorContact,
} from "@/lib/pay-confirm-chase-shared"

type Row = Record<string, unknown>
const rows = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: Row[] }).rows

/** Sends only on production; preview and local runs are always a dry run. */
export function payConfirmChaseSendBlock(): string | null {
  return process.env.VERCEL_ENV === "production" ? null : "Not production — dry run only"
}

async function loadChasePeople(): Promise<ChasePerson[]> {
  const timelines = await loadPayTimelines()
  const ids = timelines.map((t) => t.person.barberId)
  if (ids.length === 0) return []
  const emails = await rows(sql`
    select b.id, u.email from barbers b left join "user" u on u.id = b.user_id
    where b.id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`)
  const byId = new Map(emails.map((r) => [Number(r.id), r.email ? String(r.email) : null]))
  return timelines.map((t) => ({
    barberId: t.person.barberId,
    name: t.person.name,
    loginEmail: byId.get(t.person.barberId) ?? null,
    weeks: t.weeks,
  }))
}

/** Every earlier contact about own pay confirmations: app chases, owner requests, logged external requests. */
async function loadPriorContacts(barberIds: number[]): Promise<PriorContact[]> {
  if (barberIds.length === 0) return []
  const idList = sql.join(barberIds.map((i) => sql`${i}`), sql`, `)
  const [app, ext] = await Promise.all([
    rows(sql`
      select b.id as barber_id, l.kind, l.created_at
      from barbers b
      join "user" u on u.id = b.user_id
      join email_log l on lower(l.recipient) = lower(u.email)
        and l.kind in (${PAY_CONFIRM_CHASE_KIND}, ${PAY_CONFIRM_REQUEST_KIND}) and l.status = 'sent'
      where b.id in (${idList})`),
    rows(sql`
      select barber_id, created_at from hr_audit_log
      where entity = ${EXTERNAL_REQUEST_ENTITY} and action = ${EXTERNAL_REQUEST_ACTION}
        and barber_id in (${idList})`),
  ])
  return [
    ...app.map((r) => ({
      barberId: Number(r.barber_id),
      at: new Date(String(r.created_at)).toISOString(),
      source: (String(r.kind) === PAY_CONFIRM_CHASE_KIND ? "app-chase" : "app-request") as PriorContact["source"],
    })),
    ...ext.map((r) => ({
      barberId: Number(r.barber_id),
      at: new Date(String(r.created_at)).toISOString(),
      source: "external" as const,
    })),
  ]
}

export async function planChases(now = new Date()): Promise<ChasePlanRow[]> {
  const people = await loadChasePeople()
  const prior = await loadPriorContacts(people.map((p) => p.barberId))
  return planPayConfirmChases({ people, prior, now })
}

export type ChaseRunResult = {
  rule: string
  dryRun: boolean
  blocked: string | null
  plan: Omit<ChasePlanRow, "to">[]
  sent: { barberId: number; emailLogId: number | null; auditId: number }[]
  failed: { barberId: number; error: string }[]
}

/** Daily 09:00 UK. Recomputes outstanding weeks live, so it stops the moment a person is done. */
export async function runPayConfirmChase(opts: { dry?: boolean; now?: Date } = {}): Promise<ChaseRunResult> {
  const now = opts.now ?? new Date()
  const plan = await planChases(now)
  const blocked = payConfirmChaseSendBlock()
  const dryRun = Boolean(opts.dry) || blocked !== null
  const result: ChaseRunResult = {
    rule: PAY_CONFIRM_CHASE_RULE,
    dryRun,
    blocked,
    plan: plan.map(({ to: _to, ...rest }) => rest),
    sent: [],
    failed: [],
  }
  if (dryRun) return result
  for (const row of plan) {
    if (row.decision !== "send" || !row.to) continue
    const mail = buildPayConfirmChaseEmail(row.name, row.weeks)
    const res = await sendEmail({
      to: row.to,
      from: mail.from,
      replyTo: mail.replyTo,
      subject: mail.subject,
      html: mail.html,
      kind: PAY_CONFIRM_CHASE_KIND,
    })
    if (!res.ok) {
      result.failed.push({ barberId: row.barberId, error: res.error ?? res.skipped ?? "send failed" })
      continue
    }
    const logRow = await rows(sql`
      select id from email_log where kind = ${PAY_CONFIRM_CHASE_KIND} and lower(recipient) = lower(${row.to})
        and subject = ${mail.subject} order by id desc limit 1`)
    const emailLogId = logRow[0] ? Number(logRow[0].id) : null
    const [audit] = await db
      .insert(hrAuditLog)
      .values({
        barberId: row.barberId,
        entity: CHASE_AUDIT_ENTITY,
        entityId: String(row.barberId),
        action: CHASE_AUDIT_ACTION,
        summary: `24-hour pay-confirmation chase #${row.chaseNumber} sent: ${row.weeks.length} week(s) outstanding`,
        detail: { rule: PAY_CONFIRM_CHASE_RULE, emailLogId, weeks: row.weeks, chaseNumber: row.chaseNumber, sentByApp: true },
        actorUserId: null,
        actorName: "System (24-hour pay-confirmation chase)",
      })
      .returning({ id: hrAuditLog.id })
    result.sent.push({ barberId: row.barberId, emailLogId, auditId: audit.id })
  }
  return result
}
