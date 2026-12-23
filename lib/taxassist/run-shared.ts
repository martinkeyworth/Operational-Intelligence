// Stage 15: weekly TaxAssist payroll requirement for EMPLOYED staff.
// Pure rules only (no DB, no email). Shared by the loader, both stores, the
// cron step, the HR screen and tests/taxassist.test.ts.
//
// PAY WEEK: the app's existing convention (lib/rota-shared weekEndingFor):
// Sunday -> Saturday, keyed by the Saturday "week ending". The Saturday 00:00
// UTC run generates the FOLLOWING week: the Sunday after that Saturday to the
// Saturday after that.
//
// SAME-DAY PRECEDENCE (each date is counted under exactly one heading):
//   1. not employed that day (before start / after leaving / not employed)
//   2. sickness (Recorded/Approved sickness covering the date)
//   3. approved holiday
//   4. rostered work (rota pattern, or a one-off rota change for that date)
//   5. off (not rostered)
// So a holiday booked on a sick day is NOT paid as holiday as well as SSP, and
// neither is ever also paid as worked hours.
import { createHash } from "node:crypto"
import { addDaysIso, weekEndingFor } from "@/lib/rota-shared"
import { averageWeeklyEarnings, priceSspWeek, sspRuleInForce, type SspRule, type SspRuleRow } from "@/lib/ssp-shared"
import { holidayHourlyRate, holidayLineAmount, type PaidWeek } from "@/lib/holiday-shared"
import { minimumInForce, type MinimumRateRow } from "@/lib/wages-shared"
import { bandFor } from "@/lib/pay-shared"
import { recognisedHolidayOn } from "@/lib/confirmation-rules-shared"

export const TAXASSIST_RECIPIENT = "payroll.oldham@taxassist.co.uk"
/** Future production switch. Stage 15 never sends, whatever this says. */
export const TAXASSIST_SEND_FLAG = "TAXASSIST_SEND_ENABLED"
export const TAXASSIST_CRON_SCHEDULE = "0 0 * * 6"
export const AUDIT_ENTITY = "taxassist-run"
export const OVERRIDE_MIN_CHARS = 15
export const NOTES_MIN_CHARS = 5

const r2 = (n: number) => Math.round(n * 100) / 100
const r4 = (n: number) => Math.round(n * 10000) / 10000

// ---------------------------------------------------------------------------
// Pay week + schedule
// ---------------------------------------------------------------------------

export type PayWeek = { weekStart: string; weekEnd: string; dates: string[] }

export function payWeekEnding(weekEnd: string): PayWeek {
  const weekStart = addDaysIso(weekEnd, -6)
  return { weekStart, weekEnd, dates: Array.from({ length: 7 }, (_, i) => addDaysIso(weekStart, i)) }
}

/** The pay week AFTER the one containing `now` (UK calendar date). */
export function followingPayWeek(now: Date): PayWeek {
  const todayUk = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now)
  return payWeekEnding(addDaysIso(weekEndingFor(todayUk), 7))
}

/** True only for the Saturday 00:xx UK slot (GMT or BST; Martin, 23 Dec 2026). */
export function isScheduledSlot(now: Date): boolean {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now)
  const weekday = parts.find((p) => p.type === "weekday")?.value
  const hour = Number(parts.find((p) => p.type === "hour")?.value)
  return weekday === "Sat" && hour === 0
}

// ---------------------------------------------------------------------------
// Inputs (built read-only from live data by lib/taxassist/inputs.ts)
// ---------------------------------------------------------------------------

export type EmploymentValue = "employed" | "self-employed" | "sublet" | null
export type PayBasisValue = { kind: "hourly"; rate: number } | { kind: "profit-split"; pct: number } | null
export type Dated<T> = { value: T; effectiveFrom: string }

export type PersonInput = {
  barberId: number
  name: string
  siteName: string | null
  active: boolean
  isApprentice: boolean
  apprenticeStartDate: string | null
  dateOfBirth: string | null
  leavingDate: string | null
  employment: Dated<EmploymentValue>[]
  payBasis: Dated<PayBasisValue>[]
  /** HR "Hourly Pay" rows (barber_pay_rates), oldest first. */
  payRates: { hourlyRate: number; contractedHours: number | null; effectiveFrom: string }[]
  /** Paid rota minutes per date of the week; null = no rota in force that date. */
  rotaMins: Record<string, number | null>
  holidays: { leaveId: number; start: string; end: string; status: string }[]
  sickness: { leaveId: number; start: string; end: string; confirmed: boolean }[]
  /** Weekly gross before this week, newest first (SSP average weekly earnings). */
  grossNewestFirst: number[]
  /** Worked pay/hours before this week, newest first (holiday pay rate). */
  workedNewestFirst: PaidWeek[]
}

export type RunInputs = {
  week: PayWeek
  people: PersonInput[]
  sspRules: SspRuleRow[]
  minimumRates: MinimumRateRow[]
}

