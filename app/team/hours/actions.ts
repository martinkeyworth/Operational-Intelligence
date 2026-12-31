"use server"

import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { apprenticeWeeklyHours } from "@/lib/db/schema"
import { canManagePay, requireUser } from "@/lib/access"
import { londonToday } from "@/lib/pay-rates"
import {
  canRecordHoursFor,
  contractedHoursFor,
  getHoursPerson,
  getHoursRow,
  isEmployedOn,
  isUnder18,
  prefillFromRota,
} from "@/lib/hours"
import { calculateWageRecord } from "@/lib/wages"
import { dayOfWeek, isIsoDate, weekDates, weekEndingFor } from "@/lib/rota-shared"
import { isDayKind, summariseWeek, validateDay, type HoursDay } from "@/lib/hours-shared"
import { workingWeekStatus } from "@/lib/working-week-shared"

type Result = { ok: true } | { ok: false; error: string }

function str(fd: FormData, key: string): string {
  const v = fd.get(key)
  return typeof v === "string" ? v.trim() : ""
}

function int(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n) : Number.NaN
}

/**
 * Manager (or HR) saves or confirms an apprentice's hours for one week.
 * The rota snapshot is always taken from the server, never from the form.
 */
export async function saveWeeklyHours(formData: FormData): Promise<Result> {
  const user = await requireUser()
  const barberId = Number(str(formData, "barberId"))
  const person = Number.isInteger(barberId) ? await getHoursPerson(barberId) : null
  if (!person || !canRecordHoursFor(user, person))
    return { ok: false, error: "You can't record hours for this person." }

  const weekEnding = str(formData, "weekEnding")
  if (!isIsoDate(weekEnding) || dayOfWeek(weekEnding) !== 6)
    return { ok: false, error: "Choose a week ending on a Saturday." }
  const today = londonToday()
  if (weekEnding > weekEndingFor(today))
    return { ok: false, error: "You can't record hours for a future week." }

  const confirm = str(formData, "intent") === "confirm"

  const existing = await getHoursRow(barberId, weekEnding)
  if (existing?.status === "confirmed")
    return { ok: false, error: "This week is already confirmed. Ask HR to reopen it to make changes." }

  let submitted: unknown
  try {
    submitted = JSON.parse(str(formData, "days"))
  } catch {
    return { ok: false, error: "The hours couldn't be read. Refresh and try again." }
  }
  const dates = weekDates(weekEnding)
  if (!Array.isArray(submitted) || submitted.length !== 7)
    return { ok: false, error: "The hours couldn't be read. Refresh and try again." }

  const rota = await prefillFromRota(person, weekEnding)
  const days: HoursDay[] = []
  for (let i = 0; i < 7; i++) {
    const raw = submitted[i] as Record<string, unknown> | null
    const date = dates[i]
    if (!raw || raw.date !== date || !isDayKind(raw.kind))
      return { ok: false, error: "The hours couldn't be read. Refresh and try again." }

    const employed = isEmployedOn(person, date)
    const kind = employed ? raw.kind : "not-employed"
    if (employed && kind === "not-employed")
      return { ok: false, error: `${date}: they were employed on this day — choose another option.` }

    const worked = kind === "worked"
    const note = typeof raw.note === "string" && raw.note.trim() ? raw.note.trim() : null
    const day: HoursDay = {
      date,
      kind,
      start: worked && typeof raw.start === "string" ? raw.start : null,
      end: worked && typeof raw.end === "string" ? raw.end : null,
      breakMins: worked ? int(raw.breakMins) : 0,
      extraMins: worked ? int(raw.extraMins) : 0,
      note,
      rotaShift: rota[i].rotaShift,
      rotaPaidMins: rota[i].rotaPaidMins,
    }
    const err = validateDay(day)
    if (err) return { ok: false, error: `${date}: ${err}` }
    days.push(day)
  }

  if (confirm) {
    const working = workingWeekStatus(days, today)
    if (!working.complete) return { ok: false, error: working.message ?? "The working week isn't complete yet." }
  }

  const contractedHours = await contractedHoursFor(barberId, weekEnding)
  const summary = summariseWeek(days, { contractedHours, under18: isUnder18(person, weekEnding) })
  const noteText = str(formData, "note")
  if (noteText.length > 500) return { ok: false, error: "Keep the week note under 500 characters." }

  const now = new Date()
  const values = {
    days,
    workedMins: summary.workedMins,
    holidayMins: summary.holidayMins,
    paidMins: summary.paidMins,
    rotaPaidMins: summary.rotaPaidMins,
    contractedMins: summary.contractedMins,
    overtimeMins: summary.overtimeMins,
    note: noteText || null,
    recordedByUserId: user.id,
    recordedByName: user.name,
    updatedAt: now,
    status: confirm ? "confirmed" : "draft",
    confirmedAt: confirm ? now : null,
    confirmedByUserId: confirm ? user.id : null,
    confirmedByName: confirm ? user.name : null,
  }

  const [saved] = await db
    .insert(apprenticeWeeklyHours)
    .values({ barberId, weekEnding, ...values })
    .onConflictDoUpdate({
      target: [apprenticeWeeklyHours.barberId, apprenticeWeeklyHours.weekEnding],
      set: values,
    })
    .returning({ id: apprenticeWeeklyHours.id })

  if (confirm && saved) await calculateWageRecord(saved.id)

  revalidatePath("/team/hours")
  revalidatePath("/admin/wages")
  return { ok: true }
}

/** HR only: reopen a confirmed week so it can be corrected, with a reason. */
export async function reopenWeeklyHours(formData: FormData): Promise<Result> {
  const user = await requireUser()
  if (!canManagePay(user)) return { ok: false, error: "Only HR can reopen confirmed hours." }

  const id = Number(str(formData, "hoursId"))
  const reason = str(formData, "reason")
  if (reason.length < 5) return { ok: false, error: "Say why the hours are being reopened." }
  if (reason.length > 300) return { ok: false, error: "Keep the reason under 300 characters." }

  const [row] = await db.select().from(apprenticeWeeklyHours).where(eq(apprenticeWeeklyHours.id, id))
  if (!row || row.status !== "confirmed") return { ok: false, error: "That week isn't confirmed." }

  await db
    .update(apprenticeWeeklyHours)
    .set({
      status: "draft",
      reopenedAt: new Date(),
      reopenedByName: user.name,
      reopenReason: reason,
      updatedAt: new Date(),
    })
    .where(eq(apprenticeWeeklyHours.id, id))

  revalidatePath("/team/hours")
  revalidatePath("/admin/wages")
  return { ok: true }
}
