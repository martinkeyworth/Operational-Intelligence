// Breach ascertainment by arrangement basis (Martin, 23 Dec 2026). Pure.
//
// Fixed arrangement (fixed rent / sublet fee): expected = the recorded fixed
//   amount per payment period; received = payments HR record against that period.
// Percentage arrangement: expected = recorded % x CONFIRMED takings for the week,
//   captured exactly like barbers' takings (daily entry + weekly confirmation);
//   received = the RTB transfer recorded for the week (same basis as RTB) plus any
//   payments HR record against the week.
// Missing or unconfirmed takings are a DATA GAP: that week reports
//   "insufficient data" and is never treated as £0 owed or £0 due.

import { addDaysIso, type ContractInput, type PaymentFrequency } from "./contract-register-shared"

export type ArrangementBasis = "fixed" | "percentage"

export type BasisDecision =
  | { ok: true; basis: ArrangementBasis; frequency: PaymentFrequency; frequencyAssumed: boolean }
  | { ok: false; reason: string }

/** Which basis the recorded terms describe. Never guesses between the two. */
export function arrangementBasis(c: ContractInput | null | undefined): BasisDecision {
  if (!c || c.status !== "on-file") return { ok: false, reason: "No contract on file." }
  const pct = c.splitPercent != null
  const fixed = c.fixedAmountPence != null
  if (!pct && !fixed) return { ok: false, reason: "Key terms not recorded yet." }
  if (pct && fixed)
    return { ok: false, reason: "Both a percentage and a fixed amount are recorded. HR to record which one applies." }
  if (!c.contractDate) return { ok: false, reason: "Contract date not recorded, so payment periods can't be set." }
  if (fixed) {
    if (!c.paymentFrequency) return { ok: false, reason: "Fixed amount recorded without a payment frequency." }
    if ((c.fixedAmountPence ?? 0) <= 0) return { ok: false, reason: "Fixed amount is £0." }
    return { ok: true, basis: "fixed", frequency: c.paymentFrequency, frequencyAssumed: false }
  }
  // Percentage: takings and RTB are weekly, so weekly is the existing basis when
  // no frequency is recorded. Shown as assumed in the evidence.
  return { ok: true, basis: "percentage", frequency: c.paymentFrequency ?? "weekly", frequencyAssumed: !c.paymentFrequency }
}

// ---------------------------------------------------------------------------
// Periods

export type Period = { start: string; end: string }

const DAYS: Record<Exclude<PaymentFrequency, "monthly">, number> = { weekly: 7, fortnightly: 14, "four-weekly": 28 }

function addMonthsClamped(anchorIso: string, months: number): string {
  const [y, m, d] = anchorIso.split("-").map(Number)
  const total = m - 1 + months
  const year = y + Math.floor(total / 12)
  const month = ((total % 12) + 12) % 12
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(d, last))).toISOString().slice(0, 10)
}

/** The n-th payment period from the anchor (contract date). */
export function nthPeriod(frequency: PaymentFrequency, anchor: string, n: number): Period {
  if (frequency === "monthly") {
    const start = addMonthsClamped(anchor, n)
    return { start, end: addDaysIso(addMonthsClamped(anchor, n + 1), -1) }
  }
  const len = DAYS[frequency]
  const start = addDaysIso(anchor, n * len)
  return { start, end: addDaysIso(start, len - 1) }
}

/** Completed periods (ended before today) from the anchor, stopping at leaving. */
export function completedPeriods(frequency: PaymentFrequency, anchor: string, todayIso: string, leavingIso: string | null, max = 520): Period[] {
  const out: Period[] = []
  for (let n = 0; n < max; n++) {
    const p = nthPeriod(frequency, anchor, n)
    if (p.end >= todayIso) break
    if (leavingIso && p.start > leavingIso) break
    out.push(p)
  }
  return out
}

/** The payment period that contains a date. */
export function periodContaining(frequency: PaymentFrequency, anchor: string, iso: string): Period {
  for (let n = 0; n < 1040; n++) {
    const p = nthPeriod(frequency, anchor, n)
    if (iso <= p.end) return p
  }
  return nthPeriod(frequency, anchor, 1040)
}

/** Week endings (Saturdays, matching weekly_takings) for completed weeks in scope. */
export function weekEndingsInScope(contractDate: string, todayIso: string, leavingIso: string | null, max = 520): string[] {
  const d = new Date(`${contractDate}T00:00:00Z`)
  const toSat = (6 - d.getUTCDay() + 7) % 7
  let we = addDaysIso(contractDate, toSat)
  const out: string[] = []
  for (let i = 0; i < max && we < todayIso; i++) {
    if (leavingIso && addDaysIso(we, -6) > leavingIso) break
    out.push(we)
    we = addDaysIso(we, 7)
  }
  return out
}

