import "server-only"
// Read-only loader for weekly pay dual confirmation + the HR oversight queue.
// The only write is recordPayConfirmation, which refuses outside production
// and until scripts/pay-week-confirmations.sql is applied.
import { cache } from "react"
import { sql, type SQL } from "drizzle-orm"
import { db } from "@/lib/db"
import { addDaysIso, londonToday, weekEndingFor } from "@/lib/dates-shared"
import { pendingPayTermIds, splitPayTerms } from "@/lib/pay-terms-shared"
import { payWeekWorkingStatus, type WorkingWeekDay } from "@/lib/working-week-shared"
import { isApprenticeRole } from "@/lib/apprentice-target-shared"
import {
  buildPayOversight,
  buildPayWeek,
  canRecordPaySide,
  DISPUTE_REASON_MAX,
  payScope,
  SIDE_ROLE_LABEL,
  type PayOutcome,
  valueInForce,
  type ConfirmationRow,
  type EmploymentType,
  type OversightItem,
  type PaySide,
  type PayPerson,
  type PayWeekInput,
  type PayWeekRow,
  type PaymentInput,
} from "@/lib/pay-oversight-shared"

type Row = Record<string, unknown>
async function rows(q: SQL): Promise<Row[]> {
  const res = await db.execute(q)
  return (res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])
}
const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))
const ts = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())
const num = (v: unknown) => (v == null ? 0 : Number(v))
const jsonVal = (v: unknown) => {
  if (typeof v !== "string") return v
  try {
    return JSON.parse(v)
  } catch {
    return v
  }
}

export const payConfirmSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const [r] = await rows(sql`select to_regclass('public.pay_week_confirmations') is not null as ok`)
    return r?.ok === true
  } catch {
    return false
  }
})

/** scripts/pay-week-individual-confirm.sql applied (outcome + dispute columns). */
export const individualConfirmSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const [r] = await rows(sql`select exists (select 1 from information_schema.columns
      where table_name = 'pay_week_confirmations' and column_name = 'outcome') as ok`)
    return r?.ok === true
  } catch {
    return false
  }
})

/** The signed-in person's own barber id (never someone else's). */
export async function barberIdForUser(userId: string): Promise<number | null> {
  const [r] = await rows(sql`select id from barbers where user_id = ${userId} order by active desc, id limit 1`)
  return r ? Number(r.id) : null
}

export type PersonPayTimeline = { person: PayPerson; weeks: PayWeekRow[]; payslipCount: number; currentWeek: string }

/**
 * Pay timeline for people with weekly pay records (apprentice hours / wages /
 * payments). `barberIds` limits the load; omit for everyone.
 */
