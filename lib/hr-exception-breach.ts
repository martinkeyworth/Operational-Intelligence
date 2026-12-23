import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  allocateBreaches,
  breachNoticeText,
  isBreachExcludedEmail,
  lateCharge,
  noticeRef,
  type BreachPaymentRecord,
  type BreachRecord,
  type BreachRelatesTo,
  type PersonBreachLedger,
  type PlaceBreachInput,
} from "@/lib/breach-shared"

type Row = Record<string, unknown>
const rowsOf = (res: unknown) => ((res as { rows?: Row[] }).rows ?? []) as Row[]

/** True once scripts/hr-exception-breach.sql has been applied. */
export async function hrExceptionBreachSchemaReady(): Promise<boolean> {
  try {
    const res = await db.execute(sql`
      select to_regclass('public.confirmation_exceptions') is not null
         and to_regclass('public.breaches') is not null
         and to_regclass('public.breach_payments') is not null as ready
    `)
    return Boolean(rowsOf(res)[0]?.ready)
  } catch {
    return false
  }
}

/**
 * Preview deployments share the production database, so writes are only
 * allowed on production (or local development) once the migration exists.
 */
export async function hrWriteBlock(): Promise<string | null> {
  if (process.env.VERCEL_ENV === "preview") return "Preview deployments are read-only for HR exceptions and breaches."
  if (!(await hrExceptionBreachSchemaReady())) return "The HR exception / breach tables have not been created yet."
  try {
    const res = await db.execute(sql`
      select to_regclass('public.breach_routes') is not null
         and exists (select 1 from information_schema.columns where table_name = 'breaches' and column_name = 'breach_type') as ready
    `)
    if (!rowsOf(res)[0]?.ready) return "The breach automation tables have not been created yet."
  } catch {
    return "The breach automation tables have not been created yet."
  }
  return null
}

/** Barber ids that can never be placed in breach (the CEO's linked record). */
export async function breachExcludedBarberIds(): Promise<Set<number>> {
  const res = await db.execute(sql`
    select b.id, u.email from barbers b join "user" u on u.id = b.user_id
  `)
  return new Set(rowsOf(res).filter((r) => isBreachExcludedEmail(r.email as string | null)).map((r) => Number(r.id)))
}

// ---- Confirmation exceptions -------------------------------------------------

export async function recordPayslipException(input: {
  barberId: number
  payslipId: number
  reason: string
  actor: { id: string; name: string }
}): Promise<{ id: number }> {
  const res = await db.execute(sql`
    insert into confirmation_exceptions (barber_id, subject_kind, payslip_id, reason, recorded_by_user_id, recorded_by_name)
    values (${input.barberId}, 'payslip', ${input.payslipId}, ${input.reason}, ${input.actor.id}, ${input.actor.name})
    returning id
  `)
  return { id: Number(rowsOf(res)[0].id) }
}

export async function recordPayWeekException(input: {
  barberId: number
  weekEnding: string
  reason: string
  actor: { id: string; name: string }
}): Promise<{ id: number }> {
  const res = await db.execute(sql`
    insert into confirmation_exceptions (barber_id, subject_kind, week_ending, reason, recorded_by_user_id, recorded_by_name)
    values (${input.barberId}, 'pay-week', ${input.weekEnding}::date, ${input.reason}, ${input.actor.id}, ${input.actor.name})
    returning id
  `)
  return { id: Number(rowsOf(res)[0].id) }
}

export type PayWeekException = { id: number; weekEnding: string; reason: string; recordedByName: string; recordedAt: string }

/** Live pay-week exceptions per person (barberId → weekEnding → exception). */
export async function payWeekExceptionsFor(barberIds: number[]): Promise<Map<number, Map<string, PayWeekException>>> {
  const out = new Map<number, Map<string, PayWeekException>>()
  if (!barberIds.length || !(await hrExceptionBreachSchemaReady())) return out
  const res = await db.execute(sql`
    select id, barber_id, to_char(week_ending, 'YYYY-MM-DD') as week_ending, reason, recorded_by_name, recorded_at
    from confirmation_exceptions
    where subject_kind = 'pay-week' and withdrawn_at is null
      and barber_id in (${sql.join(barberIds.map((id) => sql`${id}`), sql`, `)})
  `)
  for (const r of rowsOf(res)) {
    const b = Number(r.barber_id)
    const m = out.get(b) ?? new Map<string, PayWeekException>()
    m.set(String(r.week_ending), {
      id: Number(r.id),
      weekEnding: String(r.week_ending),
      reason: String(r.reason),
      recordedByName: String(r.recorded_by_name),
      recordedAt: new Date(r.recorded_at as string).toISOString(),
    })
    out.set(b, m)
  }
  return out
}