// ---------------------------------------------------------------------------
// Inputs

export type TakingsWeekInput = {
  weekEnding: string
  /** Confirmed revenue the split applies to: cash + card (tips/retail excluded, as RTB). */
  takingsPence: number
  /** RTB recorded for the week (cash_rent + card_rent). */
  rtbPence: number
  transferCompleted: boolean
  /** Barber attestation or manager confirmation in force for the week. */
  confirmed: boolean
}

export type ReceiptInput = { periodEnd: string; amountPence: number }

export type PeriodRow = {
  periodStart: string
  periodEnd: string
  dueBy: string
  status: "assessed" | "insufficient-data"
  gapReason: string | null
  expectedPence: number | null
  receivedPence: number | null
  shortfallPence: number | null
  outstandingBeyondTerms: boolean
  runningPence: number | null
  /** Percentage only: the takings the % was applied to. */
  takingsPence?: number | null
}

export type ArrangementResult =
  | { kind: "not-assessed"; reason: string }
  | {
      kind: "clear" | "insufficient-data" | "potential"
      basis: ArrangementBasis
      frequency: PaymentFrequency
      frequencyAssumed: boolean
      rows: PeriodRow[]
      gaps: PeriodRow[]
      periodsChecked: number
      outstandingPeriods: number
      totalShortfallPence: number
      flagKey: string | null
      firstPeriod: string | null
      lastPeriod: string | null
      reason: string
    }

/** Expected for a percentage week, in whole pence. % may carry 2 decimals. */
export const percentageDue = (takingsPence: number, pct: number) => Math.round((takingsPence * Math.round(pct * 100)) / 10000)

export function ascertainArrangement(i: {
  barberId: number
  contract: ContractInput | null
  todayIso: string
  leavingIso: string | null
  takings: TakingsWeekInput[]
  receipts: ReceiptInput[]
}): ArrangementResult {
  const b = arrangementBasis(i.contract)
  if (!b.ok) return { kind: "not-assessed", reason: b.reason }
  const c = i.contract!
  const anchor = c.contractDate!
  const lag = (c.paymentDueDays ?? 0) + (c.graceDays ?? 0)
  const receivedIn = (start: string, end: string) =>
    i.receipts.filter((r) => r.periodEnd >= start && r.periodEnd <= end).reduce((s, r) => s + r.amountPence, 0)

  const rows: PeriodRow[] = []
  if (b.basis === "fixed") {
    for (const p of completedPeriods(b.frequency, anchor, i.todayIso, i.leavingIso)) {
      const expected = c.fixedAmountPence!
      const received = receivedIn(p.start, p.end)
      rows.push({
        periodStart: p.start,
        periodEnd: p.end,
        dueBy: addDaysIso(p.end, lag),
        status: "assessed",
        gapReason: null,
        expectedPence: expected,
        receivedPence: received,
        shortfallPence: Math.max(0, expected - received),
        outstandingBeyondTerms: false,
        runningPence: null,
      })
    }
  } else {
    const byWeek = new Map(i.takings.map((t) => [t.weekEnding, t]))
    for (const we of weekEndingsInScope(anchor, i.todayIso, i.leavingIso)) {
      const pay = periodContaining(b.frequency, anchor, we)
      const dueBy = addDaysIso(pay.end, lag)
      const t = byWeek.get(we)
      const start = addDaysIso(we, -6)
      if (!t || !t.confirmed) {
        rows.push({
          periodStart: start,
          periodEnd: we,
          dueBy,
          status: "insufficient-data",
          gapReason: !t ? "Takings not entered" : "Takings entered but not confirmed",
          expectedPence: null,
          receivedPence: null,
          shortfallPence: null,
          outstandingBeyondTerms: false,
          runningPence: null,
          takingsPence: t ? t.takingsPence : null,
        })
        continue
      }
      const expected = percentageDue(t.takingsPence, c.splitPercent!)
      const received = (t.transferCompleted ? t.rtbPence : 0) + receivedIn(start, we)
      rows.push({
        periodStart: start,
        periodEnd: we,
        dueBy,
        status: "assessed",
        gapReason: null,
        expectedPence: expected,
        receivedPence: received,
        shortfallPence: Math.max(0, expected - received),
        outstandingBeyondTerms: false,
        runningPence: null,
        takingsPence: t.takingsPence,
      })
    }
  }

  let running = 0
  for (const r of rows) {
    if (r.status !== "assessed" || !r.shortfallPence) continue
    r.outstandingBeyondTerms = r.dueBy < i.todayIso
    if (r.outstandingBeyondTerms) {
      running += r.shortfallPence
      r.runningPence = running
    }
  }
  const outstanding = rows.filter((r) => r.outstandingBeyondTerms)
  const gaps = rows.filter((r) => r.status === "insufficient-data")
  const kind = outstanding.length ? "potential" : gaps.length ? "insufficient-data" : "clear"
  const first = outstanding[0]?.periodEnd ?? null
  const basisLabel = b.basis === "fixed" ? "fixed amount" : `${c.splitPercent}% of confirmed takings`
  const reason =
    kind === "potential"
      ? `Received less than due (${basisLabel}) for ${outstanding.length} period${outstanding.length === 1 ? "" : "s"}, outstanding beyond the contract's due/grace terms (${lag} day${lag === 1 ? "" : "s"} after period end).${gaps.length ? ` ${gaps.length} week(s) not assessed: insufficient data.` : ""}`
      : kind === "insufficient-data"
        ? `${gaps.length} week(s) can't be assessed: takings not entered or not confirmed. Not treated as £0.`
        : `All ${rows.length} period(s) received in full or not yet past terms.`
  return {
    kind,
    basis: b.basis,
    frequency: b.frequency,
    frequencyAssumed: b.frequencyAssumed,
    rows,
    gaps,
    periodsChecked: rows.length - gaps.length,
    outstandingPeriods: outstanding.length,
    totalShortfallPence: running,
    flagKey: first ? `${i.barberId}:${first}` : null,
    firstPeriod: first,
    lastPeriod: outstanding.at(-1)?.periodEnd ?? null,
    reason,
  }
}