export type Adjustment = { barberId: number; amount: number; reason: string; addedBy: string }

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

export type DayCategory = "not-employed" | "sick" | "holiday" | "worked" | "off" | "unknown"

export type DayRow = {
  date: string
  rotaHours: number | null
  category: DayCategory
  workedHours: number
  holidayHours: number
  sspQualifying: boolean
  pay: number
  note: string | null
}

export type Line = {
  barberId: number
  payrollRef: string
  name: string
  siteName: string | null
  employedDays: number
  hourlyRate: number | null
  rateSource: "hourly-pay" | "people-history" | "none"
  contractedHours: number | null
  rotaHours: number
  workedHours: number
  workedPay: number
  holidayHours: number
  holidayPay: number
  sickDays: number
  sspDays: number
  ssp: number
  adjustments: number
  gross: number
  days: DayRow[]
  notes: string[]
}

export type ExceptionSeverity = "material" | "warning"
export type RunException = {
  code: string
  severity: ExceptionSeverity
  barberId: number | null
  name: string | null
  message: string
}
export type Exclusion = { barberId: number; name: string; reason: string }

export type Totals = {
  employees: number
  workedHours: number
  workedPay: number
  holidayHours: number
  holidayPay: number
  sickDays: number
  ssp: number
  adjustments: number
  gross: number
}

export type Snapshot = {
  weekStart: string
  weekEnd: string
  lines: Line[]
  exclusions: Exclusion[]
  exceptions: RunException[]
  adjustments: Adjustment[]
  totals: Totals
  sspRule: { effectiveFrom: string; weeklyRate: number; awePercent: number; aweWeeks: number } | null
  headcount: { considered: number; included: number; excluded: number }
}

// ---------------------------------------------------------------------------
// Employment classification
// ---------------------------------------------------------------------------

function asOf<T>(rows: Dated<T>[], date: string): Dated<T> | null {
  let best: Dated<T> | null = null
  for (const r of rows) if (r.effectiveFrom <= date && (!best || r.effectiveFrom >= best.effectiveFrom)) best = r
  return best
}

export type DayEmployment = "employed" | "self-employed" | "unknown"

export function employmentOn(p: PersonInput, date: string): DayEmployment {
  if (p.leavingDate && date > p.leavingDate) return "unknown"
  const e = asOf(p.employment, date)?.value ?? null
  if (e === "employed") return "employed"
  // Sublet holders are never on payroll: same not-employed treatment as self-employed.
  if (e === "self-employed" || e === "sublet") return "self-employed"
  if (asOf(p.payBasis, date)?.value?.kind === "profit-split") return "self-employed"
  return "unknown"
}

function rateOn(p: PersonInput, date: string): { rate: number | null; contracted: number | null; source: Line["rateSource"] } {
  let best: PersonInput["payRates"][number] | null = null
  for (const r of p.payRates) if (r.effectiveFrom <= date && (!best || r.effectiveFrom >= best.effectiveFrom)) best = r
  if (best && best.hourlyRate > 0) return { rate: best.hourlyRate, contracted: best.contractedHours, source: "hourly-pay" }
  const basis = asOf(p.payBasis, date)?.value
  if (basis?.kind === "hourly" && basis.rate > 0)
    return { rate: basis.rate, contracted: best?.contractedHours ?? null, source: "people-history" }
  return { rate: null, contracted: best?.contractedHours ?? null, source: "none" }
}

const covers = (start: string, end: string, date: string) => start <= date && date <= end

// ---------------------------------------------------------------------------
// Build the run snapshot
// ---------------------------------------------------------------------------

