import "server-only"
// Reads and appends employment-type rows in person_attribute_history.
// Writes only on production: preview builds share the live database.
import { sql, type SQL } from "drizzle-orm"
import { db } from "@/lib/db"
import { audit } from "@/lib/hr-audit"
import type { EmploymentType } from "@/lib/people/types"
import {
  employmentStatus,
  employmentValueLabel,
  type EmploymentRow,
  type EmploymentStatus,
  type EmploymentTypeInput,
} from "@/lib/people/employment-type-shared"

type Row = Record<string, unknown>
async function rows(q: SQL): Promise<Row[]> {
  const res = await db.execute(q)
  return (res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])
}
const iso = (v: unknown): string =>
  v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)
const jsonVal = (v: unknown): unknown => {
  if (typeof v !== "string") return v
  try {
    return JSON.parse(v)
  } catch {
    return v
  }
}

const ACTOR_LABEL: Record<string, string> = {
  "stage-10-backfill": "Stage 10 backfill (from payslips)",
  "martin-instruction": "Recorded on Martin's instruction",
}

export const EMPLOYMENT_WRITE_LOCK =
  "Employment type can only be saved on the live app. This preview shares the live database, so saving is switched off here."

export const employmentWriteBlock = (): string | null =>
  process.env.VERCEL_ENV === "production" ? null : EMPLOYMENT_WRITE_LOCK

async function historyReady(): Promise<boolean> {
  const [r] = await rows(sql`select to_regclass('public.person_attribute_history') is not null as ok`)
  return r?.ok === true
}

/** Employment status for every given barber (or all), as of today. Read-only. */
export async function loadEmploymentStatuses(today: string, barberIds?: number[]): Promise<Map<number, EmploymentStatus>> {
  const out = new Map<number, EmploymentStatus>()
  if (!(await historyReady())) return out
  const filter = barberIds?.length ? sql`and h.barber_id in (${sql.join(barberIds.map((i) => sql`${i}`), sql`, `)})` : sql``
  const [hist, users, bases, states] = await Promise.all([
    rows(sql`select h.id, h.barber_id, h.value, h.effective_from, h.date_evidenced, h.evidence, h.reason, h.actor_user_id, h.created_at
             from person_attribute_history h where h.attr = 'employmentType' ${filter} order by h.effective_from, h.id`),
    rows(sql`select id, name from "user"`),
    rows(sql`select h.barber_id, h.value, h.effective_from from person_attribute_history h
             where h.attr = 'payBasis' and h.effective_from <= ${today} ${filter} order by h.effective_from, h.id`),
    rows(sql`select id, active from barbers`),
  ])
  const userName = new Map(users.map((u) => [String(u.id), String(u.name)]))
  const byBarber = new Map<number, EmploymentRow[]>()
  for (const h of hist) {
    const id = Number(h.barber_id)
    const actor = String(h.actor_user_id)
    const v = jsonVal(h.value)
    const list = byBarber.get(id) ?? []
    list.push({
      id: Number(h.id),
      value: v === "employed" || v === "self-employed" || v === "sublet" ? (v as EmploymentType) : null,
      effectiveFrom: iso(h.effective_from),
      dateEvidenced: Boolean(h.date_evidenced),
      evidence: h.evidence == null ? null : String(h.evidence),
      reason: String(h.reason ?? ""),
      actorUserId: actor,
      actorName: userName.get(actor) ?? ACTOR_LABEL[actor] ?? actor,
      recordedAt: h.created_at instanceof Date ? h.created_at.toISOString() : String(h.created_at),
    })
    byBarber.set(id, list)
  }
  const inactive = new Set(states.filter((b) => b.active === false).map((b) => Number(b.id)))
  const lastBasis = new Map<number, unknown>()
  for (const b of bases) lastBasis.set(Number(b.barber_id), jsonVal(b.value))
  const ids = new Set<number>([...byBarber.keys(), ...lastBasis.keys(), ...(barberIds ?? [])])
  for (const id of ids) {
    const basis = lastBasis.get(id) as { kind?: string } | null | undefined
    out.set(id, employmentStatus(byBarber.get(id) ?? [], today, { profitSplitInForce: basis?.kind === "profit-split", inactive: inactive.has(id) }))
  }
  return out
}

/** Append one validated employment-type row and its HR audit entry. Caller validates first. */
export async function appendEmploymentType(
  input: EmploymentTypeInput,
  before: EmploymentType | null,
  actor: { id: string; name: string },
): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  const lock = employmentWriteBlock()
  if (lock) return { ok: false, error: lock }
  if (!(await historyReady())) return { ok: false, error: "People history is not available." }
  const [row] = await rows(sql`
    insert into person_attribute_history (barber_id, attr, value, effective_from, date_evidenced, evidence, reason, actor_user_id)
    values (${input.barberId}, 'employmentType', ${JSON.stringify(input.value)}::jsonb, ${input.effectiveFrom}, true,
            ${input.evidence.trim()}, ${input.reason.trim()}, ${actor.id})
    returning id`)
  const id = Number(row.id)
  await audit({
    barberId: input.barberId,
    entity: "person_attribute_history",
    entityId: id,
    action: "employment-type-set",
    summary: `Employment type ${employmentValueLabel(before)} → ${employmentValueLabel(input.value as EmploymentType)} from ${input.effectiveFrom}`,
    detail: { before, after: input.value, effectiveFrom: input.effectiveFrom, reason: input.reason.trim(), evidence: input.evidence.trim() },
    actor,
  })
  return { ok: true, id }
}