const gbp = (p: number | null | undefined) => (p == null ? "—" : `£${(p / 100).toFixed(2)}`)

/** Plain-text evidence for the HR potential-breach action. */
export function arrangementEvidence(name: string, c: ContractInput, a: Exclude<ArrangementResult, { kind: "not-assessed" }>): string {
  const terms =
    a.basis === "fixed"
      ? `fixed ${gbp(c.fixedAmountPence)} ${a.frequency}`
      : `${c.splitPercent}% of confirmed takings, paid ${a.frequency}${a.frequencyAssumed ? " (frequency not recorded: weekly RTB basis assumed)" : ""}`
  return [
    `POTENTIAL breach — proposed by the weekly contract sweep, not confirmed. Only the two-step HR breach confirmation on ${name}'s People record can create a breach.`,
    "",
    `Reason: ${a.reason}`,
    `Contract: ${c.contractType ?? "type not recorded"} dated ${c.contractDate}; ${terms}${c.paymentDueDays != null ? `, due ${c.paymentDueDays} days after period end` : ""}${c.graceDays != null ? `, grace ${c.graceDays} days` : ""}.`,
    `Outstanding beyond terms: ${a.outstandingPeriods} period(s), running total ${gbp(a.totalShortfallPence)}.`,
    "",
    a.basis === "percentage"
      ? "Week ending | Confirmed takings | Due | Received | Shortfall | Due by | Running total"
      : "Period | Due | Received | Shortfall | Due by | Running total",
    ...a.rows.map((r) =>
      r.status === "insufficient-data"
        ? `${r.periodEnd} | INSUFFICIENT DATA: ${r.gapReason} (not treated as £0)`
        : [
            a.basis === "percentage" ? r.periodEnd : `${r.periodStart} to ${r.periodEnd}`,
            ...(a.basis === "percentage" ? [gbp(r.takingsPence)] : []),
            gbp(r.expectedPence),
            gbp(r.receivedPence),
            gbp(r.shortfallPence),
            r.dueBy,
            r.outstandingBeyondTerms ? gbp(r.runningPence) : r.shortfallPence ? "not yet past terms" : "paid",
          ].join(" | "),
    ),
    "",
    a.basis === "percentage"
      ? "Source: confirmed weekly takings (barber attestation or manager confirmation), RTB transfer recorded, and payments recorded by HR."
      : "Source: payments recorded by HR against each period.",
  ].join("\n")
}

// ---------------------------------------------------------------------------
// Data-completion action (missing / unconfirmed takings). No email.

export const takingsGapActionRef = (barberId: number) => `contract-takings-gap:${barberId}`
export const takingsGapActionTitle = (name: string) => `Enter and confirm takings for ${name} (percentage arrangement)`
export const TAKINGS_GAP_DUE_DAYS = 3
export const TAKINGS_GAP_SOURCE = "Automatic: contract sweep (percentage arrangement, takings data gap)"

export type GapOwner = { userId: string; name: string; why: "individual" | "site-manager" | "hr-fallback" }

/** Individual where they have a login, else the site manager, else HR (mirrors the barber flow). */
export function gapOwner(i: {
  individual: { userId: string | null; name: string; active: boolean }
  siteManagers: { userId: string; name: string }[]
  hr: { userId: string; name: string }
}): GapOwner {
  if (i.individual.userId && i.individual.active) return { userId: i.individual.userId, name: i.individual.name, why: "individual" }
  const sm = i.siteManagers[0]
  if (sm) return { userId: sm.userId, name: sm.name, why: "site-manager" }
  return { ...i.hr, why: "hr-fallback" }
}