export function buildSnapshot(inputs: RunInputs, adjustments: Adjustment[] = []): Snapshot {
  const { week } = inputs
  const lines: Line[] = []
  const exclusions: Exclusion[] = []
  const exceptions: RunException[] = []
  const ex = (p: PersonInput | null, code: string, severity: ExceptionSeverity, message: string) =>
    exceptions.push({ code, severity, barberId: p?.barberId ?? null, name: p?.name ?? null, message })

  const seen = new Set<number>()
  for (const p of inputs.people) {
    if (seen.has(p.barberId)) {
      ex(p, "duplicate-person", "material", `${p.name} appears twice in the inputs; only the first is used.`)
      continue
    }
    seen.add(p.barberId)

    const status = week.dates.map((d) => employmentOn(p, d))
    const employedDates = week.dates.filter((_, i) => status[i] === "employed")
    if (!employedDates.length) {
      const reason = status.includes("self-employed")
        ? "Self-employed / profit split (chair rent): paid through the profit split, not payroll."
        : !p.active
          ? "Not active in the app (left or suspended) and no employment this week."
          : "Employment status not recorded for this week."
      exclusions.push({ barberId: p.barberId, name: p.name, reason })
      if (p.active && !status.includes("self-employed"))
        ex(p, "employment-unknown", "material", `${p.name}: employment type Assumed — not evidenced for this week, so not treated as employed and left off the draft. HR to set Employed / Self-employed on the person record (People → ${p.name} → Employment type).`)
      continue
    }
    if (!p.active)
      ex(p, "inactive-but-employed", "material", `${p.name} is inactive in the app but People history says employed this week.`)
    if (p.leavingDate && p.leavingDate >= week.weekStart && p.leavingDate < week.weekEnd)
      ex(p, "leaving-in-week", "warning", `${p.name} leaves on ${p.leavingDate}: only days up to then are included. Final pay and holiday balance are not calculated here.`)

    const line = buildLine(p, inputs, ex)
    lines.push(line)
  }

  // Apply HR adjustments (each one is a recorded edit; a new version is created).
  for (const a of adjustments) {
    const line = lines.find((l) => l.barberId === a.barberId)
    if (!line) {
      ex(null, "adjustment-orphan", "material", `Adjustment of £${a.amount.toFixed(2)} for person ${a.barberId} has no matching included employee.`)
      continue
    }
    line.adjustments = r2(line.adjustments + a.amount)
    line.gross = r2(line.workedPay + line.holidayPay + line.ssp + line.adjustments)
    line.notes.push(`Adjustment £${a.amount.toFixed(2)} by ${a.addedBy}: ${a.reason}`)
  }

  const firstSick = lines.flatMap((l) => l.days.filter((d) => d.category === "sick").map((d) => d.date)).sort()[0]
  const rule = sspRuleInForce(inputs.sspRules, firstSick ?? week.weekStart)

  return {
    weekStart: week.weekStart,
    weekEnd: week.weekEnd,
    lines,
    exclusions,
    exceptions,
    adjustments,
    totals: totalsOf(lines),
    sspRule: rule
      ? { effectiveFrom: rule.effectiveFrom, weeklyRate: rule.weeklyRate, awePercent: rule.awePercent, aweWeeks: rule.aweWeeks }
      : null,
    headcount: { considered: seen.size, included: lines.length, excluded: exclusions.length },
  }
}

