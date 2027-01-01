// Barber's weekly takings: per-day breakdown, weekly RTB edit, reconciliation
// and the barber's own attestation. Pure and client-safe; all money is handled
// in whole pence so reconciliation is exact.
//
// Definitions come from the existing money model (lib/daily-takings.ts, lib/rtb.ts):
//  - Day/week "total" = cash + card takings (cuts + no-shows confirmed paid).
//    Tips, unconfirmed no-shows and retail sales are tracked alongside but are
//    NOT part of the total (tips are 100% the barber's, unconfirmed no-shows are
//    not revenue yet, retail goes 100% to the business outside the split).
//  - RTB (Ready-To-Bank / house rent) = the business % of (cash + card), split
//    into cash RTB (weekly_takings.cash_rent) and card RTB (weekly_takings.card_rent).
//    RTB total is not stored; it is always cash RTB + card RTB.

import { computeRtb } from "@/lib/rtb"
import { checkAttestation, type Attestation } from "@/lib/confirmation-rules-shared"

export const MAX_MONEY_PENCE = 100_000_000 // £1,000,000

export const toPence = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n * 100) : 0
}
export const fromPence = (p: number): number => p / 100

/** Strict money input: blank, NaN, negative, >2dp or absurd values are rejected, never turned into £0. */
export function parseMoneyInput(raw: unknown, label: string): { ok: true; pence: number } | { ok: false; error: string } {
  const s = String(raw ?? "").trim().replace(/^£/, "").replace(/,/g, "")
  if (s === "") return { ok: false, error: `${label} is required. Enter 0 if it really is nothing.` }
  if (!/^\d+(\.\d{1,2})?$/.test(s)) {
    if (/^-/.test(s)) return { ok: false, error: `${label} can't be negative.` }
    return { ok: false, error: `${label} must be an amount in pounds and pence, e.g. 120.50.` }
  }
  const pence = Math.round(Number(s) * 100)
  if (!Number.isFinite(pence)) return { ok: false, error: `${label} isn't a valid amount.` }
  if (pence > MAX_MONEY_PENCE) return { ok: false, error: `${label} is too large.` }
  return { ok: true, pence }
}

// --- 1. Per-day breakdown --------------------------------------------------------

export type DailyStored = {
  date: string
  cash: number
  card: number
  tips: number
  unconfirmedNoShows: number
  retailSales: number
  retailItems: number
  source?: string | null
}

export type DayBreakdown = {
  date: string
  /** "entered" = the barber logged something for this day (even if it nets to £0); "empty" = nothing logged. */
  state: "entered" | "empty"
  cash: number
  card: number
  tips: number
  noShows: number
  retail: number
  retailItems: number
  /** cash + card (the app's takings total). */
  total: number
}

/**
 * One row per selectable day. A day counts as entered when it has line entries,
 * or a stored daily row from a non-line source (entry app / ingest, where a real
 * £0 day is possible). A day whose lines were all removed is empty again.
 */
export function buildDayBreakdowns(dates: string[], stored: DailyStored[], lineCounts: Record<string, number>): DayBreakdown[] {
  const byDate = new Map(stored.map((r) => [r.date, r]))
  return dates.map((date) => {
    const r = byDate.get(date)
    const lines = lineCounts[date] ?? 0
    const entered = lines > 0 || (!!r && r.source !== "line-entries")
    if (!entered || !r) {
      return { date, state: entered ? "entered" : "empty", cash: 0, card: 0, tips: 0, noShows: 0, retail: 0, retailItems: 0, total: 0 }
    }
    const cash = toPence(r.cash)
    const card = toPence(r.card)
    return {
      date,
      state: "entered",
      cash: fromPence(cash),
      card: fromPence(card),
      tips: fromPence(toPence(r.tips)),
      noShows: fromPence(toPence(r.unconfirmedNoShows)),
      retail: fromPence(toPence(r.retailSales)),
      retailItems: Math.round(Number(r.retailItems) || 0),
      total: fromPence(cash + card),
    }
  })
}

