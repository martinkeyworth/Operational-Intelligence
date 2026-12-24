"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { ensureBarberForUser } from "@/lib/team"
import {
  addTakingsLineEntry,
  deleteTakingsLineEntry,
  isSiteWeekConfirmed,
} from "@/lib/daily-takings"
import { todayIso, weekEndingFor } from "@/lib/format"
import { takingsDateEditable } from "@/lib/takings-self-shared"
import { afterDailyEdit, dailySnapshot, lineDateFor } from "@/lib/takings-week"

/**
 * A barber may add/remove cuts for ANY day of the CURRENT week, up to today,
 * for as long as the manager hasn't yet confirmed (signed off) the site's week.
 * This lets someone back-fill a day they forgot without ever rewriting a future
 * day or an already signed-off week. Throws with a clear message otherwise.
 */
async function assertEditable(date: string, siteId: number) {
  const today = todayIso()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid date.")
  const dateWeekEnding = weekEndingFor(date)
  const check = takingsDateEditable({
    date,
    today,
    currentWeekEnding: weekEndingFor(today),
    dateWeekEnding,
    dateWeekConfirmed: await isSiteWeekConfirmed(siteId, dateWeekEnding),
  })
  if (!check.ok) throw new Error(check.error)
}

async function currentBarber() {
  const user = await requireUser()
  const barber = await ensureBarberForUser({
    id: user.id,
    name: user.name,
    email: user.email,
  })
  return { user, barber }
}

function revalidateTakings(siteId: number) {
  revalidatePath("/today")
  revalidatePath("/data-entry")
  revalidatePath(`/my-site/${siteId}`)
  revalidatePath(`/sites/${siteId}`)
}

/**
 * Add one line to today's takings. `kind` = cut (default, amount + cash/card),
 * no_show (auto-charged to card, awaits manager sign-off) or tip (100% barber).
 */
export async function addTakingsLine(formData: FormData) {
  const { user, barber } = await currentBarber()

  const rawDate = String(formData.get("date") ?? "").trim()
  const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayIso()
  await assertEditable(date, barber.siteId)

  const amount = Math.max(0, Number(formData.get("amount")) || 0)
  const method = String(formData.get("method") ?? "cash") === "card" ? "card" : "cash"
  const rawKind = String(formData.get("kind") ?? "cut")
  const kind =
    rawKind === "no_show" || rawKind === "tip" || rawKind === "retail"
      ? rawKind
      : "cut"
  if (amount <= 0) return { ok: false as const, error: "Enter an amount." }

  const before = await dailySnapshot(barber.id, date)
  const added = await addTakingsLineEntry({
    barberId: barber.id,
    siteId: barber.siteId,
    date,
    amount,
    method,
    kind,
    enteredByUserId: user.id,
  })
  await afterDailyEdit({
    barberId: barber.id,
    siteId: barber.siteId,
    weekEnding: weekEndingFor(date),
    date,
    before,
    actor: { id: user.id, name: user.name || user.email },
  })

  revalidateTakings(barber.siteId)
  // The new line's id lets a completed cut start the content flow ("Add a photo of this cut").
  const lineId = added && "id" in added && typeof added.id === "number" ? added.id : null
  return { ok: true as const, lineId, kind }
}

/** Remove a line (own entries only) — current week, before the manager signs
 *  off. */
export async function deleteTakingsLine(formData: FormData) {
  const { user, barber } = await currentBarber()
  const id = Number(formData.get("id"))
  if (!Number.isFinite(id)) return { ok: false as const }

  // The line's own date (not the posted one) decides the lock, so a locked
  // line can never be removed by posting a different date.
  const lineDate = await lineDateFor(id, barber.id)
  if (!lineDate) return { ok: false as const }
  await assertEditable(lineDate, barber.siteId)

  const before = await dailySnapshot(barber.id, lineDate)
  const removed = await deleteTakingsLineEntry({
    id,
    barberId: barber.id,
    siteId: barber.siteId,
  })
  if (removed) {
    await afterDailyEdit({
      barberId: barber.id,
      siteId: barber.siteId,
      weekEnding: weekEndingFor(removed.date),
      date: removed.date,
      before,
      actor: { id: user.id, name: user.name || user.email },
    })
  }

  revalidateTakings(barber.siteId)
  return { ok: true as const }
}