function buildLine(
  p: PersonInput,
  inputs: RunInputs,
  ex: (p: PersonInput | null, code: string, severity: ExceptionSeverity, message: string) => void,
): Line {
  const { week } = inputs
  const notes: string[] = []
  const firstEmployed = week.dates.find((d) => employmentOn(p, d) === "employed")!
  const firstRate = rateOn(p, firstEmployed)

  if (firstRate.rate == null) ex(p, "missing-rate", "material", `${p.name}: no hourly rate in force (Hourly Pay or People history).`)
  else if (firstRate.source === "people-history")
    ex(p, "rate-from-history", "warning", `${p.name}: rate £${firstRate.rate.toFixed(2)} taken from People history; no Hourly Pay row in force.`)
  if (firstRate.contracted == null) ex(p, "missing-contracted-hours", "material", `${p.name}: contracted weekly hours not recorded in Hourly Pay.`)

  // Minimum-wage band check, using the existing band rules and HR-set table.
  if (firstRate.rate != null) {
    const band = bandFor(
      { dateOfBirth: p.dateOfBirth, isApprentice: p.isApprentice, apprenticeStartDate: p.apprenticeStartDate },
      firstEmployed,
    )
    if (!band.band) ex(p, "min-wage-unchecked", "warning", `${p.name}: minimum wage not checked (${band.missing ?? band.reason}).`)
    else {
      const min = minimumInForce(inputs.minimumRates, band.band, firstEmployed)
      if (min == null) ex(p, "min-wage-unchecked", "warning", `${p.name}: no minimum-wage rate set for band ${band.band}.`)
      else if (firstRate.rate < min)
        ex(p, "below-minimum-wage", "material", `${p.name}: £${firstRate.rate.toFixed(2)}/h is below the ${band.band} minimum £${min.toFixed(2)}/h.`)
    }
  }

  const days: DayRow[] = []
  for (const date of week.dates) {
    const rotaMins = p.rotaMins[date]
    const rotaHours = rotaMins == null ? null : r4(rotaMins / 60)
    const base: DayRow = { date, rotaHours, category: "off", workedHours: 0, holidayHours: 0, sspQualifying: false, pay: 0, note: null }

    if (employmentOn(p, date) !== "employed") {
      days.push({ ...base, category: "not-employed", note: "Not employed on this date" })
      continue
    }
    const sick = p.sickness.find((s) => covers(s.start, s.end, date))
    const holiday = p.holidays.find((h) => h.status === "Approved" && covers(h.start, h.end, date))
    const pending = p.holidays.find((h) => h.status === "Pending" && covers(h.start, h.end, date))
    const recognised = recognisedHolidayOn(date)

    if (sick) {
      if (holiday)
        ex(p, "overlap-holiday-sickness", "warning", `${p.name} ${date}: holiday and sickness both recorded. Counted once, as sickness. HR to cancel or move the holiday.`)
      if (rotaHours == null)
        ex(p, "sick-no-rota", "material", `${p.name} ${date}: off sick but no rota in force, so it can't be judged a qualifying day.`)
      days.push({ ...base, category: "sick", sspQualifying: (rotaHours ?? 0) > 0, note: rotaHours ? "Sick on a rostered day" : "Sick on a non-rostered day (not qualifying)" })
      continue
    }
    if (holiday) {
      if (rotaHours == null) {
        ex(p, "holiday-no-rota", "material", `${p.name} ${date}: approved holiday but no rota in force, so holiday hours are unknown.`)
        days.push({ ...base, category: "unknown", note: "Holiday hours unknown (no rota)" })
      } else
        days.push({ ...base, category: "holiday", holidayHours: rotaHours, note: rotaHours ? null : "Holiday on a non-rostered day: no hours" })
      continue
    }
    if (rotaHours == null) {
      ex(p, "missing-rota", "material", `${p.name} ${date}: no rota in force for this date.`)
      days.push({ ...base, category: "unknown", note: "No rota" })
      continue
    }
    if (pending && rotaHours > 0)
      ex(p, "pending-holiday", "warning", `${p.name} ${date}: holiday request still pending; counted as rostered work until approved.`)
    if (recognised && rotaHours > 0)
      ex(p, "rostered-recognised-holiday", "material", `${p.name} ${date} (${recognised}): rostered on a recognised holiday. HR to confirm whether it is worked, paid holiday or unpaid.`)
    days.push({ ...base, category: rotaHours > 0 ? "worked" : "off", workedHours: rotaHours })
  }

  // Worked pay at the rate in force on each day.
  for (const d of days) {
    if (d.category !== "worked") continue
    const rate = rateOn(p, d.date).rate
    d.pay = rate == null ? 0 : r2(d.workedHours * rate)
  }

  // Holiday pay: existing average-hourly rule (falls back to the rate in force).
  const holidayHours = r4(days.reduce((s, d) => s + d.holidayHours, 0))
  let holidayPay = 0
  if (holidayHours > 0) {
    const hr = holidayHourlyRate({ weeksNewestFirst: p.workedNewestFirst, hourlyRate: firstRate.rate })
    const amount = holidayLineAmount(holidayHours, hr)
    if (amount == null) ex(p, "holiday-unpriced", "material", `${p.name}: ${holidayHours}h holiday can't be priced (${hr.note}).`)
    else {
      holidayPay = amount
      notes.push(`Holiday paid at £${hr.hourlyRate!.toFixed(4)}/h (${hr.basis === "average-hourly" ? `average over ${hr.weeksUsed} paid week(s)` : "hourly rate in force"}).`)
      const perDay = days.filter((d) => d.holidayHours > 0)
      let left = amount
      perDay.forEach((d, i) => {
        d.pay = i === perDay.length - 1 ? r2(left) : r2(d.holidayHours * hr.hourlyRate!)
        left = r2(left - d.pay)
      })
    }
  }

  // SSP: existing pricing (rule, AWE, qualifying days) from ssp-shared.
  const sickDays = days.filter((d) => d.category === "sick")
  let ssp = 0
  let sspDays = 0
  if (sickDays.length) {
    const rule: SspRule | null = sspRuleInForce(inputs.sspRules, sickDays[0].date)
    const awe = rule ? averageWeeklyEarnings(p.grossNewestFirst, rule.aweWeeks) : null
    const qualifyingDaysPerWeek = days.filter((d) => (d.rotaHours ?? 0) > 0).length
    const chainStartedEarlier = p.sickness.some((s) => s.start < week.weekStart && s.end >= addDaysIso(week.weekStart, -56))
    const results = priceSspWeek({
      days: sickDays.map((d) => ({
        date: d.date,
        qualifying: d.sspQualifying,
        confirmed: p.sickness.find((s) => covers(s.start, s.end, d.date))?.confirmed ?? false,
      })),
      rule,
      awe,
      qualifyingDaysPerWeek,
      priorQualifyingInPiw: 0,
      priorPaidDays: 0,
    })
    for (const r of results) {
      const d = days.find((x) => x.date === r.date)!
      d.pay = r2(r.amount)
      if (r.status === "ssp") sspDays++
      else d.note = `SSP not paid: ${r.status}`
      ssp += r.amount
      if (r.status === "no-rule") ex(p, "ssp-no-rule", "material", `${p.name} ${r.date}: no SSP rate set for this date.`)
      if (r.status === "no-earnings") ex(p, "ssp-no-earnings", "material", `${p.name} ${r.date}: no earnings history to work out SSP eligibility.`)
      if (r.status === "unconfirmed") ex(p, "sickness-unconfirmed", "material", `${p.name} ${r.date}: sickness not confirmed by the manager, so SSP is £0 until confirmed.`)
    }
    if (chainStartedEarlier)
      ex(p, "ssp-chain-earlier", "warning", `${p.name}: sickness links to an earlier period; waiting days and the 28-week limit were not re-checked against earlier SSP.`)
    if (rule) notes.push(`SSP rule from ${rule.effectiveFrom}: £${rule.weeklyRate.toFixed(2)}/wk or ${rule.awePercent}% of AWE.`)
  }

  const rotaHours = r4(days.reduce((s, d) => s + (d.category === "not-employed" ? 0 : (d.rotaHours ?? 0)), 0))
  const workedHours = r4(days.reduce((s, d) => s + d.workedHours, 0))
  const workedPay = r2(days.filter((d) => d.category === "worked").reduce((s, d) => s + d.pay, 0))
  ssp = r2(ssp)

  if (firstRate.contracted != null && Math.abs(rotaHours - firstRate.contracted) > 0.01)
    notes.push(`Rostered ${rotaHours}h vs contracted ${firstRate.contracted}h.`)

  return {
    barberId: p.barberId,
    payrollRef: `B-${p.barberId}`,
    name: p.name,
    siteName: p.siteName,
    employedDays: days.filter((d) => d.category !== "not-employed").length,
    hourlyRate: firstRate.rate,
    rateSource: firstRate.source,
    contractedHours: firstRate.contracted,
    rotaHours,
    workedHours,
    workedPay,
    holidayHours,
    holidayPay: r2(holidayPay),
    sickDays: sickDays.length,
    sspDays,
    ssp,
    adjustments: 0,
    gross: r2(workedPay + holidayPay + ssp),
    days,
    notes,
  }
}