export type DayTotals = { cash: number; card: number; tips: number; noShows: number; retail: number; retailItems: number; total: number }

export function sumDays(days: DayBreakdown[]): DayTotals {
  const p = { cash: 0, card: 0, tips: 0, noShows: 0, retail: 0, total: 0 }
  let retailItems = 0
  for (const d of days) {
    p.cash += toPence(d.cash)
    p.card += toPence(d.card)
    p.tips += toPence(d.tips)
    p.noShows += toPence(d.noShows)
    p.retail += toPence(d.retail)
    p.total += toPence(d.total)
    retailItems += d.retailItems
  }
  return {
    cash: fromPence(p.cash),
    card: fromPence(p.card),
    tips: fromPence(p.tips),
    noShows: fromPence(p.noShows),
    retail: fromPence(p.retail),
    retailItems,
    total: fromPence(p.total),
  }
}

// --- 2. Reconciliation -----------------------------------------------------------

export type WeeklyStored = { cash: number; card: number; cashRent: number; cardRent: number }

export type ReconcileLine = {
  key: string
  label: string
  expected: number
  actual: number
  variance: number
  /** Explained by the barber's variance lines (RTB line only). */
  explained: number
  /** variance + explained; must be 0 for the line to reconcile. */
  unexplained: number
}

export type Reconciliation = {
  ok: boolean
  lines: ReconcileLine[]
  /** Lines with an unexplained variance. */
  mismatches: ReconcileLine[]
  expectedRtb: { cashRent: number; cardRent: number; total: number }
  rtbTotal: number
  /** RTB due − entered RTB, what the variance lines explain, and what is left, in whole pence. */
  rtbExplanation: { differencePence: number; explainedPence: number; remainderPence: number }
}

/**
 * Exact (to the penny) checks:
 *  - weekly cash = sum of daily cash; weekly card = sum of daily card
 *  - cash RTB + card RTB + explained variances = RTB due (business % of the
 *    daily cash + card, per lib/rtb.ts)
 *  - neither RTB part exceeds the takings it is paid from
 * Explained variances (lib/takings-variance-shared.ts) only ever apply to the
 * RTB line; every other check stays strict.
 */
export function reconcileWeek(i: {
  days: DayBreakdown[]
  weekly: WeeklyStored | null
  barberPct: number | null
  cardCap: number | null
  explainedPence?: number
}): Reconciliation {
  const daily = sumDays(i.days)
  const w = i.weekly ?? { cash: 0, card: 0, cashRent: 0, cardRent: 0 }
  const rtb = computeRtb({ cash: daily.cash, card: daily.card, barberPct: i.barberPct, cardCap: i.cardCap })
  const rtbDuePence = toPence(rtb.totalRent)
  const cashRentP = toPence(w.cashRent)
  const cardRentP = toPence(w.cardRent)
  const explainedP = Number.isSafeInteger(i.explainedPence) ? (i.explainedPence as number) : 0
  const line = (key: string, label: string, expectedP: number, actualP: number, explained = 0): ReconcileLine => ({
    key,
    label,
    expected: fromPence(expectedP),
    actual: fromPence(actualP),
    variance: fromPence(actualP - expectedP),
    explained: fromPence(explained),
    unexplained: fromPence(actualP + explained - expectedP),
  })
  const lines: ReconcileLine[] = [
    line("cash", "Weekly cash vs sum of days", toPence(daily.cash), toPence(w.cash)),
    line("card", "Weekly card vs sum of days", toPence(daily.card), toPence(w.card)),
    line("rtb", "Cash RTB + card RTB vs RTB due", rtbDuePence, cashRentP + cardRentP, explainedP),
  ]
  if (cashRentP > toPence(daily.cash)) lines.push(line("cashRentCover", "Cash RTB vs cash taken", toPence(daily.cash), cashRentP))
  if (cardRentP > toPence(daily.card)) lines.push(line("cardRentCover", "Card RTB vs card taken", toPence(daily.card), cardRentP))
  const mismatches = lines.filter((l) => toPence(l.unexplained) !== 0)
  const differencePence = rtbDuePence - (cashRentP + cardRentP)
  return {
    ok: mismatches.length === 0,
    lines,
    mismatches,
    expectedRtb: { cashRent: rtb.cashRent, cardRent: rtb.cardRent, total: rtb.totalRent },
    rtbTotal: fromPence(cashRentP + cardRentP),
    rtbExplanation: { differencePence, explainedPence: explainedP, remainderPence: differencePence - explainedP },
  }
}

