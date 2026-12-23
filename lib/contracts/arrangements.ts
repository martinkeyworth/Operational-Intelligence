import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { audit } from "@/lib/hr-audit"
import { londonToday } from "@/lib/pay-rates"
import type { ContractInput, ContractRecord } from "./contract-register-shared"
import {
  ascertainArrangement,
  arrangementBasis,
  validateReceipt,
  type ArrangementResult,
  type ReceiptInput,
  type TakingsWeekInput,
} from "./arrangement-shared"

const rowsOf = (r: unknown) => ((r as { rows?: Record<string, unknown>[] }).rows ?? (r as Record<string, unknown>[])) as Record<string, unknown>[]

export async function receiptsSchemaReady(): Promise<boolean> {
  const r = rowsOf(
    await db.execute(sql`select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_name = 'contract_receipts'`),
  )
  return Number(r[0]?.n ?? 0) > 0
}

export type ReceiptRow = {
  id: number
  periodEnd: string
  receivedOn: string
  amountPence: number
  method: string
  note: string | null
  reversesId: number | null
  reversed: boolean
  recordedByName: string
  recordedAt: string
}

export async function loadReceipts(barberId: number): Promise<ReceiptRow[]> {
  if (!(await receiptsSchemaReady())) return []
  const rows = rowsOf(
    await db.execute(sql`
      select r.*, period_end::text as pe, received_on::text as ro, recorded_at::text as ra,
        exists (select 1 from contract_receipts x where x.reverses_id = r.id) as reversed
      from contract_receipts r where r.barber_id = ${barberId} order by r.period_end desc, r.id desc`),
  )
  return rows.map((r) => ({
    id: Number(r.id),
    periodEnd: String(r.pe),
    receivedOn: String(r.ro),
    amountPence: Number(r.amount_pence),
    method: String(r.method),
    note: (r.note as string | null) ?? null,
    reversesId: r.reverses_id == null ? null : Number(r.reverses_id),
    reversed: !!r.reversed,
    recordedByName: String(r.recorded_by_name),
    recordedAt: String(r.ra),
  }))
}

/** Weekly takings with confirmation state, on the RTB basis (cash + card). */
export async function loadTakingsWeeks(barberId: number): Promise<TakingsWeekInput[]> {
  const rows = rowsOf(
    await db.execute(sql`
      select w.week_ending::text as we,
        round((w.cash + w.card) * 100)::int as takings,
        round((w.cash_rent + w.card_rent) * 100)::int as rtb,
        w.transfer_completed,
        exists (
          select 1 from confirmation_attestations a
          where a.invalidated_at is null
            and ((a.scope = 'takings-barber' and a.record_key = 'takings-barber:' || w.barber_id || ':' || w.week_ending::text)
              or (a.scope = 'takings-manager' and a.record_key = 'takings:' || w.barber_id || ':' || w.week_ending::text))
        ) as confirmed
      from weekly_takings w where w.barber_id = ${barberId}`),
  )
  return rows.map((r) => ({
    weekEnding: String(r.we),
    takingsPence: Number(r.takings),
    rtbPence: Number(r.rtb),
    transferCompleted: !!r.transfer_completed,
    confirmed: !!r.confirmed,
  }))
}

/** Runs the ascertainment for one person. Fixed terms need the receipts table. */
export async function ascertainFor(barberId: number, contract: ContractInput | null, leavingIso: string | null): Promise<ArrangementResult> {
  const b = arrangementBasis(contract)
  if (!b.ok) return { kind: "not-assessed", reason: b.reason }
  const ready = await receiptsSchemaReady()
  if (!ready && b.basis === "fixed") return { kind: "not-assessed", reason: "Receipts table not migrated yet, so payments can't be checked." }
  const [takings, receipts] = await Promise.all([
    b.basis === "percentage" ? loadTakingsWeeks(barberId) : Promise.resolve([]),
    ready ? loadReceipts(barberId) : Promise.resolve([]),
  ])
  const live: ReceiptInput[] = receipts.map((r) => ({ periodEnd: r.periodEnd, amountPence: r.amountPence }))
  return ascertainArrangement({ barberId, contract, todayIso: londonToday(), leavingIso, takings, receipts: live })
}

/**
 * People whose takings must be captured this week because they're on a
 * percentage arrangement, including those not flagged active (e.g. a sublet
 * holder), unless they've left.
 */