export function totalsOf(lines: Line[]): Totals {
  const sum = (f: (l: Line) => number, dp: (n: number) => number = r2) => dp(lines.reduce((s, l) => s + f(l), 0))
  return {
    employees: lines.length,
    workedHours: sum((l) => l.workedHours, r4),
    workedPay: sum((l) => l.workedPay),
    holidayHours: sum((l) => l.holidayHours, r4),
    holidayPay: sum((l) => l.holidayPay),
    sickDays: sum((l) => l.sickDays, (n) => n),
    ssp: sum((l) => l.ssp),
    adjustments: sum((l) => l.adjustments),
    gross: sum((l) => l.gross),
  }
}

// ---------------------------------------------------------------------------
// Reconciliation (shown before approval)
// ---------------------------------------------------------------------------

export type CheckStatus = "pass" | "warn" | "fail"
export type Check = { key: string; label: string; status: CheckStatus; detail: string }

export function reconcile(s: Snapshot): Check[] {
  const checks: Check[] = []
  const add = (key: string, label: string, status: CheckStatus, detail: string) => checks.push({ key, label, status, detail })
  const t = totalsOf(s.lines)

  const hc = s.headcount
  add(
    "headcount",
    "Headcount: considered = included + excluded",
    hc.considered === hc.included + hc.excluded && hc.included === s.lines.length && hc.excluded === s.exclusions.length ? "pass" : "fail",
    `${hc.considered} considered, ${hc.included} included, ${hc.excluded} excluded`,
  )

  const ids = s.lines.map((l) => l.barberId)
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i)
  const both = s.lines.filter((l) => s.exclusions.some((e) => e.barberId === l.barberId))
  add("duplicates", "No duplicate or double-listed employees", dupes.length || both.length ? "fail" : "pass",
    dupes.length || both.length ? `Duplicated: ${[...dupes, ...both.map((b) => b.barberId)].join(", ")}` : "Each person appears once")

  const footBad = s.lines.filter((l) => Math.abs(l.workedPay + l.holidayPay + l.ssp + l.adjustments - l.gross) > 0.005)
  add("line-crossfoot", "Each line: worked + holiday + SSP + adjustments = gross", footBad.length ? "fail" : "pass",
    footBad.length ? `Doesn't add up: ${footBad.map((l) => l.name).join(", ")}` : `${s.lines.length} line(s) add up`)

  const keys: (keyof Totals)[] = ["workedHours", "workedPay", "holidayHours", "holidayPay", "sickDays", "ssp", "adjustments", "gross"]
  const totalBad = keys.filter((k) => Math.abs(Number(t[k]) - Number(s.totals[k])) > 0.005)
  const grossFromParts = r2(t.workedPay + t.holidayPay + t.ssp + t.adjustments)
  add("totals-crossfoot", "Lines cross-foot to run totals", totalBad.length || Math.abs(grossFromParts - s.totals.gross) > 0.005 ? "fail" : "pass",
    totalBad.length ? `Mismatch in ${totalBad.join(", ")}` : `Gross £${s.totals.gross.toFixed(2)} = sum of ${s.lines.length} line(s)`)

  const dayBad = s.lines.filter((l) => l.days.some((d) => [d.workedHours > 0, d.holidayHours > 0, d.category === "sick"].filter(Boolean).length > 1))
  add("no-double-count", "No date counted twice (worked / holiday / sick)", dayBad.length ? "fail" : "pass",
    dayBad.length ? dayBad.map((l) => l.name).join(", ") : "Each date counted under one heading")

  const rotaBad = s.lines.filter((l) => {
    const accounted = l.days.reduce((x, d) => x + d.workedHours + d.holidayHours + (d.category === "sick" ? (d.rotaHours ?? 0) : 0), 0)
    const unknown = l.days.filter((d) => d.category === "unknown").reduce((x, d) => x + (d.rotaHours ?? 0), 0)
    return Math.abs(accounted + unknown - l.rotaHours) > 0.01
  })
  add("rota-vs-paid", "Rota hours = worked + holiday + sick hours", rotaBad.length ? "fail" : "pass",
    rotaBad.length ? rotaBad.map((l) => l.name).join(", ") : "Every rostered hour is accounted for once")

  const contractDiff = s.lines.filter((l) => l.contractedHours != null && Math.abs(l.rotaHours - l.contractedHours) > 0.01)
  add("vs-contracted", "Worked + holiday + sick vs contracted hours", contractDiff.length ? "warn" : "pass",
    contractDiff.length ? contractDiff.map((l) => `${l.name}: rota ${l.rotaHours}h vs contracted ${l.contractedHours}h`).join("; ") : "Matches contracted hours")

  const missing = s.exceptions.filter((e) => e.code.startsWith("missing-") || e.code.endsWith("-no-rota") || e.code === "employment-unknown")
  add("missing-data", "No missing rates, rota or employment data", missing.length ? "fail" : "pass",
    missing.length ? `${missing.length} missing item(s)` : "All required data present")

  const material = s.exceptions.filter((e) => e.severity === "material").length
  const warnings = s.exceptions.length - material
  add("exceptions", "No unresolved material exceptions", material ? "fail" : warnings ? "warn" : "pass",
    `${material} material, ${warnings} warning(s)`)

  return checks
}