export async function loadPayTimelines(barberIds?: number[]): Promise<PersonPayTimeline[]> {
  const today = londonToday()
  const currentWeek = weekEndingFor(today)
  const filter = barberIds?.length ? sql`and b.id in (${sql.join(barberIds.map((i) => sql`${i}`), sql`, `)})` : sql``
  const people = await rows(sql`
    select b.id, b.name, b.user_id, b.manager_user_id, b.role, b.is_apprentice, b.apprentice_start_date, b.active
    from barbers b
    where (b.active or exists (select 1 from apprentice_wage_records r where r.barber_id = b.id)) ${filter}
    order by b.name`)
  if (!people.length) return []
  const ids = people.map((p) => Number(p.id))
  const idList = sql.join(ids.map((i) => sql`${i}`), sql`, `)
  const ready = await payConfirmSchemaReady()
  const [history, hours, wages, payments, receipts, payslips, users, confs] = await Promise.all([
    rows(sql`select barber_id, attr, value, effective_from from person_attribute_history
             where barber_id in (${idList}) and attr in ('role','employmentType','managerId') and effective_from is not null
             order by effective_from, id`),
    rows(sql`select barber_id, week_ending, status, paid_mins, confirmed_by_name, confirmed_at, days
             from apprentice_weekly_hours where barber_id in (${idList})`),
    rows(sql`select barber_id, week_ending, gross_pay, lines from apprentice_wage_records where barber_id in (${idList})`),
    rows(sql`select p.id, p.barber_id, r.week_ending, p.amount, p.paid_on, p.method, p.recorded_by_name, p.received_at, p.disputed_at
             from apprentice_wage_payments p join apprentice_wage_records r on r.id = p.wage_record_id
             where p.barber_id in (${idList})`),
    rows(sql`select entity_id, actor_user_id, actor_name from hr_audit_log
             where entity = 'wage_payment' and action = 'cash-received' and barber_id in (${idList})`),
    rows(sql`select barber_id, count(*)::int as n from apprentice_payslips where barber_id in (${idList}) group by 1`),
    rows(sql`select id, name from "user"`),
    ready
      ? (await individualConfirmSchemaReady())
        ? rows(sql`select id, barber_id, week_ending, side, confirmed_by_user_id, confirmed_by_name, confirmed_at, withdrawn_at,
                          outcome, dispute_reason
                   from pay_week_confirmations where barber_id in (${idList})`)
        : rows(sql`select id, barber_id, week_ending, side, confirmed_by_user_id, confirmed_by_name, confirmed_at, withdrawn_at
                   from pay_week_confirmations where barber_id in (${idList})`)
      : Promise.resolve([] as Row[]),
  ])
  const userName = new Map(users.map((u) => [String(u.id), String(u.name)]))
  const receiptBy = new Map(receipts.map((r) => [String(r.entity_id), r]))
  const payslipCount = new Map(payslips.map((p) => [Number(p.barber_id), Number(p.n)]))

  const out: PersonPayTimeline[] = []
  for (const p of people) {
    const id = Number(p.id)
    const hist = history.filter((h) => Number(h.barber_id) === id)
    const ev = (attr: string) =>
      hist.filter((h) => h.attr === attr).map((h) => ({ effectiveFrom: iso(h.effective_from)!, value: jsonVal(h.value) as unknown }))
    const roleEv = ev("role")
    const empEv = ev("employmentType")
    const mgrEv = ev("managerId")
    const pHours = hours.filter((h) => Number(h.barber_id) === id)
    const pWages = wages.filter((w) => Number(w.barber_id) === id)
    const pPays = payments.filter((x) => Number(x.barber_id) === id)
    const weekSet = new Set<string>([...pHours, ...pWages, ...pPays].map((x) => iso(x.week_ending)!))
    const start = iso(p.apprentice_start_date)
    const isApprenticeNow = p.is_apprentice === true || isApprenticeRole(p.role as string | null)
    // Apprentices on weekly pay: every week from start to the current week.
    if (isApprenticeNow && p.active && start)
      for (let w = weekEndingFor(start); w <= currentWeek; w = addDaysIso(w, 7)) weekSet.add(w)
    const weeks = [...weekSet].sort()

    const scopeAt = (we: string) => {
      const role = valueInForce(roleEv as { effectiveFrom: string; value: string }[], we)
      const appr = role != null ? isApprenticeRole(String(role)) : isApprenticeNow
      const emp = valueInForce(empEv as { effectiveFrom: string; value: EmploymentType | null }[], we)
      return payScope(emp ?? null, appr)
    }
    const managerAt = (we: string) => {
      const fromHist = valueInForce(mgrEv as { effectiveFrom: string; value: string | null }[], we)
      const mid = (fromHist as string | null) ?? ((p.manager_user_id as string | null) || null)
      return { managerUserId: mid, managerName: mid ? userName.get(mid) ?? "Unknown manager" : null }
    }
    const latestWeek = weeks.at(-1) ?? currentWeek
    const person: PayPerson = {
      barberId: id,
      name: String(p.name),
      userId: (p.user_id as string | null) ?? null,
      ...managerAt(latestWeek),
      scope: scopeAt(latestWeek),
    }
    const rowsOut: PayWeekRow[] = weeks.map((we) => {
      const h = pHours.find((x) => iso(x.week_ending) === we)
      const wg = pWages.find((x) => iso(x.week_ending) === we)
      const lines = (wg?.lines as { kind?: string; amount?: number }[] | null) ?? []
      const pays: PaymentInput[] = pPays
        .filter((x) => iso(x.week_ending) === we)
        .sort((a, b) => Number(a.id) - Number(b.id))
        .map((x) => {
          const rc = receiptBy.get(String(x.id))
          return {
            id: Number(x.id),
            amount: num(x.amount),
            paidOn: iso(x.paid_on)!,
            method: String(x.method),
            recordedByName: String(x.recorded_by_name),
            receivedAt: ts(x.received_at),
            receivedByUserId: x.received_at && rc ? String(rc.actor_user_id) : null,
            receivedByName: x.received_at && rc ? String(rc.actor_name) : null,
            disputedAt: ts(x.disputed_at),
          }
        })
      const c: ConfirmationRow[] = confs
        .filter((x) => Number(x.barber_id) === id && iso(x.week_ending) === we)
        .map((x) => ({
          id: Number(x.id),
          side: x.side as PaySide,
          confirmedByUserId: String(x.confirmed_by_user_id),
          confirmedByName: String(x.confirmed_by_name),
          confirmedAt: ts(x.confirmed_at)!,
          withdrawnAt: ts(x.withdrawn_at),
          outcome: x.outcome === "disputed" ? "disputed" : "confirmed",
          note: (x.dispute_reason as string | null) ?? null,
        }))
      const working = payWeekWorkingStatus(we, (h?.days as WorkingWeekDay[] | null | undefined) ?? null, today)
      const input: PayWeekInput = {
        weekEnding: we,
        finished: working.complete,
        notReadyReason: working.message,
        hours: h
          ? { status: String(h.status), paidMins: num(h.paid_mins), confirmedByName: (h.confirmed_by_name as string) ?? null, confirmedAt: ts(h.confirmed_at) }
          : null,
        wage: wg ? { gross: num(wg.gross_pay), ssp: lines.filter((l) => l.kind === "ssp").reduce((n, l) => n + (l.amount ?? 0), 0) } : null,
        payments: pays,
        confirmations: c,
      }
      return buildPayWeek({ ...person, ...managerAt(we), scope: scopeAt(we) }, input)
    })
    out.push({ person, weeks: rowsOut, payslipCount: payslipCount.get(id) ?? 0, currentWeek })
  }
  return out
}