export function describeMismatches(r: Reconciliation, fmt: (n: number) => string): string {
  return r.mismatches
    .map((m) => {
      const base = `${m.label}: expected ${fmt(m.expected)}, got ${fmt(m.actual)} (variance ${m.variance > 0 ? "+" : ""}${fmt(m.variance)}`
      if (toPence(m.explained) === 0) return `${base})`
      return `${base}, explained ${fmt(m.explained)}, unexplained ${m.unexplained > 0 ? "+" : ""}${fmt(m.unexplained)})`
    })
    .join("; ")
}

// --- 3. Edits + audit ------------------------------------------------------------

export type FieldChange = { field: string; old: number; new: number }

/** Changed fields, compared in pence. Empty array = a no-change save. */
export function moneyChanges(before: Record<string, number>, after: Record<string, number>): FieldChange[] {
  return Object.keys(after)
    .filter((k) => toPence(before[k] ?? 0) !== toPence(after[k]))
    .map((k) => ({ field: k, old: fromPence(toPence(before[k] ?? 0)), new: fromPence(toPence(after[k])) }))
}

export type EditViewer = { ownBarberId: number | null }

/** The weekly RTB edit is the barber's own: nobody edits another barber's week from here. */
export function checkWeeklyEdit(i: {
  viewer: EditViewer
  targetBarberId: number
  editable: { ok: true } | { ok: false; error: string }
  hasWeek: boolean
}): { ok: true } | { ok: false; error: string } {
  if (i.viewer.ownBarberId == null) return { ok: false, error: "No barber record is linked to your login." }
  if (!Number.isInteger(i.targetBarberId) || i.viewer.ownBarberId !== i.targetBarberId)
    return { ok: false, error: "You can only edit your own week." }
  if (!i.editable.ok) return i.editable
  if (!i.hasWeek) return { ok: false, error: "Enter your daily takings for this week first." }
  return { ok: true }
}

export type AuditLine = { action: "value-changed"; summary: string; detail: Record<string, unknown> }

const FIELD_LABEL: Record<string, string> = {
  cash: "cash",
  card: "card",
  tips: "tips",
  unconfirmedNoShows: "no-shows",
  retailSales: "retail",
  retailItems: "retail items",
  cashRent: "cash RTB",
  cardRent: "card RTB",
}

/** One audit line per changed field, with who/when added by the audit writer. */
export function auditLinesFor(i: {
  scope: "daily" | "weekly"
  barberId: number
  weekEnding: string
  date?: string
  changes: FieldChange[]
  by: string
}): AuditLine[] {
  return i.changes.map((c) => ({
    action: "value-changed",
    summary: `${i.scope === "daily" ? `Daily takings ${i.date}` : `Weekly RTB W/E ${i.weekEnding}`}: ${FIELD_LABEL[c.field] ?? c.field} ${c.old} → ${c.new} by ${i.by}`,
    detail: {
      barberId: i.barberId,
      weekEnding: i.weekEnding,
      ...(i.date ? { date: i.date } : {}),
      field: c.field,
      old: c.old,
      new: c.new,
    },
  }))
}

/**
 * Validate + plan a weekly RTB save. Both fields are required; a save that
 * changes nothing returns no-change (and must not touch the attestation).
 */
