// Client-safe Statutory Sick Pay rules. Policy (Martin, Dec 2026): statutory
// minimum only — SSP, no contractual sick pay top-up. Every number comes from
// the effective-dated ssp_rates table so a change in law is a new row, not code.

export type SspRule = {
  effectiveFrom: string
  weeklyRate: number
  awePercent: number
  waitingDays: number
  /** Null = no lower earnings limit (from 6 Apr 2026). */
  lowerEarningsLimit: number | null
  maxWeeks: number
  aweWeeks: number
}

export type SspRuleRow = {
  effectiveFrom: string | Date
  weeklyRate: string | number
  awePercent: number
  waitingDays: number
  lowerEarningsLimit: string | number | null
  maxWeeks: number
  aweWeeks: number
  createdAt: Date | string
}

/** Sickness periods separated by this many days or fewer link together. */
export const PIW_LINK_DAYS = 56

/** Self-certification covers this many calendar days; longer needs a fit note. */
export const SELF_CERT_MAX_DAYS = 7

export const EVIDENCE_OPTIONS = [
  { key: "none", label: "None yet" },
  { key: "self-cert", label: "Self-certified" },
  { key: "fit-note", label: "Fit note" },
] as const
export type SicknessEvidence = (typeof EVIDENCE_OPTIONS)[number]["key"]
export function isEvidence(v: unknown): v is SicknessEvidence {
  return EVIDENCE_OPTIONS.some((o) => o.key === v)
}

const isoDay = (v: string | Date) =>
  v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)
const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * The rule in force on `date`: the latest effective date on or before it.
 * Two rules on the same date should be impossible (unique index, Stage 7),
 * but if older data has them the LOWER weekly rate wins — policy is the
 * statutory minimum, so the answer never depends on which row was typed last.
 */
export function sspRuleInForce(rows: SspRuleRow[], date: string): SspRule | null {
  let best: SspRuleRow | null = null
  for (const r of rows) {
    if (isoDay(r.effectiveFrom) > date) continue
    if (
      !best ||
      isoDay(r.effectiveFrom) > isoDay(best.effectiveFrom) ||
      (isoDay(r.effectiveFrom) === isoDay(best.effectiveFrom) && Number(r.weeklyRate) < Number(best.weeklyRate))
    )
      best = r
  }
  if (!best) return null
  return {
    effectiveFrom: isoDay(best.effectiveFrom),
    weeklyRate: Number(best.weeklyRate),
    awePercent: best.awePercent,
    waitingDays: best.waitingDays,
    lowerEarningsLimit: best.lowerEarningsLimit == null ? null : Number(best.lowerEarningsLimit),
    maxWeeks: best.maxWeeks,
    aweWeeks: best.aweWeeks,
  }
}

/** Effective dates that have more than one SSP rule (should be none). */
export function duplicateSspRuleDates(rows: Pick<SspRuleRow, "effectiveFrom">[]): string[] {
  const seen = new Map<string, number>()
  for (const r of rows) seen.set(isoDay(r.effectiveFrom), (seen.get(isoDay(r.effectiveFrom)) ?? 0) + 1)
  return [...seen].filter(([, n]) => n > 1).map(([d]) => d).sort()
}

/**
 * SSP daily rate = weekly SSP / qualifying days, rounded DOWN to the penny,
 * so the days of a full week never add up to more than the weekly figure
 * (e.g. £99.66 / 4 = £24.915 → £24.91).
 */
export function sspDailyRate(weekly: number, qualifyingDaysPerWeek: number): number {
  const qd = Math.max(1, qualifyingDaysPerWeek)
  return Math.floor((weekly * 100) / qd + 1e-6) / 100
}

// --- Qualifying days ---------------------------------------------------------
// Bug (Jake, Thu 10 Dec 2026): the hours sheet snapshots the rota when it is
// built. Jake's rota was first entered on 11 Dec, so the week's snapshot had
// no shift on Thu 10 Dec, the day was treated as "not rostered" and SSP was
// £0 — and that same snapshot under-counted his qualifying days too. A
// qualifying day is a day the person is contracted/rostered to work, so we
// now resolve it from every source we have, in this order:
//   1. the hours sheet snapshot (a shift was on the rota when the week was built)
//   2. the live rota for that date (pattern in force or a one-off change)
//   3. if no rota was in force yet: the person's first recorded rota pattern
//   4. if there is no rota at all: weekdays worked in most recent confirmed weeks

export type QualifyingSource = "hours-sheet" | "rota" | "first-rota-pattern" | "worked-history" | "none"

export const QUALIFYING_SOURCE_LABEL: Record<QualifyingSource, string> = {
  "hours-sheet": "rostered on the hours sheet",
  rota: "rostered on the rota",
  "first-rota-pattern": "working day in their first recorded rota pattern",
  "worked-history": "a day they usually work (recent confirmed hours)",
  none: "not a working day",
}

export type QualifyingContext = {
  /** Live rota paid minutes per date; null when no rota was in force that day. */
  liveRotaMins: Record<string, number | null>
  /** Paid minutes Sun..Sat of the earliest recorded rota pattern, if any. */
  firstPatternMins: number[] | null
  /** Weekdays (0 = Sun) worked in at least half of recent confirmed weeks. */
  historyWeekdays: number[]
}