export type PayOversight = { items: OversightItem[]; timelines: PersonPayTimeline[] }

/** HR oversight queue. Callers MUST gate on isHrUser — this never assigns work. */
export async function loadPayOversight(): Promise<PayOversight> {
  const today = londonToday()
  const timelines = (await loadPayTimelines()).filter((t) => t.weeks.length > 0 || t.person.scope.kind === "flagged")
  const [runs, terms] = await Promise.all([
    rows(sql`select week_end, version, status from taxassist_payroll_runs
             where superseded_by_version is null order by week_end, version`),
    rows(sql`select r.id, r.barber_id, b.name, r.effective_from, r.acknowledged_at
             from barber_pay_rates r join barbers b on b.id = r.barber_id where b.active`),
  ])
  const payTerms: Parameters<typeof buildPayOversight>[0]["payTerms"] = []
  const byBarber = new Map<number, Row[]>()
  for (const t of terms) byBarber.set(Number(t.barber_id), [...(byBarber.get(Number(t.barber_id)) ?? []), t])
  for (const [barberId, list] of byBarber) {
    const like = list.map((t) => ({ id: Number(t.id), effectiveFrom: iso(t.effective_from)!, acknowledgedAt: (t.acknowledged_at as Date | null) ?? null }))
    const pending = new Set(pendingPayTermIds(like, today))
    const { current } = splitPayTerms(like, today)
    for (const t of like) {
      const name = String(list.find((x) => Number(x.id) === t.id)!.name)
      if (pending.has(t.id)) payTerms.push({ barberId, name, id: t.id, effectiveFrom: t.effectiveFrom, state: "pending" })
      else if (!t.acknowledgedAt && current && t.effectiveFrom < current.effectiveFrom)
        payTerms.push({ barberId, name, id: t.id, effectiveFrom: t.effectiveFrom, state: "superseded-unconfirmed" })
    }
  }
  const items = buildPayOversight({
    people: timelines,
    taxassistRuns: runs.map((r) => ({ weekEnd: iso(r.week_end)!, version: Number(r.version), status: String(r.status) })),
    payTerms,
  })
  return { items, timelines }
}

