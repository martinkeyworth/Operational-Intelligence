import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { hrAuditLog } from "@/lib/db/schema"
import {
  EXTERNAL_REQUEST_ACTION,
  EXTERNAL_REQUEST_ENTITY,
  FORCE_SEND_ACTION,
  PAY_CONFIRM_REQUEST_KIND,
  mergeRequestHistory,
  type RequestHistoryEntry,
} from "@/lib/pay-confirm-request-shared"
import { PAY_CONFIRM_CHASE_KIND } from "@/lib/pay-confirm-chase-shared"

type Row = Record<string, unknown>
const rows = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: Row[] }).rows

export async function loginPersonFor(barberId: number): Promise<{ name: string; loginEmail: string | null } | null> {
  const r = await rows(sql`
    select b.name, u.email
    from barbers b left join "user" u on u.id = b.user_id
    where b.id = ${barberId}
    limit 1`)
  if (!r[0]) return null
  return { name: String(r[0].name ?? ""), loginEmail: r[0].email ? String(r[0].email) : null }
}

export async function latestRequestLogId(to: string, subject: string): Promise<number | null> {
  const r = await rows(sql`
    select id from email_log
    where kind = ${PAY_CONFIRM_REQUEST_KIND} and recipient = ${to} and subject = ${subject}
    order by id desc limit 1`)
  return r[0] ? Number(r[0].id) : null
}

export async function barberExists(barberId: number): Promise<boolean> {
  const r = await rows(sql`select 1 from barbers where id = ${barberId} limit 1`)
  return r.length > 0
}

/** Append-only: hr_audit_log has no update path in the app. Throws on failure so the UI never shows a false success. */
export async function recordExternalRequest(
  barberId: number,
  note: string,
  actor: { id: string; name: string },
): Promise<{ id: number; at: string }> {
  const [row] = await db
    .insert(hrAuditLog)
    .values({
      barberId,
      entity: EXTERNAL_REQUEST_ENTITY,
      entityId: String(barberId),
      action: EXTERNAL_REQUEST_ACTION,
      summary: `Pay-confirmation request sent outside the app (logged manually): ${note}`,
      detail: { note, source: "external", sentByApp: false },
      actorUserId: actor.id,
      actorName: actor.name,
    })
    .returning({ id: hrAuditLog.id, createdAt: hrAuditLog.createdAt })
  return { id: row.id, at: row.createdAt.toISOString() }
}

/** Append-only record of an HR force-send. Throws on failure so the UI never shows a false success. */
export async function recordForceSend(
  barberId: number,
  entry: { weekEnding: string; emailLogId: number | null; sent: boolean; error: string | null; actor: { id: string; name: string } },
): Promise<{ id: number; at: string }> {
  const [row] = await db
    .insert(hrAuditLog)
    .values({
      barberId,
      entity: EXTERNAL_REQUEST_ENTITY,
      entityId: `${barberId}|${entry.weekEnding}`,
      action: FORCE_SEND_ACTION,
      summary: `Pay-confirmation request force-sent by HR (override) for week ending ${entry.weekEnding}${
        entry.sent ? "" : ` — send failed: ${entry.error ?? "unknown"}`
      }`,
      detail: { weekEnding: entry.weekEnding, emailLogId: entry.emailLogId, sent: entry.sent, error: entry.error, override: true },
      actorUserId: entry.actor.id,
      actorName: entry.actor.name,
    })
    .returning({ id: hrAuditLog.id, createdAt: hrAuditLog.createdAt })
  return { id: row.id, at: row.createdAt.toISOString() }
}

/** Full request history per barber: app-sent emails + externally logged entries + HR force-sends, most recent first. */
export async function requestHistoryFor(barberIds: number[]): Promise<Map<number, RequestHistoryEntry[]>> {
  const out = new Map<number, RequestHistoryEntry[]>()
  if (barberIds.length === 0) return out
  const idList = sql.join(barberIds.map((id) => sql`${id}`), sql`, `)
  const [app, ext, forced] = await Promise.all([
    rows(sql`
      select b.id as barber_id, l.id, l.status, l.created_at, l.kind
      from barbers b
      join "user" u on u.id = b.user_id
      join email_log l on l.kind in (${PAY_CONFIRM_REQUEST_KIND}, ${PAY_CONFIRM_CHASE_KIND}) and lower(l.recipient) = lower(u.email)
      where b.id in (${idList})`),
    rows(sql`
      select barber_id, id, detail, summary, actor_name, created_at
      from hr_audit_log
      where entity = ${EXTERNAL_REQUEST_ENTITY} and action = ${EXTERNAL_REQUEST_ACTION}
        and barber_id in (${idList})`),
    rows(sql`
      select barber_id, id, detail, actor_name, created_at
      from hr_audit_log
      where entity = ${EXTERNAL_REQUEST_ENTITY} and action = ${FORCE_SEND_ACTION}
        and barber_id in (${idList})`),
  ])
  for (const id of barberIds) {
    const a = app
      .filter((x) => Number(x.barber_id) === id)
      .map((x) => ({
        source: "app" as const,
        id: Number(x.id),
        at: new Date(String(x.created_at)).toISOString(),
        status: String(x.status),
        chase: String(x.kind) === PAY_CONFIRM_CHASE_KIND,
      }))
    const e = ext
      .filter((x) => Number(x.barber_id) === id)
      .map((x) => {
        const d = (x.detail ?? {}) as { note?: unknown }
        return {
          source: "external" as const,
          id: Number(x.id),
          at: new Date(String(x.created_at)).toISOString(),
          note: typeof d.note === "string" ? d.note : String(x.summary ?? ""),
          loggedBy: String(x.actor_name ?? ""),
        }
      })
    const f = forced
      .filter((x) => Number(x.barber_id) === id)
      .map((x) => {
        const d = (x.detail ?? {}) as { weekEnding?: unknown; emailLogId?: unknown; sent?: unknown }
        return {
          source: "override" as const,
          id: Number(x.id),
          at: new Date(String(x.created_at)).toISOString(),
          weekEnding: typeof d.weekEnding === "string" ? d.weekEnding : "",
          triggeredBy: String(x.actor_name ?? ""),
          emailLogId: typeof d.emailLogId === "number" ? d.emailLogId : null,
          sent: d.sent === true,
        }
      })
    out.set(id, mergeRequestHistory(a, e, f))
  }
  return out
}

export type LastRequest = { at: string; status: string; emailLogId: number }

/** Last request per barber (any status), so an owner doesn't send twice by accident. */
export async function lastRequestsFor(barberIds: number[]): Promise<Map<number, LastRequest>> {
  const out = new Map<number, LastRequest>()
  if (barberIds.length === 0) return out
  const r = await rows(sql`
    select distinct on (b.id) b.id as barber_id, l.id, l.status, l.created_at
    from barbers b
    join "user" u on u.id = b.user_id
    join email_log l on l.kind = ${PAY_CONFIRM_REQUEST_KIND} and lower(l.recipient) = lower(u.email)
    where b.id in (${sql.join(barberIds.map((id) => sql`${id}`), sql`, `)})
    order by b.id, l.id desc`)
  for (const x of r) {
    out.set(Number(x.barber_id), {
      at: new Date(String(x.created_at)).toISOString(),
      status: String(x.status),
      emailLogId: Number(x.id),
    })
  }
  return out
}