// ---------------------------------------------------------------------------
// Runs, versions, approval
// ---------------------------------------------------------------------------

export type RunStatus = "pending_hr" | "changes_requested" | "rejected" | "approved" | "superseded" | "sent"
export const STATUS_LABEL: Record<RunStatus, string> = {
  pending_hr: "Draft · pending HR review",
  changes_requested: "Changes requested",
  rejected: "Rejected",
  approved: "Approved",
  superseded: "Superseded",
  sent: "Sent",
}
export type Trigger = "scheduled" | "manual" | "regenerate" | "edit"
export type Actor = { id: string | null; name: string }
export type Viewer = Actor & { isHr: boolean }

export type Decision = {
  kind: "approved" | "rejected" | "changes_requested"
  by: Actor
  at: string
  notes: string
  override: { reason: string; materialExceptions: number; failedChecks: number } | null
}

export type Run = {
  weekStart: string
  weekEnd: string
  version: number
  idempotencyKey: string
  status: RunStatus
  trigger: Trigger
  snapshot: Snapshot
  contentHash: string
  createdAt: string
  createdBy: Actor
  decision: Decision | null
  supersededByVersion: number | null
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`
  if (v && typeof v === "object")
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`
  return JSON.stringify(v)
}

export function contentHashOf(s: Snapshot): string {
  return createHash("sha256").update(stable(s)).digest("hex")
}

export const runKey = (weekEnd: string, version: number) => `taxassist:${weekEnd}:v${version}`

export type GenerateMode = "scheduled" | "generate" | "regenerate"
export type GenerationPlan =
  | { action: "reuse"; run: Run; reason: string }
  | { action: "create"; run: Run; supersede: number[] }
  | { action: "blocked"; reason: string }

/**
 * Idempotent generation. Scheduled runs (and retries) never create a second
 * version for a week. "Generate now" reuses the latest version when nothing
 * changed. "Regenerate" always creates a new version needing fresh approval.
 */
export function planGeneration(args: {
  existing: Run[]
  snapshot: Snapshot
  mode: GenerateMode
  actor: Actor
  now: Date
  trigger?: Trigger
}): GenerationPlan {
  const { snapshot, mode } = args
  const week = args.existing.filter((r) => r.weekEnd === snapshot.weekEnd).sort((a, b) => a.version - b.version)
  const latest = week.at(-1) ?? null
  const hash = contentHashOf(snapshot)

  if (week.some((r) => r.status === "sent")) return { action: "blocked", reason: "This week has already been sent. Corrections must be agreed with TaxAssist directly." }
  if (mode === "scheduled" && latest) return { action: "reuse", run: latest, reason: `Week ${snapshot.weekEnd} already has version ${latest.version}; scheduled run not repeated.` }
  if (mode === "generate" && latest && latest.contentHash === hash && latest.status !== "rejected" && latest.status !== "superseded")
    return { action: "reuse", run: latest, reason: `Nothing changed since version ${latest.version}.` }

  const version = (latest?.version ?? 0) + 1
  const run: Run = {
    weekStart: snapshot.weekStart,
    weekEnd: snapshot.weekEnd,
    version,
    idempotencyKey: runKey(snapshot.weekEnd, version),
    status: "pending_hr",
    trigger: args.trigger ?? (mode === "scheduled" ? "scheduled" : mode === "regenerate" ? "regenerate" : "manual"),
    snapshot,
    contentHash: hash,
    createdAt: args.now.toISOString(),
    createdBy: args.actor,
    decision: null,
    supersededByVersion: null,
  }
  const supersede = week.filter((r) => r.status === "pending_hr" || r.status === "changes_requested" || r.status === "approved").map((r) => r.version)
  return { action: "create", run, supersede }
}

