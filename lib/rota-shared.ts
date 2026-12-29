// Client-safe rota rules shared by the rota screens and server actions.

export type Shift = { start: string; end: string } | null
export type WeekPattern = Shift[]

export const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const

export const ROTA_NOTICE_DAYS = 7
export const MAX_SHIFT_MINUTES = 12 * 60

import { addDaysIso, dayOfWeek } from "@/lib/dates-shared"

export { addDaysIso, dayOfWeek, isIsoDate, weekDates, weekEndingFor } from "@/lib/dates-shared"

function toUtc(iso: string): Date {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`)
}

export function parseTime(value: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

export function shiftMinutes(shift: Shift): number {
  if (!shift) return 0
  const start = parseTime(shift.start)
  const end = parseTime(shift.end)
  if (start == null || end == null || end <= start) return 0
  return end - start
}

/** Unpaid break: under 6 hours = 30 minutes, 6 hours or more = 60 minutes. */
export function breakMinutes(minutes: number): number {
  if (minutes <= 0) return 0
  return minutes < 360 ? 30 : 60
}

export function paidMinutes(minutes: number): number {
  return Math.max(0, minutes - breakMinutes(minutes))
}

export function validateShift(start: string, end: string): string | null {
  const s = parseTime(start)
  const e = parseTime(end)
  if (s == null || e == null) return "Enter times as HH:MM."
  if (e <= s) return "The finish time must be after the start time."
  if (e - s > MAX_SHIFT_MINUTES) return "A shift can't be longer than 12 hours."
  return null
}

export function fmtMins(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m}m`
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

export function fmtShortDay(iso: string): string {
  return toUtc(iso).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
}