// ---- Breaches -----------------------------------------------------------------

export type BreachRow = BreachRecord & {
  relatesTo: BreachRelatesTo
  periodLabel: string
  weekEnding: string | null
  reason: string
  noticeRef: string
  noticeText: string
  placedByName: string
  noticeSentAt: string | null
  breachType: "fraud" | "non-fraud" | null
  chargeLabel: string | null
}

export type BreachPaymentRow = BreachPaymentRecord & { note: string | null; recordedByName: string }

export type PersonBreaches = {
  barberId: number
  breaches: BreachRow[]
  payments: BreachPaymentRow[]
  ledger: PersonBreachLedger
}

export async function loadBreaches(barberIds?: number[]): Promise<Map<number, PersonBreaches>> {
  const out = new Map<number, PersonBreaches>()
  if (!(await hrExceptionBreachSchemaReady())) return out
  if (barberIds && !barberIds.length) return out
  const filter = barberIds ? sql`where barber_id in (${sql.join(barberIds.map((id) => sql`${id}`), sql`, `)})` : sql``
  const [bRes, pRes] = await Promise.all([
    db.execute(sql`
      select id, barber_id, relates_to, period_label, to_char(week_ending, 'YYYY-MM-DD') as week_ending,
             amount_owing_pence, charge_pence, reason, notice_ref, notice_text, placed_by_name, placed_at, notice_sent_at,
             to_jsonb(breaches)->>'breach_type' as breach_type, to_jsonb(breaches)->>'charge_label' as charge_label
      from breaches ${filter} order by placed_at, id
    `),
    db.execute(sql`
      select id, barber_id, breach_id, amount_pence, to_char(paid_on, 'YYYY-MM-DD') as paid_on, note, recorded_by_name, recorded_at
      from breach_payments ${filter} order by recorded_at, id
    `),
  ])
  const iso = (v: unknown) => new Date(v as string).toISOString()
  const byPerson = new Map<number, { breaches: BreachRow[]; payments: BreachPaymentRow[] }>()
  const slot = (id: number) => {
    const s = byPerson.get(id) ?? { breaches: [], payments: [] }
    byPerson.set(id, s)
    return s
  }
  for (const r of rowsOf(bRes))
    slot(Number(r.barber_id)).breaches.push({
      id: Number(r.id),
      barberId: Number(r.barber_id),
      amountOwingPence: Number(r.amount_owing_pence),
      chargePence: Number(r.charge_pence),
      placedAt: iso(r.placed_at),
      relatesTo: r.relates_to as BreachRelatesTo,
      periodLabel: String(r.period_label),
      weekEnding: (r.week_ending as string | null) ?? null,
      reason: String(r.reason),
      noticeRef: String(r.notice_ref),
      noticeText: String(r.notice_text),
      placedByName: String(r.placed_by_name),
      noticeSentAt: r.notice_sent_at ? iso(r.notice_sent_at) : null,
      breachType: (r.breach_type as "fraud" | "non-fraud" | null) ?? null,
      chargeLabel: (r.charge_label as string | null) ?? null,
    })
  for (const r of rowsOf(pRes))
    slot(Number(r.barber_id)).payments.push({
      id: Number(r.id),
      barberId: Number(r.barber_id),
      breachId: Number(r.breach_id),
      amountPence: Number(r.amount_pence),
      paidOn: String(r.paid_on),
      recordedAt: iso(r.recorded_at),
      note: (r.note as string | null) ?? null,
      recordedByName: String(r.recorded_by_name),
    })
  for (const [barberId, s] of byPerson)
    out.set(barberId, { barberId, ...s, ledger: allocateBreaches(s.breaches, s.payments) })
  return out
}