/** Supersede only flips status: an approved snapshot is never altered. */
export function supersede(run: Run, byVersion: number): Run {
  return { ...run, status: "superseded", supersededByVersion: byVersion }
}

export function approvalBlock(run: Run, viewer: Viewer, opts: { expectedHash: string; overrideReason?: string | null }): string | null {
  if (!viewer.isHr) return "Only HR (Martin, Cosmin or Luke) can approve a TaxAssist run."
  if (run.status !== "pending_hr") return `Version ${run.version} is ${STATUS_LABEL[run.status].toLowerCase()}; only a version pending HR review can be approved.`
  if (opts.expectedHash !== run.contentHash || contentHashOf(run.snapshot) !== run.contentHash)
    return "This version has changed since you opened it. Reload and review the current version."
  const material = run.snapshot.exceptions.filter((e) => e.severity === "material").length
  const failed = reconcile(run.snapshot).filter((c) => c.status === "fail").length
  if (material || failed) {
    const reason = opts.overrideReason?.trim() ?? ""
    if (!reason) return `${material} material exception(s) and ${failed} failed check(s) remain. Resolve them, or approve with an HR override and a reason.`
    if (reason.length < OVERRIDE_MIN_CHARS) return `Override reason must be at least ${OVERRIDE_MIN_CHARS} characters.`
  }
  return null
}

export function approve(run: Run, viewer: Viewer, opts: { expectedHash: string; notes: string; overrideReason?: string | null; now: Date }): Run {
  const block = approvalBlock(run, viewer, opts)
  if (block) throw new Error(block)
  const material = run.snapshot.exceptions.filter((e) => e.severity === "material").length
  const failed = reconcile(run.snapshot).filter((c) => c.status === "fail").length
  const reason = opts.overrideReason?.trim()
  return {
    ...run,
    status: "approved",
    decision: {
      kind: "approved",
      by: { id: viewer.id, name: viewer.name },
      at: opts.now.toISOString(),
      notes: opts.notes.trim(),
      override: (material || failed) && reason ? { reason, materialExceptions: material, failedChecks: failed } : null,
    },
  }
}

export function decideBlock(run: Run, viewer: Viewer, notes: string): string | null {
  if (!viewer.isHr) return "Only HR can reject or request changes."
  if (run.status !== "pending_hr") return `Version ${run.version} is not pending HR review.`
  if (notes.trim().length < NOTES_MIN_CHARS) return `Add a note of at least ${NOTES_MIN_CHARS} characters explaining why.`
  return null
}

export function decide(run: Run, viewer: Viewer, kind: "rejected" | "changes_requested", notes: string, now: Date): Run {
  const block = decideBlock(run, viewer, notes)
  if (block) throw new Error(block)
  return { ...run, status: kind, decision: { kind, by: { id: viewer.id, name: viewer.name }, at: now.toISOString(), notes: notes.trim(), override: null } }
}

export function adjustmentBlock(viewer: Viewer, a: { barberId: number; amount: number; reason: string }, snapshot: Snapshot): string | null {
  if (!viewer.isHr) return "Only HR can add adjustments."
  if (!Number.isFinite(a.amount) || a.amount === 0 || Math.abs(a.amount) > 5000) return "Amount must be non-zero and no more than £5,000 either way."
  if (a.reason.trim().length < NOTES_MIN_CHARS) return "Give a reason for the adjustment."
  if (!snapshot.lines.some((l) => l.barberId === a.barberId)) return "That person isn't an included employee in this run."
  return null
}

// ---------------------------------------------------------------------------
// Sending: OFF in Stage 15, always
// ---------------------------------------------------------------------------

export type SendEnv = { vercelEnv: string | undefined; sendFlag: string | undefined }
export type SendDecision = { allowed: false; reason: string; stage: "role" | "status" | "hash" | "preview" | "flag" | "not-built" }

/**
 * Stage 15 never sends. Every path returns allowed:false with the first
 * reason that applies, so the UI can show exactly why and the attempt can be
 * audited as a blocked send.
 */
export function sendDecision(run: Run, viewer: Viewer, env: SendEnv): SendDecision {
  if (!viewer.isHr) return { allowed: false, stage: "role", reason: "Only HR can send to TaxAssist." }
  if (run.status !== "approved") return { allowed: false, stage: "status", reason: `Sending is OFF until HR approves this version (now: ${STATUS_LABEL[run.status]}).` }
  if (contentHashOf(run.snapshot) !== run.contentHash) return { allowed: false, stage: "hash", reason: "Snapshot no longer matches the approved version." }
  if (env.vercelEnv !== "production") return { allowed: false, stage: "preview", reason: "Sending is OFF in preview: this is a dry run. Nothing is sent." }
  if (env.sendFlag !== "1") return { allowed: false, stage: "flag", reason: `Sending is OFF (${TAXASSIST_SEND_FLAG} not enabled).` }
  return { allowed: false, stage: "not-built", reason: "Sending to TaxAssist is not enabled in this release." }
}

