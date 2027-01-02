import "server-only"
import { cache } from "react"
import { sql, type SQL } from "drizzle-orm"
import { db } from "@/lib/db"
import { londonToday } from "@/lib/dates-shared"
import { audit } from "@/lib/hr-audit"
import { ROUTE_OWNER_EMAILS } from "@/lib/breach-routes"
import {
  payQueryActionSpec,
  type PayQuery,
  type PayQueryReason,
  type PayQueryResolution,
  type PayQuerySide,
  type PayQueryTarget,
} from "@/lib/pay-query-shared"

type Row = Record<string, unknown>
const rowsOf = (res: unknown): Row[] => (res as { rows?: Row[] }).rows ?? (res as Row[])
async function rows(q: SQL): Promise<Row[]> {
  return rowsOf(await db.execute(q))
}
const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))
const ts = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())

export const PAY_QUERY_LOCK =
  "Pay queries are switched off here: they only record on the live app once scripts/pay-queries.sql is applied."

export const payQuerySchemaReady = cache(async (): Promise<boolean> => {
  try {
    const [r] = await rows(sql`select to_regclass('public.pay_queries') is not null as ok`)
    return r?.ok === true
  } catch {
    return false
  }
})

/** Preview shares the production database, so writes only happen on the live app once migrated. */
export async function payQueryWriteBlock(): Promise<string | null> {
  if (process.env.VERCEL_ENV !== "production") return PAY_QUERY_LOCK
  if (!(await payQuerySchemaReady())) return PAY_QUERY_LOCK
  return null
}

function toQuery(r: Row): PayQuery {
  return {
    id: Number(r.id),
    barberId: Number(r.barber_id),
    weekEnding: iso(r.week_ending),
    payslipId: r.payslip_id == null ? null : Number(r.payslip_id),
    periodLabel: String(r.period_label),
    side: String(r.side) as PayQuerySide,
    reasonCode: String(r.reason_code) as PayQueryReason,
    details: String(r.details ?? ""),
    raisedByUserId: String(r.raised_by_user_id),
    raisedByName: String(r.raised_by_name),
    raisedAt: ts(r.raised_at)!,
    status: r.status === "resolved" ? "resolved" : "open",
    actionId: r.action_id == null ? null : Number(r.action_id),
    resolvedAt: ts(r.resolved_at),
    resolvedByName: r.resolved_by_name == null ? null : String(r.resolved_by_name),
    resolutionOutcome: r.resolution_outcome == null ? null : (String(r.resolution_outcome) as PayQueryResolution),
    resolutionNote: r.resolution_note == null ? null : String(r.resolution_note),
  }
}

/** Queries for one pay week or one payslip, newest first. Empty until migrated. */
export async function loadPayQueriesFor(target: PayQueryTarget): Promise<PayQuery[]> {
  if (!(await payQuerySchemaReady())) return []
  const where =
    target.kind === "week"
      ? sql`barber_id = ${target.barberId} and week_ending = ${target.weekEnding}::date`
      : sql`payslip_id = ${target.payslipId}`
  return (await rows(sql`select * from pay_queries where ${where} order by raised_at desc, id desc`)).map(toQuery)
}

export async function loadPayQueriesForBarber(barberId: number): Promise<PayQuery[]> {
  if (!(await payQuerySchemaReady())) return []
  return (await rows(sql`select * from pay_queries where barber_id = ${barberId} order by raised_at desc, id desc`)).map(toQuery)
}

async function hrOwners(): Promise<{ id: string; name: string }[]> {
  const res = await rows(sql`select id, name, email from "user" where lower(email) in (${sql.join(ROUTE_OWNER_EMAILS.map((e) => sql`${e}`), sql`, `)})`)
  return ROUTE_OWNER_EMAILS.flatMap((e) => {
    const r = res.find((x) => String(x.email).toLowerCase() === e)
    return r ? [{ id: String(r.id), name: String(r.name) }] : []
  })
}

/**
 * Record the query and its HR action in one transaction. Touches nothing in
 * pay_week_confirmations or payslip confirmations.
 */
