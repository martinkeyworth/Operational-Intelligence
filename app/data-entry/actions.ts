"use server"

import { and, eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { weeklyTakings, barbers } from "@/lib/db/schema"
import { requireDataEntry } from "@/lib/access"
import { getBarberForUser } from "@/lib/team"
import { invalidateWeekAttestations } from "@/lib/takings-week"
import { canWriteTakingsFor } from "@/lib/takings-self-shared"
import { targetStatusesForWeek } from "@/lib/apprentice-target"

export async function saveWeeklyTakings(formData: FormData) {
  const user = await requireDataEntry()

  const barberId = Number(formData.get("barberId"))
  const weekEnding = String(formData.get("weekEnding"))
  const confirmedSiteId = Number(formData.get("siteId")) || 0
  const cash = Number(formData.get("cash") ?? 0) || 0
  const card = Number(formData.get("card") ?? 0) || 0
  // Apprentice weeks have no RTB: rent is never recorded, whatever the form sends.
  const rtbDue = (await targetStatusesForWeek(weekEnding)).get(barberId)?.kind !== "apprentice"
  const cashRent = rtbDue ? Number(formData.get("cashRent") ?? 0) || 0 : 0
  const cardRent = rtbDue ? Number(formData.get("cardRent") ?? 0) || 0 : 0
  const manager = String(formData.get("manager") ?? "").trim()
  const transferCompleted = formData.get("transferCompleted") === "on"
  const comments = String(formData.get("comments") ?? "").trim() || null

  if (!barberId || !weekEnding) throw new Error("Barber and week are required")

  // Ownership guard: a barber who can't view the dashboard may only submit
  // their own takings. Managers/dashboard users may submit on behalf of any
  // barber. This prevents a barber forging another barber's id in the form.
  {
    const ownBarber = user.canViewDashboard ? null : await getBarberForUser(user.id)
    const allowed = canWriteTakingsFor(
      { userId: user.id, canViewDashboard: !!user.canViewDashboard, ownBarberId: ownBarber?.id ?? null },
      barberId,
    )
    if (!allowed.ok) throw new Error(allowed.error)
  }

  // Resolve the barber's site for the denormalised siteId column. The barber
  // confirms their base/working location each week on submission — if it has
  // changed, update their base so future site KPIs roll up correctly.
  const [barber] = await db
    .select({ siteId: barbers.siteId })
    .from(barbers)
    .where(eq(barbers.id, barberId))
  if (!barber) throw new Error("Unknown barber")

  const siteId = confirmedSiteId || barber.siteId
  if (confirmedSiteId && confirmedSiteId !== barber.siteId) {
    await db
      .update(barbers)
      .set({ siteId: confirmedSiteId })
      .where(eq(barbers.id, barberId))
  }

  const total = cash + card

  const values = {
    siteId,
    total: String(total),
    cash: String(cash),
    card: String(card),
    cashRent: String(cashRent),
    cardRent: String(cardRent),
    manager,
    transferCompleted,
    comments,
  }

  // Upsert: one takings row per barber per week.
  const existing = await db
    .select({ id: weeklyTakings.id })
    .from(weeklyTakings)
    .where(
      and(
        eq(weeklyTakings.barberId, barberId),
        eq(weeklyTakings.weekEnding, weekEnding),
      ),
    )

  if (existing.length > 0) {
    await db
      .update(weeklyTakings)
      .set(values)
      .where(eq(weeklyTakings.id, existing[0].id))
  } else {
    await db.insert(weeklyTakings).values({ barberId, weekEnding, ...values })
  }
  // A manager's takings / site-week attestation no longer covers edited figures.
  await invalidateWeekAttestations(barberId, siteId, weekEnding, { id: user.id, name: user.name || user.email })

  // Takings feed almost every surface — the dashboard, each site detail page
  // (/sites/[id]), splits, a barber's My Work + Team Area, and the submission
  // reports. revalidatePath("/sites") does NOT cascade to /sites/[id], and the
  // list above kept drifting out of date, so revalidate the whole tree from the
  // root layout to guarantee every view reflects the new figures.
  revalidatePath("/", "layout")
}