// ---------------------------------------------------------------------------
// Email draft (what WOULD be sent). Minimal data: no NI, bank, DOB or reasons.
// ---------------------------------------------------------------------------

const money = (n: number) => n.toFixed(2)
const hrs = (n: number) => (Math.round(n * 100) / 100).toString()

export function fmtWeekRange(weekStart: string, weekEnd: string): string {
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  const f = (iso: string) => {
    const d = new Date(`${iso}T12:00:00Z`)
    return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
  }
  return `${f(weekStart)} to ${f(weekEnd)}`
}

export const CSV_HEADER = [
  "payroll_ref",
  "employee",
  "employed_days",
  "worked_hours",
  "worked_pay",
  "holiday_hours",
  "holiday_pay",
  "sick_days",
  "ssp",
  "adjustments",
  "gross_requirement",
  "notes",
]

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

export function emailDraft(run: Run): { to: string; subject: string; text: string; attachmentName: string; csv: string } {
  const s = run.snapshot
  const rows = s.lines.map((l) => [
    l.payrollRef, l.name, String(l.employedDays), hrs(l.workedHours), money(l.workedPay), hrs(l.holidayHours), money(l.holidayPay),
    String(l.sickDays), money(l.ssp), money(l.adjustments), money(l.gross),
    l.notes.filter((n) => n.startsWith("Adjustment") || n.startsWith("Rostered")).join(" | "),
  ])
  const t = s.totals
  rows.push(["TOTAL", `${t.employees} employee(s)`, "", hrs(t.workedHours), money(t.workedPay), hrs(t.holidayHours), money(t.holidayPay), String(t.sickDays), money(t.ssp), money(t.adjustments), money(t.gross), ""])
  const csv = [CSV_HEADER, ...rows].map((r) => r.map(csvCell).join(",")).join("\n")
  const range = fmtWeekRange(s.weekStart, s.weekEnd)
  const subject = `Less Than Zero Barbers: payroll requirement, ${range} (v${run.version})`
  const text = [
    "Hello TaxAssist Oldham payroll team,",
    "",
    `Please find attached the payroll requirement for employed staff for the week ${range}.`,
    "",
    `Employees: ${t.employees}`,
    `Worked: ${hrs(t.workedHours)}h, £${money(t.workedPay)}`,
    `Holiday: ${hrs(t.holidayHours)}h, £${money(t.holidayPay)}`,
    `SSP: ${t.sickDays} day(s), £${money(t.ssp)}`,
    `Adjustments: £${money(t.adjustments)}`,
    `Gross requirement: £${money(t.gross)}`,
    "",
    "Self-employed (profit split) barbers are not included.",
    `Approved by ${run.decision?.kind === "approved" ? run.decision.by.name : "(not yet approved)"} for Less Than Zero Barbers HR. Version ${run.version}, reference ${run.idempotencyKey}.`,
    "",
    "Kind regards,",
    "Less Than Zero Barbers HR",
  ].join("\n")
  return { to: TAXASSIST_RECIPIENT, subject, text, attachmentName: `ltz-payroll-${s.weekEnd}-v${run.version}.csv`, csv }
}

// ---------------------------------------------------------------------------
// Audit entries (written to hr_audit_log in production, sandbox in preview)
// ---------------------------------------------------------------------------

export type AuditAction =
  | "generated"
  | "generate-reused"
  | "regenerated"
  | "edited"
  | "superseded"
  | "approved"
  | "approved-with-override"
  | "rejected"
  | "changes-requested"
  | "send-blocked"
  | "approve-blocked"

export type AuditRecord = {
  entity: typeof AUDIT_ENTITY
  entityId: string
  action: AuditAction
  summary: string
  actor: Actor
  at: string
  detail: {
    weekStart: string
    weekEnd: string
    version: number
    status: RunStatus
    trigger: Trigger
    recipient: string
    contentHash: string
    totals: Totals
    [k: string]: unknown
  }
}

export function auditFor(action: AuditAction, run: Run, actor: Actor, now: Date, summary: string, extra: Record<string, unknown> = {}): AuditRecord {
  return {
    entity: AUDIT_ENTITY,
    entityId: run.idempotencyKey,
    action,
    summary,
    actor,
    at: now.toISOString(),
    detail: {
      weekStart: run.weekStart,
      weekEnd: run.weekEnd,
      version: run.version,
      status: run.status,
      trigger: run.trigger,
      recipient: TAXASSIST_RECIPIENT,
      contentHash: run.contentHash,
      totals: run.snapshot.totals,
      ...extra,
    },
  }
}
