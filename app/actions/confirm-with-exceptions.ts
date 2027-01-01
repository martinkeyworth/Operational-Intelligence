"use server"

import { and, eq, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { getSiteHeadcount } from "@/lib/site-headcount"
import { siteConfirmations, sites, sublettingTakings, weeklyReports, weeklyTakings } from "@/lib/db/schema"
import { londonToday } from "@/lib/dates-shared"
import { getManagedSiteIds, requireSiteAccess } from "@/lib/access"
import { audit } from "@/lib/hr-audit"
import { buildAttestation } from "@/lib/confirmation-rules-shared"
import { checkSiteConfirmSubletting, sublettingEntryFor } from "@/lib/confirmation-rules-shared"
import { confirmationWriteBlock } from "@/lib/confirmation-store"
import { currentSiteWeekValues, recordAttestationAudited } from "@/lib/reattestation"
import { siteWeekKey } from "@/lib/reattestation-shared"
import { normalizeSiteName } from "@/lib/brands"
import {
  OVERRIDE_ATTESTATION_TEXT,
  OVERRIDE_ATTESTATION_VERSION,
  OVERRIDE_STATE_LABEL,
  overrideAuditRecord,
  parseExceptionsInput,
  planOverride,
} from "@/lib/confirm-exceptions-shared"
import { insertOverride, loadActiveOverride, overrideWriteBlock, siteManagerUserIds } from "@/lib/confirm-exceptions"

export type ConfirmWithExceptionsResult = { ok: true } | { ok: false; error: string }

/**
 * COO-only "Confirm with exceptions" for ANY site's weekly confirmation. The site
 * and week are those posted from the confirmation being overridden; nothing is
 * keyed to a particular site, manager or week.
 */
export async function confirmSiteWeekWithExceptions(formData: FormData): Promise<ConfirmWithExceptionsResult> {
  const siteId = Number(formData.get("siteId"))
  const weekEnding = String(formData.get("weekEnding") ?? "")
  if (!siteId || !/^\d{4}-\d{2}-\d{2}$/.test(weekEnding)) return { ok: false, error: "Missing site or week." }

  const user = await requireSiteAccess(siteId)

  const parsed = parseExceptionsInput(formData.get("exceptions"))
  if (!parsed.ok) return parsed
  const note = String(formData.get("note") ?? "").trim() || null

  const block = (await overrideWriteBlock()) ?? (await confirmationWriteBlock())
  if (block) return { ok: false, error: block }

  const [siteRow] = await db.select({ name: sites.name }).from(sites).where(eq(sites.id, siteId))
  if (!siteRow) return { ok: false, error: "Unknown site." }
  const siteName = normalizeSiteName(siteRow.name)

  const [[existing], [subRow], [tot], active, managerIds, managed, [report]] = await Promise.all([
    db
      .select({ id: siteConfirmations.id, confirmed: siteConfirmations.confirmed })
      .from(siteConfirmations)
      .where(and(eq(siteConfirmations.siteId, siteId), eq(siteConfirmations.weekEnding, weekEnding))),
    db
      .select({ amount: sublettingTakings.amount })
      .from(sublettingTakings)
      .where(and(eq(sublettingTakings.siteId, siteId), eq(sublettingTakings.weekEnding, weekEnding))),
    db
      .select({
        rows: sql<string>`count(*)`,
        pence: sql<string>`coalesce(round(sum(${weeklyTakings.cash} + ${weeklyTakings.card}) * 100), 0)`,
      })
      .from(weeklyTakings)
      .where(and(eq(weeklyTakings.siteId, siteId), eq(weeklyTakings.weekEnding, weekEnding))),
    loadActiveOverride(siteId, weekEnding),
    siteManagerUserIds(siteId),
    getManagedSiteIds(user),
    db
      .select({ reportSentAt: weeklyReports.reportSentAt })
      .from(weeklyReports)
      .where(eq(weeklyReports.weekEnding, weekEnding)),
  ])
  const sublet = checkSiteConfirmSubletting(siteRow.name, sublettingEntryFor(subRow ?? null))

  const plan = planOverride({
    access: {
      actorEmail: user.email,
      actorUserId: user.id,
      siteManagerUserIds: managerIds,
      actorManagesSite: managed.includes(siteId),
    },
    attestationTicked: formData.get("attested") === "on" || formData.get("attested") === "true",
    attestationVersion: String(formData.get("attestationVersion") ?? ""),
    figuresTotalPence: Number(tot?.pence ?? 0),
    exceptions: parsed.exceptions,
    socialActivityAttested: formData.get("socialAttested") === "on" || formData.get("socialAttested") === "true",
    note,
    facts: {
      confirmed: existing?.confirmed ?? false,
      hasActiveOverride: !!active,
      figuresPresent: Number(tot?.rows ?? 0) > 0,
      sublettingOk: sublet.ok,
      sublettingError: sublet.ok ? undefined : sublet.error,
      weekEnded: weekEnding < londonToday(),
      reportSent: !!report?.reportSentAt,
    },
  })
  if (!plan.ok) return plan

  const actor = { id: user.id, name: user.name || user.email, email: user.email }
  const record = await insertOverride({ siteId, weekEnding, actor, plan })

  const values = {
    confirmed: true,
    confirmedBy: actor.name,
    confirmedRole: "COO override",
    headcountConfirmed: await getSiteHeadcount(siteId),
    confirmedAt: new Date(),
  }
  if (existing) await db.update(siteConfirmations).set(values).where(eq(siteConfirmations.id, existing.id))
  else await db.insert(siteConfirmations).values({ siteId, weekEnding, ...values })

  // Attested values are covered like a standard confirmation: a later change to
  // the figures reopens the week. The stored text is the override statement,
  // never the standard "everything is true" statement.
  await recordAttestationAudited(
    {
      ...buildAttestation({
        scope: "site-confirmation",
        recordKey: siteWeekKey(siteId, weekEnding),
        period: weekEnding,
        attestedByUserId: user.id,
        attestedByName: actor.name,
        attestedAt: new Date().toISOString(),
        values: await currentSiteWeekValues(siteId, weekEnding),
      }),
      version: OVERRIDE_ATTESTATION_VERSION,
      text: OVERRIDE_ATTESTATION_TEXT,
    },
    { id: user.id, name: actor.name },
    null,
  )

  const rec = overrideAuditRecord({ ...record, siteName })
  await audit({ barberId: null, entity: rec.entity, entityId: rec.entityId, action: rec.action, summary: rec.summary, detail: rec.detail, actor: { id: user.id, name: actor.name } })

  revalidatePath("/")
  revalidatePath("/sites")
  revalidatePath(`/sites/${siteId}`)
  revalidatePath(`/my-site/${siteId}`)
  revalidatePath("/leadership/weekly")
  revalidatePath("/reports/submissions")
  revalidatePath("/governance")
  void OVERRIDE_STATE_LABEL
  return { ok: true }
}
