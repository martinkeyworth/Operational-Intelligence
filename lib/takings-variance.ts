import "server-only"
import { cache } from "react"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  isVarianceReason,
  summariseVariancesBySite,
  type SiteVarianceInput,
  type SiteVarianceSummary,
  type VarianceLine,
} from "@/lib/takings-variance-shared"

type Rows = Record<string, unknown>[]
const rowsOf = (res: unknown): Rows => (res as { rows?: Rows }).rows ?? (res as Rows)

/** scripts/takings-variance-lines.sql creates the table; until then lines can't be saved. */
export const varianceSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const r = rowsOf(await db.execute(sql`select to_regclass('public.takings_variance_lines') is not null as ok`))[0]
    return r?.ok === true
  } catch (e) {
    console.error("[takings-variance] schema readiness check failed", e)
    return false
  }
})

export const VARIANCE_MIGRATION_PENDING =
  "Explaining a difference needs a database update that hasn't been applied yet. Nothing was saved."

const toIso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v))

function toLine(r: Record<string, unknown>): VarianceLine | null {
  const reason = r.reason_code
  if (!isVarianceReason(reason)) return null
  return {
    id: Number(r.id),
    amountPence: Number(r.amount_pence),
    reason,
    note: r.note == null ? null : String(r.note),
    createdBy: r.created_by == null ? null : String(r.created_by),
    createdByName: r.created_by_name == null ? null : String(r.created_by_name),
    createdAt: toIso(r.created_at),
  }
}

/** The live variance lines saved with a barber's week, oldest first. */
export async function loadVarianceLines(barberId: number, weekEnding: string): Promise<VarianceLine[]> {
  if (!(await varianceSchemaReady())) return []
  const res = await db.execute(sql`select id, amount_pence, reason_code, note, created_by, created_by_name, created_at
    from takings_variance_lines
    where barber_id = ${barberId} and week_ending = ${weekEnding} and removed_at is null
    order by id`)
  return rowsOf(res).map(toLine).filter((l): l is VarianceLine => l !== null)
}

/**
 * Replace the week's live lines in ONE statement (atomic): live lines not in
 * keepIds are stamped removed, the new ones inserted. Caller has validated,
 * authorised (own week) and checked the lock.
 */
export async function writeVarianceLines(i: {
  barberId: number
  weekEnding: string
  keepIds: number[]
  add: VarianceLine[]
  actor: { id: string; name: string }
}): Promise<void> {
  const keep = JSON.stringify(i.keepIds)
  const add = JSON.stringify(i.add.map((l) => ({ amount_pence: l.amountPence, reason_code: l.reason, note: l.note })))
  await db.execute(sql`with removed as (
      update takings_variance_lines
         set removed_at = now(), removed_by = ${i.actor.id}
       where barber_id = ${i.barberId} and week_ending = ${i.weekEnding} and removed_at is null
         and id not in (select (jsonb_array_elements_text(${keep}::jsonb))::int)
      returning id
    )
    insert into takings_variance_lines (barber_id, week_ending, amount_pence, reason_code, note, created_by, created_by_name)
    select ${i.barberId}, ${i.weekEnding}::date, x.amount_pence, x.reason_code, x.note, ${i.actor.id}, ${i.actor.name}
      from jsonb_to_recordset(${add}::jsonb) as x(amount_pence int, reason_code text, note text)`)
}

/** Weekly close: every live explained variance for the week, by the site the week was taken at. */
export async function loadWeekVarianceSummary(weekEnding: string): Promise<SiteVarianceSummary[]> {
  if (!(await varianceSchemaReady())) return []
  const res = await db.execute(sql`select v.id, v.amount_pence, v.reason_code, v.note, v.created_by, v.created_by_name, v.created_at,
      v.barber_id, b.name as barber_name, w.site_id, coalesce(s.name, 'Site ' || w.site_id) as site_name
    from takings_variance_lines v
    join weekly_takings w on w.barber_id = v.barber_id and w.week_ending = v.week_ending
    join barbers b on b.id = v.barber_id
    left join sites s on s.id = w.site_id
    where v.week_ending = ${weekEnding} and v.removed_at is null
    order by v.id`)
  const rows: SiteVarianceInput[] = []
  for (const r of rowsOf(res)) {
    const line = toLine(r)
    if (!line) continue
    rows.push({
      ...line,
      siteId: Number(r.site_id),
      siteName: String(r.site_name),
      barberId: Number(r.barber_id),
      barberName: String(r.barber_name ?? ""),
    })
  }
  return summariseVariancesBySite(rows)
}