export function planRentSave(i: {
  before: { cashRent: number; cardRent: number }
  rawCashRent: unknown
  rawCardRent: unknown
}): { ok: false; error: string } | { ok: true; changes: FieldChange[]; next: { cashRent: number; cardRent: number } } {
  const cash = parseMoneyInput(i.rawCashRent, "Cash RTB")
  if (!cash.ok) return cash
  const card = parseMoneyInput(i.rawCardRent, "Card RTB")
  if (!card.ok) return card
  const next = { cashRent: fromPence(cash.pence), cardRent: fromPence(card.pence) }
  return { ok: true, changes: moneyChanges(i.before, next), next }
}

// --- 4. Barber attestation -------------------------------------------------------

export const barberTakingsKey = (barberId: number, weekEnding: string) => `takings-barber:${barberId}:${weekEnding}`

type Covered = Record<string, string | number | boolean | null>

/**
 * Everything the barber attests to: each day's figures plus the weekly cash/card
 * and RTB, and any variance explanations (pass varianceCovered(lines)).
 */
export function barberAttestValues(i: {
  barberId: number
  weekEnding: string
  days: DayBreakdown[]
  weekly: WeeklyStored | null
  variances?: Covered
}): Covered {
  const out: Covered = { barberId: i.barberId, weekEnding: i.weekEnding }
  for (const d of i.days) {
    if (d.state === "empty") continue
    out[`day:${d.date}:cash`] = d.cash
    out[`day:${d.date}:card`] = d.card
    out[`day:${d.date}:tips`] = d.tips
    out[`day:${d.date}:noShows`] = d.noShows
    out[`day:${d.date}:retail`] = d.retail
  }
  const w = i.weekly ?? { cash: 0, card: 0, cashRent: 0, cardRent: 0 }
  out.weekCash = fromPence(toPence(w.cash))
  out.weekCard = fromPence(toPence(w.card))
  out.cashRent = fromPence(toPence(w.cashRent))
  out.cardRent = fromPence(toPence(w.cardRent))
  return { ...out, ...(i.variances ?? {}) }
}

export const RECONCILE_BLOCK_PREFIX = "This week doesn't reconcile, so it can't be attested yet."

export const ATTEST_LOCKED_REASON =
  "Your manager has already confirmed this week, so it's locked and there is nothing for you to attest."
export const ATTEST_EMPTY_REASON =
  "No takings have been entered for this week yet, so there is nothing to attest. Enter your takings first."

/**
 * Why the barber's attestation is not on offer, or null when it is. A locked
 * (manager-confirmed) week and an all-blank week are never attestable; the
 * same rule gates the button and the server action.
 */
export function barberAttestBlock(i: { locked: boolean; anyEntered: boolean }): string | null {
  if (i.locked) return ATTEST_LOCKED_REASON
  if (!i.anyEntered) return ATTEST_EMPTY_REASON
  return null
}

/** Server-side gate for the barber's own attestation. */
export function checkBarberAttest(i: {
  ticked: unknown
  version: unknown
  viewerBarberId: number | null
  targetBarberId: number
  anyEntered: boolean
  locked?: boolean
  reconciliation: Reconciliation
  fmt: (n: number) => string
}): { ok: true; version: string } | { ok: false; error: string } {
  if (i.viewerBarberId == null || i.viewerBarberId !== i.targetBarberId)
    return { ok: false, error: "Only the barber can attest their own week." }
  const blocked = barberAttestBlock({ locked: !!i.locked, anyEntered: i.anyEntered })
  if (blocked) return { ok: false, error: blocked }
  const att = checkAttestation(i.ticked, i.version)
  if (!att.ok) return att
  if (!i.reconciliation.ok) return { ok: false, error: `${RECONCILE_BLOCK_PREFIX} ${describeMismatches(i.reconciliation, i.fmt)}` }
  return att
}

export type { Attestation }
