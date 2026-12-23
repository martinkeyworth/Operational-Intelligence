/**
 * National Minimum Wage (NMW) checks — pure, client-safe.
 *
 * Rules applied (HMRC "pay reference period" model):
 * - The rate is fixed by the worker's age and apprenticeship status on the
 *   FIRST day of the pay reference period (or their first employed day in it,
 *   for a new starter). A birthday or apprenticeship start part-way through a
 *   period takes effect from the next period.
 * - Apprentice rate only if, on that day, they are an apprentice AND
 *   (under 19 OR within 12 months of the apprenticeship start date).
 * - Only pay for time worked counts. SSP and holiday pay are absence pay: they
 *   and their hours are left out. Tax, employee NI and pension do not reduce
 *   NMW pay; any other recorded deduction does.
 * - Nothing is guessed: a missing input gives INSUFFICIENT_DATA with the gap named.
 */

import { ageOn } from "@/lib/pay-shared"

/**
 * "21plus" = the top (National Living Wage) band, which started at 25 until
 * March 2021, 23 from April 2021 and 21 from April 2024. "21toTop" = the
 * 21-to-below-top-age band that existed only while the top age was above 21.
 */
export type NmwBand = "21plus" | "21toTop" | "18to20" | "under18" | "apprentice"

export const NMW_BAND_LABEL: Record<NmwBand, string> = {
  "21plus": "21 and over",
  "21toTop": "21 to 22",
  "18to20": "18 to 20",
  under18: "Under 18",
  apprentice: "Apprentice",
}

export type NmwTable = {
  from: string
  label: string
  /** Age the top (National Living Wage) rate starts at. */
  topAge: number
  rates: Record<Exclude<NmwBand, "21toTop">, number> & { "21toTop"?: number }
}

/** Band label as it was named in that year's table. */
export function bandLabel(band: NmwBand, table: NmwTable | null): string {
  const top = table?.topAge ?? 21
  if (band === "21plus") return `${top} and over`
  if (band === "21toTop") return `21 to ${top - 1}`
  return NMW_BAND_LABEL[band]
}

/**
 * Statutory rates, newest last. Reaches back to April 2020 so every week in
 * the six-year HMRC record-keeping window is checked against the rate in force
 * at that time, not today's.
 */
export const NMW_TABLES: NmwTable[] = [
  { from: "2020-04-01", label: "April 2020", topAge: 25, rates: { "21plus": 8.72, "21toTop": 8.2, "18to20": 6.45, under18: 4.55, apprentice: 4.15 } },
  { from: "2021-04-01", label: "April 2021", topAge: 23, rates: { "21plus": 8.91, "21toTop": 8.36, "18to20": 6.56, under18: 4.62, apprentice: 4.3 } },
  { from: "2022-04-01", label: "April 2022", topAge: 23, rates: { "21plus": 9.5, "21toTop": 9.18, "18to20": 6.83, under18: 4.81, apprentice: 4.81 } },
  { from: "2023-04-01", label: "April 2023", topAge: 23, rates: { "21plus": 10.42, "21toTop": 10.18, "18to20": 7.49, under18: 5.28, apprentice: 5.28 } },
  { from: "2024-04-01", label: "April 2024", topAge: 21, rates: { "21plus": 11.44, "18to20": 8.6, under18: 6.4, apprentice: 6.4 } },
  { from: "2025-04-01", label: "April 2025", topAge: 21, rates: { "21plus": 12.21, "18to20": 10.0, under18: 7.55, apprentice: 7.55 } },
  { from: "2026-04-01", label: "April 2026", topAge: 21, rates: { "21plus": 12.71, "18to20": 10.85, under18: 8.0, apprentice: 8.0 } },
  { from: "2027-04-01", label: "April 2027", topAge: 21, rates: { "21plus": 13.21, "18to20": 11.27, under18: 8.31, apprentice: 8.31 } },
]

/** Earliest date the engine has a statutory table for. */
export const NMW_EARLIEST_TABLE = NMW_TABLES[0].from

/** Effective rate within this much above the minimum counts as zero headroom. */
export const ZERO_HEADROOM_PER_HOUR = 0.02

