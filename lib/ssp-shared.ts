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

export function sspRuleInForce(rows: SspRuleRow[], date: string): SspRule | null {
  let best: SspRuleRow | null = null
  for (const r of rows) {
    if (isoDay(r.effectiveFrom) > date) continue
    if (
      !best ||
      isoDay(r.effectiveFrom) > isoDay(best.effectiveFrom) ||
      (isoDay(r.effectiveFrom) === isoDay(best.effectiveFrom) &&
        new Date(r.createdAt).getTime() > new Date(best.createdAt).getTime())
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
  "not-qualifying": "Not a rostered day (unpaid)",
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
  const daily = weekly == null ? null : round2(weekly / qd)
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