export async function placeBreach(input: {
  barberId: number
  personName: string
  value: PlaceBreachInput
  breachType: "fraud" | "non-fraud"
  charge: { pence: number; basis: "contract" | "app-default"; label: string }
  placedOn: string
  actor: { id: string; name: string }
}): Promise<{ id: number; noticeRef: string }> {
  const countRes = await db.execute(sql`select count(*)::int as n from breaches where barber_id = ${input.barberId}`)
  const seq = Number(rowsOf(countRes)[0]?.n ?? 0) + 1
  const ref = noticeRef(input.barberId, input.placedOn, seq)
  const v = input.value
  const text = breachNoticeText({
    ref,
    personName: input.personName,
    placedOn: input.placedOn,
    placedByName: input.actor.name,
    relatesTo: v.relatesTo,
    periodLabel: v.periodLabel,
    amountOwingPence: v.amountOwingPence,
    reason: v.reason,
    charge: input.charge.basis === "contract" ? input.charge : undefined,
  })
  const chargePence = input.charge.basis === "contract" ? input.charge.pence : lateCharge(v.amountOwingPence)
  const res = await db.execute(sql`
    insert into breaches (barber_id, relates_to, period_label, week_ending, amount_owing_pence, charge_pence, reason,
                          notice_ref, notice_text, placed_by_user_id, placed_by_name, breach_type, charge_basis, charge_label)
    values (${input.barberId}, ${v.relatesTo}, ${v.periodLabel}, ${v.weekEnding}::date, ${v.amountOwingPence},
            ${chargePence}, ${v.reason}, ${ref}, ${text}, ${input.actor.id}, ${input.actor.name},
            ${input.breachType}, ${input.charge.basis}, ${input.charge.label})
    returning id
  `)
  return { id: Number(rowsOf(res)[0].id), noticeRef: ref }
}

export async function recordBreachPayment(input: {
  barberId: number
  breachId: number
  amountPence: number
  paidOn: string
  note: string | null
  actor: { id: string; name: string }
}): Promise<{ id: number }> {
  const res = await db.execute(sql`
    insert into breach_payments (barber_id, breach_id, amount_pence, paid_on, note, recorded_by_user_id, recorded_by_name)
    values (${input.barberId}, ${input.breachId}, ${input.amountPence}, ${input.paidOn}::date, ${input.note},
            ${input.actor.id}, ${input.actor.name})
    returning id
  `)
  return { id: Number(rowsOf(res)[0].id) }
}

/** HR marks that they chose to send the stored notice themselves (the app never emails it). */
export async function markNoticeSent(input: { breachId: number; actorId: string }): Promise<void> {
  await db.execute(sql`
    update breaches set notice_sent_at = now(), notice_sent_by_user_id = ${input.actorId}
    where id = ${input.breachId} and notice_sent_at is null
  `)
}

/** Serialisable per-person view for the breach panel. */
export function breachPanelProps(p: PersonBreaches | undefined) {
  if (!p) return { breaches: [], creditPence: 0, outstandingPence: 0 }
  const balanceById = new Map(p.ledger.breaches.map((b) => [b.id, b]))
  return {
    creditPence: p.ledger.creditPence,
    outstandingPence: p.ledger.outstandingPence,
    breaches: p.breaches
      .slice()
      .reverse()
      .map((b) => ({
        id: b.id,
        relatesTo: b.relatesTo,
        periodLabel: b.periodLabel,
        reason: b.reason,
        noticeRef: b.noticeRef,
        noticeText: b.noticeText,
        placedByName: b.placedByName,
        placedAt: b.placedAt,
        noticeSentAt: b.noticeSentAt,
        breachType: b.breachType,
        chargeLabel: b.chargeLabel,
        balance: balanceById.get(b.id)!,
        payments: p.payments
          .filter((x) => x.breachId === b.id)
          .map((x) => ({ id: x.id, amountPence: x.amountPence, paidOn: x.paidOn, note: x.note, recordedByName: x.recordedByName })),
      })),
  }
}
