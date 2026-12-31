import "server-only"
import { and, eq, gte, lte, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { barbers, dailyTakings, takingsLineEntries, weeklyTakings } from "@/lib/db/schema"
import { weekDates } from "@/lib/format"
import { audit } from "@/lib/hr-audit"
import { latestAttestation, takingsWeekSchemaReady } from "@/lib/confirmation-store"
import { attestationState, type AttestationState } from "@/lib/confirmation-rules-shared"
import { reattestIfChanged, reattestTakings } from "@/lib/reattestation"
import {
  auditLinesFor,
  barberAttestValues,
  barberTakingsKey,
  buildDayBreakdowns,
  moneyChanges,
  reconcileWeek,
  sumDays,
  type DailyStored,
  type DayBreakdown,
  type DayTotals,
  type Reconciliation,
  type WeeklyStored,
} from "@/lib/takings-week-shared"
import { explainedPence, varianceCovered, type VarianceLine } from "@/lib/takings-variance-shared"
import { loadVarianceLines, varianceSchemaReady } from "@/lib/takings-variance"

type Actor = { id: string | null; name: string }

export type BarberWeek = {
  barberId: number
  siteId: number
  weekEnding: string
  days: DayBreakdown[]
  totals: DayTotals
  weekly: WeeklyStored | null
  rentEdited: boolean
  reconciliation: Reconciliation
  attestation: AttestationState & { attestedAt?: string; attestedByName?: string }
  schemaReady: boolean
  /** Saved explanations for the RTB difference (see lib/takings-variance-shared.ts). */
  varianceLines: VarianceLine[]
  varianceReady: boolean
}

async function dailyRowsFor(barberId: number, weekEnding: string): Promise<DailyStored[]> {
  const dates = weekDates(weekEnding)
  const rows = await db
    .select()
    .from(dailyTakings)
    .where(and(eq(dailyTakings.barberId, barberId), gte(dailyTakings.date, dates[0]), lte(dailyTakings.date, dates[6])))
  return rows.map((r) => ({
    date: String(r.date),
    cash: Number(r.cash),
    card: Number(r.card),
    tips: Number(r.tips ?? 0),
    unconfirmedNoShows: Number(r.unconfirmedNoShows ?? 0),
    retailSales: Number(r.retailSales ?? 0),
    retailItems: Number(r.retailItems ?? 0),
    source: r.source,
  }))
}

async function lineCountsFor(barberId: number, weekEnding: string): Promise<Record<string, number>> {
  const dates = weekDates(weekEnding)
  const rows = await db
    .select({ date: takingsLineEntries.date, n: sql<number>`count(*)::int` })
    .from(takingsLineEntries)
    .where(
      and(eq(takingsLineEntries.barberId, barberId), gte(takingsLineEntries.date, dates[0]), lte(takingsLineEntries.date, dates[6])),
    )
    .groupBy(takingsLineEntries.date)
  return Object.fromEntries(rows.map((r) => [String(r.date), Number(r.n)]))
}

async function weeklyFor(barberId: number, weekEnding: string): Promise<{ weekly: WeeklyStored | null; rentEdited: boolean }> {
  const [w] = await db
    .select({ cash: weeklyTakings.cash, card: weeklyTakings.card, cashRent: weeklyTakings.cashRent, cardRent: weeklyTakings.cardRent })
    .from(weeklyTakings)
    .where(and(eq(weeklyTakings.barberId, barberId), eq(weeklyTakings.weekEnding, weekEnding)))
  if (!w) return { weekly: null, rentEdited: false }
  let rentEdited = false
  if (await takingsWeekSchemaReady()) {
    const res = await db.execute(sql`select rent_edited_at from weekly_takings
      where barber_id = ${barberId} and week_ending = ${weekEnding}`)
    const row = ((res as { rows?: Record<string, unknown>[] }).rows ?? (res as unknown as Record<string, unknown>[]))[0]
    rentEdited = !!row?.rent_edited_at
  }
  return {
    weekly: { cash: Number(w.cash), card: Number(w.card), cashRent: Number(w.cashRent), cardRent: Number(w.cardRent) },
    rentEdited,
  }
}

export async function loadBarberWeek(barberId: number, weekEnding: string): Promise<BarberWeek | null> {
  const [b] = await db
    .select({ id: barbers.id, siteId: barbers.siteId, barberPct: barbers.barberPct, cardRtbCap: barbers.cardRtbCap })
    .from(barbers)
    .where(eq(barbers.id, barberId))
  if (!b) return null
  const [stored, counts, { weekly, rentEdited }, schemaReady, varianceLines, varianceReady] = await Promise.all([
    dailyRowsFor(barberId, weekEnding),
    lineCountsFor(barberId, weekEnding),
    weeklyFor(barberId, weekEnding),
    takingsWeekSchemaReady(),
    loadVarianceLines(barberId, weekEnding),
    varianceSchemaReady(),
  ])
  const days = buildDayBreakdowns(weekDates(weekEnding), stored, counts)
  const reconciliation = reconcileWeek({
    days,
    weekly,
    barberPct: b.barberPct == null ? null : Number(b.barberPct),
    cardCap: b.cardRtbCap == null ? null : Number(b.cardRtbCap),
    explainedPence: explainedPence(varianceLines),
  })
  const att = schemaReady ? await latestAttestation(barberTakingsKey(barberId, weekEnding)) : null
  const state = attestationState(
    att,
    barberAttestValues({ barberId, weekEnding, days, weekly, variances: varianceCovered(varianceLines) }),
  )
  return {
    barberId,
    siteId: b.siteId,
    weekEnding,
    days,
    totals: sumDays(days),
    weekly,
    rentEdited,
    reconciliation,
    attestation: att ? { ...state, attestedAt: att.attestedAt, attestedByName: att.attestedByName } : state,
    schemaReady,
    varianceLines,
    varianceReady,
  }
}

/** Date of one of the barber's own lines, or null if it isn't theirs. */
export async function lineDateFor(lineId: number, barberId: number): Promise<string | null> {
  const [r] = await db
    .select({ date: takingsLineEntries.date })
    .from(takingsLineEntries)
    .where(and(eq(takingsLineEntries.id, lineId), eq(takingsLineEntries.barberId, barberId)))
  return r ? String(r.date) : null
}

/** Snapshot one day's stored figures (for before/after audit of a daily edit). */
export async function dailySnapshot(barberId: number, date: string): Promise<Record<string, number>> {
  const [r] = await db
    .select()
    .from(dailyTakings)
    .where(and(eq(dailyTakings.barberId, barberId), eq(dailyTakings.date, date)))
  return {
    cash: Number(r?.cash ?? 0),
    card: Number(r?.card ?? 0),
    tips: Number(r?.tips ?? 0),
    unconfirmedNoShows: Number(r?.unconfirmedNoShows ?? 0),
    retailSales: Number(r?.retailSales ?? 0),
    retailItems: Number(r?.retailItems ?? 0),
  }
}

/**
 * After a daily edit: audit each changed field (old → new) and, in the same
 * operation, invalidate the barber's attestation and the manager's takings
 * attestation if they covered the old figures. No change → nothing happens.
 */
export async function afterDailyEdit(i: {
  barberId: number
  siteId: number
  weekEnding: string
  date: string
  before: Record<string, number>
  actor: Actor
}): Promise<void> {
  const after = await dailySnapshot(i.barberId, i.date)
  const changes = moneyChanges(i.before, after)
  if (!changes.length) return
  for (const line of auditLinesFor({ scope: "daily", barberId: i.barberId, weekEnding: i.weekEnding, date: i.date, changes, by: i.actor.name })) {
    await audit({ barberId: i.barberId, entity: "daily-takings", entityId: `${i.barberId}:${i.date}`, ...line, actor: i.actor })
  }
  await invalidateWeekAttestations(i.barberId, i.siteId, i.weekEnding, i.actor)
}

export async function invalidateWeekAttestations(barberId: number, siteId: number, weekEnding: string, actor: Actor) {
  const week = await loadBarberWeek(barberId, weekEnding)
  if (week) {
    await reattestIfChanged({
      recordKey: barberTakingsKey(barberId, weekEnding),
      next: barberAttestValues({
        barberId,
        weekEnding,
        days: week.days,
        weekly: week.weekly,
        variances: varianceCovered(week.varianceLines),
      }),
      actor,
      barberId,
    })
  }
  await reattestTakings(barberId, siteId, weekEnding, actor)
}

/** Write the barber-edited RTB (caller has validated, authorised and checked the lock). */
export async function writeWeeklyRent(i: {
  barberId: number
  weekEnding: string
  cashRent: number
  cardRent: number
  actor: Actor
}): Promise<void> {
  await db.execute(sql`update weekly_takings
    set cash_rent = ${String(i.cashRent)}, card_rent = ${String(i.cardRent)},
        rent_edited_at = now(), rent_edited_by = ${i.actor.id}
    where barber_id = ${i.barberId} and week_ending = ${i.weekEnding}`)
}