export function takingsGapDescription(name: string, gaps: PeriodRow[], owner: GapOwner): string {
  const who =
    owner.why === "individual"
      ? `${name} enters their own daily takings and confirms the week in My takings.`
      : owner.why === "site-manager"
        ? `${name} has no login, so the site manager enters the daily takings and confirms the week.`
        : "No login and no named site manager, so HR enters and confirms."
  return [
    `${name} is on a percentage arrangement. The amount due is the recorded % of CONFIRMED takings, so these weeks can't be assessed until takings are entered and confirmed.`,
    "Missing takings are never treated as £0. Enter £0 only if no work was done that week, then confirm it.",
    who,
    "",
    "Week ending | Problem",
    ...gaps.map((g) => `${g.periodEnd} | ${g.gapReason}`),
  ].join("\n")
}

export type GapActionOp =
  | { kind: "create"; barberId: number; owner: GapOwner; weeks: string[] }
  | { kind: "update"; actionId: number; barberId: number; weeks: string[] }
  | { kind: "close"; actionId: number; barberId: number }

/** One open action per person; listing changes update it; closes when no gaps remain. */
export function planGapActions(
  people: { barberId: number; gaps: string[]; owner: GapOwner | null }[],
  open: { id: number; barberId: number; weeks: string[] }[],
): GapActionOp[] {
  const ops: GapActionOp[] = []
  for (const p of people) {
    const mine = open.find((a) => a.barberId === p.barberId)
    if (p.gaps.length === 0) {
      if (mine) ops.push({ kind: "close", actionId: mine.id, barberId: p.barberId })
    } else if (!mine) {
      if (p.owner) ops.push({ kind: "create", barberId: p.barberId, owner: p.owner, weeks: p.gaps })
    } else if (mine.weeks.join(",") !== p.gaps.join(",")) {
      ops.push({ kind: "update", actionId: mine.id, barberId: p.barberId, weeks: p.gaps })
    }
  }
  for (const a of open) if (!people.some((p) => p.barberId === a.barberId)) ops.push({ kind: "close", actionId: a.id, barberId: a.barberId })
  return ops
}

// ---------------------------------------------------------------------------
// Capture scope: percentage-arrangement people join the barber takings capture.

/** True when the person's takings must be captured for a week (percentage terms in force). */
export function needsTakingsCapture(c: ContractInput | null | undefined, weekEnding: string, leavingIso: string | null): boolean {
  const b = arrangementBasis(c)
  if (!b.ok || b.basis !== "percentage") return false
  const weekStart = addDaysIso(weekEnding, -6)
  if (c!.contractDate && weekEnding < c!.contractDate) return false
  if (leavingIso && weekStart > leavingIso) return false
  return true
}

// ---------------------------------------------------------------------------
// Receipts recorded by HR

export const RECEIPT_METHODS = ["bank-transfer", "cash", "card", "other"] as const
export type ReceiptMethod = (typeof RECEIPT_METHODS)[number]

export function validateReceipt(raw: Record<string, unknown>, todayIso: string):
  | { ok: true; value: { periodEnd: string; receivedOn: string; amountPence: number; method: ReceiptMethod; note: string | null } }
  | { ok: false; error: string } {
  const iso = /^\d{4}-\d{2}-\d{2}$/
  const periodEnd = String(raw.periodEnd ?? "").trim()
  const receivedOn = String(raw.receivedOn ?? "").trim()
  if (!iso.test(periodEnd)) return { ok: false, error: "Choose the period the payment is for." }
  if (!iso.test(receivedOn)) return { ok: false, error: "Enter the date the payment was received." }
  if (receivedOn > todayIso) return { ok: false, error: "The received date can't be in the future." }
  const amountRaw = String(raw.amount ?? "").replace(/[£,\s]/g, "")
  if (!/^\d+(\.\d{1,2})?$/.test(amountRaw)) return { ok: false, error: "Enter the amount received, e.g. 450.00." }
  const [w, f = ""] = amountRaw.split(".")
  const amountPence = Number(w) * 100 + Number(f.padEnd(2, "0"))
  if (amountPence <= 0) return { ok: false, error: "Amount must be more than £0." }
  if (amountPence > 100_000_00) return { ok: false, error: "Amount is too large." }
  const method = String(raw.method ?? "") as ReceiptMethod
  if (!RECEIPT_METHODS.includes(method)) return { ok: false, error: "Choose how it was paid." }
  const note = String(raw.note ?? "").trim()
  if (note.length > 500) return { ok: false, error: "Note must be 500 characters or fewer." }
  return { ok: true, value: { periodEnd, receivedOn, amountPence, method, note: note || null } }
}