export function tableOn(date: string): NmwTable | null {
  let best: NmwTable | null = null
  for (const t of NMW_TABLES) if (t.from <= date) best = t
  return best
}

export function addYearsIso(iso: string, years: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number)
  return `${String(y + years).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
}

export type NmwPerson = {
  dateOfBirth: string | null
  isApprentice: boolean
  apprenticeStartDate: string | null
}

export type NmwBasis = {
  /** The day the rate is fixed on. */
  basisDate: string
  band: NmwBand | null
  rate: number | null
  table: string | null
  age: number | null
  reason: string
  missing: string[]
}

export function nmwBasis(person: NmwPerson, periodStart: string, firstEmployedDay?: string | null): NmwBasis {
  const basisDate = firstEmployedDay && firstEmployedDay > periodStart ? firstEmployedDay : periodStart
  const table = tableOn(basisDate)
  const missing: string[] = []
  if (!table) missing.push(`statutory rate table for ${basisDate}`)
  if (!person.dateOfBirth) missing.push("date of birth")
  if (!person.dateOfBirth || !table)
    return { basisDate, band: null, rate: null, table: table?.label ?? null, age: null, reason: "Rate cannot be fixed", missing }

  const age = ageOn(person.dateOfBirth.slice(0, 10), basisDate)
  const ageBand: NmwBand =
    age >= table.topAge ? "21plus" : age >= 21 ? "21toTop" : age >= 18 ? "18to20" : "under18"
  const done = (band: NmwBand, reason: string): NmwBasis => ({
    basisDate,
    band,
    rate: table.rates[band] ?? null,
    table: table.label,
    age,
    reason,
    missing,
  })

  if (!person.isApprentice)
    return done(ageBand, `Aged ${age} on ${basisDate}: ${bandLabel(ageBand, table)} rate (${table.label})`)
  if (!person.apprenticeStartDate) {
    missing.push("apprenticeship start date")
    return { basisDate, band: null, rate: null, table: table.label, age, reason: "Apprentice: start date needed", missing }
  }
  const start = person.apprenticeStartDate.slice(0, 10)
  if (start > basisDate)
    return done(
      ageBand,
      `Aged ${age}; apprenticeship starts ${start}, after this period began (${basisDate}) — age rate until the next period`,
    )
  if (age < 19) return done("apprentice", `Apprentice aged ${age} (under 19) on ${basisDate}`)
  const firstYearEnds = addYearsIso(start, 1)
  if (basisDate < firstYearEnds)
    return done("apprentice", `Apprentice aged ${age}, in first 12 months (started ${start}, ends ${firstYearEnds})`)
  return done(ageBand, `Aged ${age}, past first apprenticeship year (ended ${firstYearEnds}): age rate`)
}

export type NmwResult = "PASS" | "BELOW_NMW" | "ZERO_HEADROOM" | "INSUFFICIENT_DATA"

export const NMW_RESULT_LABEL: Record<NmwResult, string> = {
  PASS: "Pass",
  BELOW_NMW: "Below NMW",
  ZERO_HEADROOM: "Zero headroom",
  INSUFFICIENT_DATA: "Insufficient data",
}

export type NmwWeekInput = {
  /** Hours of work that count for NMW (worked, confirmed). null = not known. */
  hours: number | null
  /** Pay for those hours before deductions. null = not known. */
  workedPay: number | null
  /** Deductions that reduce NMW pay (not tax/NI/pension). */
  reducingDeductions: number
  basis: NmwBasis
  /** Extra gaps found by the caller (e.g. hours not confirmed). */
  gaps: string[]
}

export type NmwWeekOutcome = {
  result: NmwResult
  rate: number | null
  hours: number | null
  nmwPay: number | null
  effectiveRate: number | null
  required: number | null
  shortfall: number
  headroomPerHour: number | null
  gaps: string[]
}

const r2 = (n: number) => Math.round(n * 100) / 100
const r4 = (n: number) => Math.round(n * 10000) / 10000

export function evaluateNmwWeek(input: NmwWeekInput): NmwWeekOutcome {
  const gaps = [...input.gaps, ...input.basis.missing.map((m) => `${m} not recorded`)]
  if (input.hours == null) gaps.push("hours worked not recorded")
  else if (input.hours <= 0) gaps.push("no worked hours in this period")
  if (input.workedPay == null) gaps.push("pay for hours worked not recorded")

  const nmwPay = input.workedPay == null ? null : r2(input.workedPay - input.reducingDeductions)
  const effectiveRate = nmwPay != null && input.hours ? r4(nmwPay / input.hours) : null
  const rate = input.basis.rate
  if (gaps.length || rate == null || nmwPay == null || !input.hours)
    return {
      result: "INSUFFICIENT_DATA",
      rate,
      hours: input.hours,
      nmwPay,
      effectiveRate,
      required: rate != null && input.hours ? r2(rate * input.hours) : null,
      shortfall: 0,
      headroomPerHour: effectiveRate != null && rate != null ? r4(effectiveRate - rate) : null,
      gaps,
    }

  const required = r2(rate * input.hours)
  const headroomPerHour = r4(effectiveRate! - rate)
  const short = r2(required - nmwPay)
  const result: NmwResult = short > 0.005 ? "BELOW_NMW" : headroomPerHour <= ZERO_HEADROOM_PER_HOUR ? "ZERO_HEADROOM" : "PASS"
  return {
    result,
    rate,
    hours: input.hours,
    nmwPay,
    effectiveRate,
    required,
    shortfall: result === "BELOW_NMW" ? short : 0,
    headroomPerHour,
    gaps: [],
  }
}

/** Exceptions raise HR actions; zero headroom is shown but is not an exception. */
export const isNmwException = (r: NmwResult) => r === "BELOW_NMW" || r === "INSUFFICIENT_DATA"

/* ---------- Building a week from the app's own wage records ---------- */

export type WageLineLite = { date: string; kind: string; paidMins: number; amount: number | null }

export function weekFromWageLines(lines: WageLineLite[]) {
  const worked = lines.filter((l) => l.kind === "worked")
  const hours = r2(worked.reduce((s, l) => s + l.paidMins, 0) / 60)
  const unpriced = worked.some((l) => l.amount == null)
  const workedPay = unpriced ? null : r2(worked.reduce((s, l) => s + (l.amount ?? 0), 0))
  const ssp = r2(lines.filter((l) => l.kind === "ssp").reduce((s, l) => s + (l.amount ?? 0), 0))
  const holiday = r2(lines.filter((l) => l.kind === "holiday").reduce((s, l) => s + (l.amount ?? 0), 0))
  const holidayHours = r2(lines.filter((l) => l.kind === "holiday").reduce((s, l) => s + l.paidMins, 0) / 60)
  const sspDays = lines.filter((l) => l.kind === "ssp").length
  return { hours, workedPay, ssp, holiday, holidayHours, sspDays, unpriced }
}

/* ---------- Payslips: deductions that reduce NMW pay ---------- */

export function payslipReducingDeductions(p: {
  totalDeductions: number | null
  tax: number | null
  employeeNi: number | null
  pension: number | null
}): number {
  if (p.totalDeductions == null) return 0
  return Math.max(0, r2(p.totalDeductions - (p.tax ?? 0) - (p.employeeNi ?? 0) - (p.pension ?? 0)))
}

/* ---------- Standing confirmations ---------- */

export type StandingKind = "contract" | "holidays"
export type StandingSide = "individual" | "hr"

export const STANDING_KIND_LABEL: Record<StandingKind, string> = {
  contract: "Contract received & correct",
  holidays: "Holidays correct and as expected",
}

export type TermsInput = {
  isApprentice: boolean
  apprenticeStartDate: string | null
  employmentType: string | null
  holidayAllowance: number | null
  payRates: { effectiveFrom: string; hourlyRate: number; contractedHours: number | null }[]
}

/** Canonical text of the terms each confirmation covers. Changing any of them invalidates it. */
export function termsFingerprint(kind: StandingKind, t: TermsInput): string {
  const rates = [...t.payRates]
    .map((r) => ({ f: r.effectiveFrom.slice(0, 10), r: Number(r.hourlyRate).toFixed(2), h: r.contractedHours == null ? null : Number(r.contractedHours) }))
    .sort((a, b) => a.f.localeCompare(b.f) || a.r.localeCompare(b.r))
  const hours = rates.map((r) => ({ f: r.f, h: r.h }))
  const body =
    kind === "contract"
      ? { k: kind, apprentice: t.isApprentice, start: t.apprenticeStartDate?.slice(0, 10) ?? null, type: t.employmentType ?? null, rates }
      : { k: kind, allowance: t.holidayAllowance ?? null, hours }
  return JSON.stringify(body)
}

export type StandingRow = {
  kind: StandingKind
  side: StandingSide
  fingerprint: string
  byName: string
  at: string
}

export type StandingSideState = {
  side: StandingSide
  state: "confirmed" | "reconfirm" | "outstanding" | "unable"
  byName: string | null
  at: string | null
  note: string | null
}

export function standingState(
  kind: StandingKind,
  side: StandingSide,
  current: string,
  rows: StandingRow[],
  individualUnable: string | null,
): StandingSideState {
  const mine = rows.filter((r) => r.kind === kind && r.side === side).sort((a, b) => b.at.localeCompare(a.at))
  const latest = mine[0]
  if (latest && latest.fingerprint === current)
    return { side, state: "confirmed", byName: latest.byName, at: latest.at, note: null }
  if (side === "individual" && individualUnable)
    return { side, state: "unable", byName: null, at: null, note: individualUnable }
  if (latest)
    return {
      side,
      state: "reconfirm",
      byName: latest.byName,
      at: latest.at,
      note: "Terms changed since the last confirmation — both sides must confirm again",
    }
  return { side, state: "outstanding", byName: null, at: null, note: null }
}

export type ConfirmViewer = { userId: string; isHr: boolean }
export type ConfirmSubject = { userId: string | null; loginActive: boolean }

/** Who may sign which side. Individual = own login only; HR side never by the subject themselves. */
export function decideStandingConfirm(
  viewer: ConfirmViewer,
  subject: ConfirmSubject,
  side: StandingSide,
  requestedDate?: string | null,
): { ok: true } | { ok: false; reason: string } {
  if (requestedDate) return { ok: false, reason: "Confirmations are dated when they are made and cannot be backdated." }
  if (side === "individual") {
    if (!subject.userId || subject.userId !== viewer.userId)
      return { ok: false, reason: "Only the person themselves can give this confirmation." }
    if (!subject.loginActive) return { ok: false, reason: "This login is not active." }
    return { ok: true }
  }
  if (!viewer.isHr) return { ok: false, reason: "Only HR can give the HR confirmation." }
  if (subject.userId && subject.userId === viewer.userId)
    return { ok: false, reason: "HR cannot confirm their own record — another HR lead must." }
  return { ok: true }
}

/* ---------- Extract helpers ---------- */

export function csvCell(v: unknown): string {
  if (v == null) return ""
  const s = String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n"
}

export function slug(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
}

/** Records that must be kept at least this long (HMRC NMW record-keeping). */
export const NMW_RETENTION_YEARS = 6
export const NMW_PROTECTED_TABLES = [
  "apprentice_payslips",
  "apprentice_wage_records",
  "apprentice_weekly_hours",
  "pay_week_confirmations",
  "payslip_confirmations",
  "standing_confirmations",
  "nmw_weekly_statements",
  "hr_audit_log",
] as const

/** A retention rule may not remove a protected record younger than 6 years. */
export function retentionViolations(
  policies: { table: string; keep: { months?: number; years?: number } | "until-expired" }[],
): string[] {
  const out: string[] = []
  for (const p of policies) {
    if (!(NMW_PROTECTED_TABLES as readonly string[]).includes(p.table)) continue
    const months = p.keep === "until-expired" ? 0 : (p.keep.months ?? 0) + (p.keep.years ?? 0) * 12
    if (months < NMW_RETENTION_YEARS * 12) out.push(`${p.table} would be kept under ${NMW_RETENTION_YEARS} years`)
  }
  return out
}
