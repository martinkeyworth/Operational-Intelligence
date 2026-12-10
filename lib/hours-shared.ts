// Client-safe weekly-hours rules shared by the hours screen and server actions.
import { breakMinutes, shiftMinutes, validateShift, type Shift } from "@/lib/rota-shared"

export const DAY_KINDS = [
  { key: "worked", label: "Worked" },
  { key: "off", label: "Day off" },
  { key: "holiday", label: "Holiday (paid)" },
  { key: "sickness", label: "Sick" },
  { key: "absent", label: "Absent (unpaid)" },
  { key: "not-employed", label: "Not employed" },
] as const

export type DayKind = (typeof DAY_KINDS)[number]["key"]

export function isDayKind(value: unknown): value is DayKind {
  return DAY_KINDS.some((k) => k.key === value)
}

export function dayKindLabel(kind: DayKind): string {
  return DAY_KINDS.find((k) => k.key === kind)?.label ?? kind
}

export type HoursDay = {
  date: string
  kind: DayKind
  start: string | null
  end: string | null
  /** Unpaid break actually taken, in minutes. */
  breakMins: number
  /** Paid work on top of the shift (e.g. training, staying late), in minutes. */
  extraMins: number
  note: string | null
  /** What the rota said for this day, kept so differences stay visible. */
  rotaShift: Shift
  rotaPaidMins: number
}

export const MAX_BREAK_MINUTES = 180
export const MAX_EXTRA_MINUTES = 600
// Working-time limits for young workers (under 18).
export const YOUNG_WORKER_DAY_MINUTES = 8 * 60
export const YOUNG_WORKER_WEEK_MINUTES = 40 * 60

/** Paid minutes actually worked on a day (shift less break, plus extra work). */
export function workedMinutes(day: HoursDay): number {
  if (day.kind !== "worked" || !day.start || !day.end) return 0
  const shift = shiftMinutes({ start: day.start, end: day.end })
  return Math.max(0, shift - day.breakMins) + day.extraMins
}

/** Paid holiday is paid at the hours the rota had for that day. */
export function holidayMinutes(day: HoursDay): number {
  return day.kind === "holiday" ? day.rotaPaidMins : 0
}

export function dayPaidMinutes(day: HoursDay): number {
  return workedMinutes(day) + holidayMinutes(day)
}

export type HoursSummary = {
  workedMins: number
  holidayMins: number
  paidMins: number
  rotaPaidMins: number
  contractedMins: number | null
  overtimeMins: number
  warnings: string[]
}

export function summariseWeek(
  days: HoursDay[],
  opts: { contractedHours: number | null; under18: boolean },
): HoursSummary {
  const workedMins = days.reduce((s, d) => s + workedMinutes(d), 0)
  const holidayMins = days.reduce((s, d) => s + holidayMinutes(d), 0)
  const paidMins = workedMins + holidayMins
  const rotaPaidMins = days.reduce((s, d) => s + (d.kind === "not-employed" ? 0 : d.rotaPaidMins), 0)
  const contractedMins = opts.contractedHours == null ? null : Math.round(opts.contractedHours * 60)
  const overtimeMins = contractedMins == null ? 0 : Math.max(0, paidMins - contractedMins)

  const warnings: string[] = []
  for (const d of days) {
    if (d.kind !== "worked" || !d.start || !d.end) continue
    const shift = shiftMinutes({ start: d.start, end: d.end })
    const required = breakMinutes(shift)
    if (d.breakMins < required) warnings.push(`${d.date}: break of ${d.breakMins}m is under the ${required}m required.`)
    if (opts.under18 && workedMinutes(d) > YOUNG_WORKER_DAY_MINUTES)
      warnings.push(`${d.date}: over 8 hours worked by someone under 18.`)
  }
  if (opts.under18 && workedMins > YOUNG_WORKER_WEEK_MINUTES)
    warnings.push("Over 40 hours worked this week by someone under 18.")
  if (overtimeMins > 0) warnings.push("Paid hours are over the contracted hours (overtime).")

  return { workedMins, holidayMins, paidMins, rotaPaidMins, contractedMins, overtimeMins, warnings }
}

/** Strictly validate one submitted day. Returns an error message or null. */
export function validateDay(day: HoursDay): string | null {
  if (!Number.isInteger(day.breakMins) || day.breakMins < 0 || day.breakMins > MAX_BREAK_MINUTES)
    return `Break must be between 0 and ${MAX_BREAK_MINUTES} minutes.`
  if (!Number.isInteger(day.extraMins) || day.extraMins < 0 || day.extraMins > MAX_EXTRA_MINUTES)
    return `Extra work must be between 0 and ${MAX_EXTRA_MINUTES} minutes.`
  if (day.kind === "worked") {
    const err = validateShift(day.start ?? "", day.end ?? "")
    if (err) return err
    if (day.breakMins >= shiftMinutes({ start: day.start!, end: day.end! }))
      return "The break can't be as long as the shift."
  }
  if (day.note && day.note.length > 200) return "Keep notes under 200 characters."
  return null
}