export async function raisePayQuery(input: {
  actor: { id: string; name: string }
  target: PayQueryTarget
  personName: string
  side: PayQuerySide
  reasonCode: PayQueryReason
  details: string
}): Promise<{ ok: true; queryId: number; actionId: number } | { ok: false; error: string }> {
  const block = await payQueryWriteBlock()
  if (block) return { ok: false, error: block }
  const owners = await hrOwners()
  const [owner, ...co] = owners
  if (!owner) return { ok: false, error: "HR (Luke / Cosmin) could not be found to own this query. Nothing was recorded." }
  const raisedOn = londonToday()
  const t = input.target
  const periodLabel = t.kind === "week" ? `Week ending ${t.weekEnding}` : t.periodLabel

  const out = await db.transaction(async (tx) => {
    const q = rowsOf(
      await tx.execute(sql`
        insert into pay_queries (barber_id, week_ending, payslip_id, period_label, side, reason_code, details, raised_by_user_id, raised_by_name)
        values (${t.barberId}, ${t.kind === "week" ? t.weekEnding : null}::date, ${t.kind === "payslip" ? t.payslipId : null},
          ${periodLabel}, ${input.side}, ${input.reasonCode}, ${input.details}, ${input.actor.id}, ${input.actor.name})
        returning id`),
    )[0]
    const queryId = Number(q.id)
    const spec = payQueryActionSpec({
      id: queryId,
      personName: input.personName,
      target: t,
      side: input.side,
      raisedByName: input.actor.name,
      reasonCode: input.reasonCode,
      details: input.details,
      raisedOn,
    })
    const coIds = co.map((c) => c.id)
    const a = rowsOf(
      await tx.execute(sql`
        insert into actions (title, description, function_area, owner, owner_user_id, co_owner_user_ids, priority, status, rag,
          due_date, entry_type, checklist, source_note, created_by_user_id)
        values (${spec.title}, ${spec.description}, ${spec.functionArea}, ${owner.name}, ${owner.id},
          ${coIds.length ? sql`array[${sql.join(coIds.map((c) => sql`${c}`), sql`, `)}]::text[]` : sql`array[]::text[]`},
          'High', 'Open', 'amber', ${spec.dueDate}::date, 'Action',
          ${JSON.stringify(spec.checklist.map((label) => ({ label, done: false })))}::jsonb, ${spec.key}, ${input.actor.id})
        returning id`),
    )[0]
    const actionId = Number(a.id)
    await tx.execute(sql`update pay_queries set action_id = ${actionId} where id = ${queryId}`)
    return { queryId, actionId, spec }
  })

  await audit({
    actor: input.actor,
    action: "pay-query-raised",
    summary: `${input.actor.name} (${input.side === "manager" ? "manager" : "CEO / HR"}) queried ${input.personName}'s pay for ${periodLabel.toLowerCase()}`,
    barberId: t.barberId,
    entity: "pay_queries",
    entityId: out.queryId,
    detail: {
      side: input.side,
      reasonCode: input.reasonCode,
      weekEnding: t.kind === "week" ? t.weekEnding : null,
      payslipId: t.kind === "payslip" ? t.payslipId : null,
      actionId: out.actionId,
      actionDue: out.spec.dueDate,
      raidOn: out.spec.raidOn,
      escalateOn: out.spec.escalateOn,
      confirmationStateChanged: false,
    },
  })
  return { ok: true, queryId: out.queryId, actionId: out.actionId }
}

/** HR records the outcome; the query stops counting as open and its action closes. */
export async function resolvePayQuery(input: {
  actor: { id: string; name: string }
  queryId: number
  outcome: PayQueryResolution
  note: string
}): Promise<{ ok: true; barberId: number; target: PayQueryTarget } | { ok: false; error: string }> {
  const block = await payQueryWriteBlock()
  if (block) return { ok: false, error: block }
  const [row] = await rows(sql`select * from pay_queries where id = ${input.queryId}`)
  if (!row) return { ok: false, error: "Query not found." }
  const q = toQuery(row)
  if (q.status !== "open") return { ok: false, error: "This query is already resolved." }
  if (q.raisedByUserId === input.actor.id) return { ok: false, error: "You can't resolve a query you raised yourself." }

  const updated = await db.transaction(async (tx) => {
    const res = rowsOf(
      await tx.execute(sql`
        update pay_queries set status = 'resolved', resolved_at = now(), resolved_by_user_id = ${input.actor.id},
          resolved_by_name = ${input.actor.name}, resolution_outcome = ${input.outcome}, resolution_note = ${input.note}
        where id = ${q.id} and status = 'open'
        returning id`),
    )
    if (res.length === 0) return false
    if (q.actionId) await tx.execute(sql`update actions set status = 'Closed', rag = 'green', rag_override = 'green' where id = ${q.actionId} and status <> 'Closed'`)
    return true
  })
  if (!updated) return { ok: false, error: "This query is already resolved." }

  await audit({
    actor: input.actor,
    action: "pay-query-resolved",
    summary: `${input.actor.name} resolved a pay query for ${q.periodLabel.toLowerCase()}: ${input.outcome}`,
    barberId: q.barberId,
    entity: "pay_queries",
    entityId: q.id,
    detail: { outcome: input.outcome, note: input.note, actionId: q.actionId, confirmationStateChanged: false },
  })
  const target: PayQueryTarget =
    q.weekEnding ? { kind: "week", barberId: q.barberId, weekEnding: q.weekEnding } : { kind: "payslip", barberId: q.barberId, payslipId: q.payslipId!, periodLabel: q.periodLabel }
  return { ok: true, barberId: q.barberId, target }
}