export async function percentageCaptureBarberIds(weekEnding: string): Promise<number[]> {
  const t = rowsOf(
    await db.execute(sql`select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_name = 'person_contracts'`),
  )
  if (!Number(t[0]?.n)) return []
  const { needsTakingsCapture } = await import("./arrangement-shared")
  const rows = rowsOf(
    await db.execute(sql`
      select distinct on (c.barber_id) c.barber_id, c.status, c.split_percent, c.fixed_amount_pence, c.contract_date::text as cd,
        c.payment_frequency, b.leaving_date::text as ld
      from person_contracts c join barbers b on b.id = c.barber_id
      order by c.barber_id, c.id desc`),
  )
  return rows
    .filter((r) =>
      needsTakingsCapture(
        {
          status: r.status as "on-file" | "missing",
          splitPercent: r.split_percent == null ? null : Number(r.split_percent),
          fixedAmountPence: r.fixed_amount_pence == null ? null : Number(r.fixed_amount_pence),
          contractDate: (r.cd as string | null) ?? null,
          paymentFrequency: (r.payment_frequency as ContractInput["paymentFrequency"]) ?? null,
        } as ContractInput,
        weekEnding,
        (r.ld as string | null) ?? null,
      ),
    )
    .map((r) => Number(r.barber_id))
}

// ---------------------------------------------------------------------------
// HR: record / reverse a receipt (append-only, audited, never emails)

export async function recordReceipt(i: {
  barberId: number
  contract: ContractRecord
  raw: Record<string, unknown>
  actor: { id: string; name: string }
}): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  if (!(await receiptsSchemaReady())) return { ok: false, error: "Receipts aren't switched on yet (migration pending)." }
  const v = validateReceipt(i.raw, londonToday())
  if (!v.ok) return v
  const r = v.value
  const ins = rowsOf(
    await db.execute(sql`
      insert into contract_receipts (barber_id, contract_id, period_end, received_on, amount_pence, method, note, recorded_by_user_id, recorded_by_name)
      values (${i.barberId}, ${i.contract.id}, ${r.periodEnd}, ${r.receivedOn}, ${r.amountPence}, ${r.method}, ${r.note}, ${i.actor.id}, ${i.actor.name})
      returning id`),
  )
  const id = Number(ins[0].id)
  await audit({
    barberId: i.barberId,
    entity: "contract-receipt",
    entityId: id,
    action: "recorded",
    summary: `Payment £${(r.amountPence / 100).toFixed(2)} recorded against the period ending ${r.periodEnd} (received ${r.receivedOn}, ${r.method}).`,
    detail: { contractId: i.contract.id, ...r },
    actor: i.actor,
  })
  return { ok: true, id }
}

export async function reverseReceipt(i: {
  barberId: number
  receiptId: number
  reason: string
  actor: { id: string; name: string }
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const reason = i.reason.trim()
  if (reason.length < 5 || reason.length > 500) return { ok: false, error: "Say why it's being reversed (5–500 characters)." }
  const orig = rowsOf(
    await db.execute(sql`select *, period_end::text as pe from contract_receipts where id = ${i.receiptId} and barber_id = ${i.barberId} and reverses_id is null`),
  )[0]
  if (!orig) return { ok: false, error: "Payment not found." }
  const done = rowsOf(await db.execute(sql`select 1 from contract_receipts where reverses_id = ${i.receiptId}`))
  if (done.length) return { ok: false, error: "That payment has already been reversed." }
  const ins = rowsOf(
    await db.execute(sql`
      insert into contract_receipts (barber_id, contract_id, period_end, received_on, amount_pence, method, note, reverses_id, recorded_by_user_id, recorded_by_name)
      values (${i.barberId}, ${Number(orig.contract_id)}, ${String(orig.pe)}, ${londonToday()}, ${-Number(orig.amount_pence)}, ${String(orig.method)},
        ${`Reversal: ${reason}`}, ${i.receiptId}, ${i.actor.id}, ${i.actor.name})
      on conflict do nothing returning id`),
  )
  if (!ins[0]) return { ok: false, error: "That payment has already been reversed." }
  await audit({
    barberId: i.barberId,
    entity: "contract-receipt",
    entityId: Number(ins[0].id),
    action: "reversed",
    summary: `Payment #${i.receiptId} (£${(Number(orig.amount_pence) / 100).toFixed(2)}) reversed: ${reason}`,
    detail: { reversesId: i.receiptId, reason },
    actor: i.actor,
  })
  return { ok: true }
}