const weekdayOf = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay()

export function resolveQualifyingDay(
  day: { date: string; rotaPaidMins: number },
  ctx: QualifyingContext,
): { qualifying: boolean; source: QualifyingSource } {
  if (day.rotaPaidMins > 0) return { qualifying: true, source: "hours-sheet" }
  const live = ctx.liveRotaMins[day.date]
  if (live != null) return live > 0 ? { qualifying: true, source: "rota" } : { qualifying: false, source: "none" }
  if (ctx.firstPatternMins)
    return (ctx.firstPatternMins[weekdayOf(day.date)] ?? 0) > 0
      ? { qualifying: true, source: "first-rota-pattern" }
      : { qualifying: false, source: "none" }
  if (ctx.historyWeekdays.includes(weekdayOf(day.date))) return { qualifying: true, source: "worked-history" }
  return { qualifying: false, source: "none" }
}

/** Qualifying days for a whole week, and how many there are. */
export function resolveQualifyingWeek(
  days: { date: string; rotaPaidMins: number }[],
  ctx: QualifyingContext,
): { byDate: Map<string, { qualifying: boolean; source: QualifyingSource }>; count: number } {
  const byDate = new Map(days.map((d) => [d.date, resolveQualifyingDay(d, ctx)]))
  return { byDate, count: [...byDate.values()].filter((v) => v.qualifying).length }
}

/** Average weekly earnings from the gross pay of the weeks before the absence. */
export function averageWeeklyEarnings(grossByWeek: number[], aweWeeks: number): number | null {
  const weeks = grossByWeek.slice(0, aweWeeks)
  if (!weeks.length) return null
  return round2(weeks.reduce((s, g) => s + g, 0) / weeks.length)
}

/** Weekly SSP: the flat rate or the AWE percentage, whichever is lower. */
export function weeklySsp(rule: SspRule, awe: number | null): number | null {
  if (awe == null) return null
  if (rule.lowerEarningsLimit != null && awe < rule.lowerEarningsLimit) return 0
  return round2(Math.min(rule.weeklyRate, (awe * rule.awePercent) / 100))
}

export type SspDayStatus =
  | "ssp"
  | "waiting"
  | "unconfirmed"
  | "not-qualifying"
  | "below-lel"
  | "exhausted"
  | "no-rule"
  | "no-earnings"

export const SSP_STATUS_LABEL: Record<SspDayStatus, string> = {
  ssp: "SSP",
  waiting: "Waiting day (unpaid)",
  unconfirmed: "Unpaid until a manager confirms the absence",
  "not-qualifying": "Not a qualifying (working) day (unpaid)",
  "below-lel": "Earnings below the lower earnings limit (unpaid)",
  exhausted: "SSP entitlement used up (unpaid)",
  "no-rule": "No SSP rate set for this date",
  "no-earnings": "No earlier earnings to work out SSP",
}

export type SspDayInput = {
  date: string
  /** Rostered on the rota that day — SSP is only paid for qualifying days. */
  qualifying: boolean
  confirmed: boolean
}

export type SspDayResult = {
  date: string
  status: SspDayStatus
  amount: number
  dailyRate: number | null
}

/**
 * Price the sick days of one week. `priorQualifyingInPiw` counts qualifying
 * sick days already in this (linked) period before the week, for waiting days;
 * `priorPaidDays` counts SSP days already paid in it, for the maximum.
 */
export function priceSspWeek(input: {
  days: SspDayInput[]
  rule: SspRule | null
  awe: number | null
  qualifyingDaysPerWeek: number
  priorQualifyingInPiw: number
  priorPaidDays: number
}): SspDayResult[] {
  const { rule, awe } = input
  const weekly = rule ? weeklySsp(rule, awe) : null
  const qd = Math.max(1, input.qualifyingDaysPerWeek)
  const daily = weekly == null ? null : sspDailyRate(weekly, qd)
  const maxDays = rule ? rule.maxWeeks * qd : 0
  let qualifyingSoFar = input.priorQualifyingInPiw
  let paidSoFar = input.priorPaidDays
  return [...input.days]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d): SspDayResult => {
      const base = { date: d.date, amount: 0, dailyRate: daily }
      if (!d.qualifying) return { ...base, status: "not-qualifying" }
      qualifyingSoFar++
      if (!rule) return { ...base, status: "no-rule" }
      if (!d.confirmed) return { ...base, status: "unconfirmed" }
      if (qualifyingSoFar <= rule.waitingDays) return { ...base, status: "waiting" }
      if (awe == null) return { ...base, status: "no-earnings" }
      if (weekly === 0) return { ...base, status: "below-lel" }
      if (paidSoFar >= maxDays) return { ...base, status: "exhausted" }
      paidSoFar++
      return { ...base, status: "ssp", amount: daily ?? 0 }
    })
}

/** Calendar days between two ISO dates (b - a). */
export function daysApart(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
}

/** True when an absence needs a fit note but none is recorded. */
export function needsFitNote(start: string, end: string, evidence: string): boolean {
  return daysApart(start, end) + 1 > SELF_CERT_MAX_DAYS && evidence !== "fit-note"
}
