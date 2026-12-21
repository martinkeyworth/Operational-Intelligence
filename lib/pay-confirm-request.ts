import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { PAY_CONFIRM_REQUEST_KIND } from "@/lib/pay-confirm-request-shared"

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