export const PAY_CONFIRM_LOCK =
  "Pay confirmations are switched off here: they only record on the live app once scripts/pay-week-confirmations.sql is applied."

/**
 * Record one side (confirm, or individual dispute). Refuses outside production
 * or before the migrations. Identity comes from the session only — there is no
 * on-behalf, override or bulk path.
 */
export async function recordPayConfirmation(
  viewer: { id: string; name: string },
  barberId: number,
  weekEnding: string,
  side: PaySide,
  outcome: PayOutcome = "confirmed",
  disputeReason: string | null = null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (process.env.VERCEL_ENV !== "production" || !(await payConfirmSchemaReady())) return { ok: false, error: PAY_CONFIRM_LOCK }
  const extended = await individualConfirmSchemaReady()
  if (side === "individual" && !extended) return { ok: false, error: PAY_CONFIRM_LOCK }
  const [t] = await loadPayTimelines([barberId])
  const week = t?.weeks.find((w) => w.weekEnding === weekEnding)
  if (!t || !week) return { ok: false, error: "Unknown pay week." }
  const wk = { finished: week.finished, notReadyReason: week.notReadyReason, gross: week.gross, paid: week.paid }
  const personForWeek = { userId: t.person.userId, managerUserId: null as string | null, scope: week.scope }
  // Manager in force for THIS week (not today).
  const [m] = await rows(sql`select coalesce(
      (select value #>> '{}' from person_attribute_history where barber_id = ${barberId} and attr = 'managerId'
         and effective_from <= ${weekEnding}::date order by effective_from desc, id desc limit 1),
      (select manager_user_id from barbers where id = ${barberId})) as mid`)
  personForWeek.managerUserId = (m?.mid as string | null) ?? null
  const decision = canRecordPaySide(viewer.id, side, outcome, personForWeek, wk, side === "individual" ? week.individual : week.manager)
  if (!decision.ok) return { ok: false, error: decision.reason }
  const reason = outcome === "disputed" ? (disputeReason ?? "").trim().slice(0, DISPUTE_REASON_MAX) : null
  if (outcome === "disputed" && !reason) return { ok: false, error: "Say what is wrong with your pay." }
  const res = extended
    ? await db.execute(sql`insert into pay_week_confirmations
        (barber_id, week_ending, side, confirmed_by_user_id, confirmed_by_name, role_label, gross, paid, outcome, dispute_reason)
        values (${barberId}, ${weekEnding}::date, ${side}, ${viewer.id}, ${viewer.name}, ${SIDE_ROLE_LABEL[side]}, ${week.gross}, ${week.paid}, ${outcome}, ${reason})
        on conflict do nothing returning id`)
    : await db.execute(sql`insert into pay_week_confirmations
        (barber_id, week_ending, side, confirmed_by_user_id, confirmed_by_name, role_label, gross, paid)
        values (${barberId}, ${weekEnding}::date, ${side}, ${viewer.id}, ${viewer.name}, ${SIDE_ROLE_LABEL[side]}, ${week.gross}, ${week.paid})
        on conflict do nothing returning id`)
  const inserted = ((res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])).length
  if (!inserted) return { ok: false, error: "This week is already recorded." }
  return { ok: true }
}
