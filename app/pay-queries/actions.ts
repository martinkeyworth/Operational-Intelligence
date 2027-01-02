"use server"

import { revalidatePath } from "next/cache"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import { isCeoEmail } from "@/lib/access-types"
import { loadPayTimelines } from "@/lib/pay-oversight"
import { getConfirmStatus } from "@/lib/payslip-confirm"
import { periodLabel } from "@/lib/payslip-confirm-shared"
import { raisePayQuery, resolvePayQuery } from "@/lib/pay-query"
import { isIsoDate } from "@/lib/rota-shared"
import {
  canRaisePayQuery,
  validatePayQuery,
  validateResolution,
  type PayQuerySide,
  type PayQueryTarget,
} from "@/lib/pay-query-shared"

export type PayQueryFormState = { ok: boolean; message?: string; error?: string }

type Who = { personUserId: string | null; managerUserId: string | null; personName: string; target: PayQueryTarget }

/** Identity for the week/payslip comes from the server, never from the form. */
async function resolveWho(formData: FormData): Promise<Who | null> {
  const kind = String(formData.get("kind") ?? "")
  const barberId = Number(formData.get("barberId"))
  if (!Number.isInteger(barberId) || barberId <= 0) return null
  if (kind === "week") {
    const week = String(formData.get("week") ?? "")
    if (!isIsoDate(week)) return null
    const [t] = await loadPayTimelines([barberId])
    const w = t?.weeks.find((x) => x.weekEnding === week)
    if (!t || !w) return null
    return {
      personUserId: t.person.userId,
      managerUserId: w.managerUserId,
      personName: t.person.name,
      target: { kind: "week", barberId, weekEnding: week },
    }
  }
  if (kind === "payslip") {
    const payslipId = Number(formData.get("payslipId"))
    if (!Number.isInteger(payslipId) || payslipId <= 0) return null
    const res = await db.execute(sql`
      select p.id, p.barber_id, p.tax_year, p.tax_week, b.user_id, b.name
      from apprentice_payslips p join barbers b on b.id = p.barber_id
      where p.id = ${payslipId} and p.deleted_at is null`)
    const row = ((res as { rows?: Record<string, unknown>[] }).rows ?? (res as unknown as Record<string, unknown>[]))[0]
    if (!row || Number(row.barber_id) !== barberId) return null
    const status = await getConfirmStatus({ id: payslipId, barberId })
    const m = status?.manager
    const managerUserId = m?.state === "pending" ? m.confirmerUserId : m?.state === "confirmed" ? m.byUserId : null
    return {
      personUserId: row.user_id == null ? null : String(row.user_id),
      managerUserId: managerUserId ?? null,
      personName: String(row.name),
      target: {
        kind: "payslip",
        barberId,
        payslipId,
        periodLabel: periodLabel(row.tax_year == null ? null : String(row.tax_year), row.tax_week == null ? null : Number(row.tax_week)),
      },
    }
  }
  return null
}

function revalidateFor(target: PayQueryTarget) {
  const paths = ["/my-work", "/me", "/this-week", "/pay-oversight", "/governance", `/people/${target.barberId}`]
  paths.push(target.kind === "week" ? "/team/pay-confirm" : `/payslips/${target.payslipId}`)
  for (const p of paths) revalidatePath(p)
}

export async function raisePayQueryAction(_prev: PayQueryFormState, formData: FormData): Promise<PayQueryFormState> {
  const user = await requireUser()
  const side = String(formData.get("side") ?? "") as PayQuerySide
  if (side !== "manager" && side !== "leadership") return { ok: false, error: "Invalid request." }
  const who = await resolveWho(formData)
  if (!who) return { ok: false, error: "That pay could not be found." }
  const viewer = { userId: user.id, isCeo: isCeoEmail(user.email ?? ""), isHr: isHrUser(user) }
  const allowed = canRaisePayQuery(viewer, side, who, who.target.kind)
  if (!allowed.ok) return { ok: false, error: allowed.reason }
  const v = validatePayQuery({ reasonCode: String(formData.get("reasonCode") ?? ""), details: String(formData.get("details") ?? "") })
  if (!v.ok) return { ok: false, error: v.error }

  const res = await raisePayQuery({
    actor: { id: user.id, name: user.name },
    target: who.target,
    personName: who.personName,
    side,
    reasonCode: v.value.reasonCode,
    details: v.value.details,
  })
  if (!res.ok) return { ok: false, error: res.error }
  revalidateFor(who.target)
  return { ok: true, message: "Query sent to HR (Luke / Cosmin). The pay confirmation for this pay is unchanged." }
}

export async function resolvePayQueryAction(_prev: PayQueryFormState, formData: FormData): Promise<PayQueryFormState> {
  const user = await requireUser()
  if (!isHrUser(user)) return { ok: false, error: "Only HR can resolve a pay query." }
  const queryId = Number(formData.get("queryId"))
  if (!Number.isInteger(queryId) || queryId <= 0) return { ok: false, error: "Invalid request." }
  const v = validateResolution({ outcome: String(formData.get("outcome") ?? ""), note: String(formData.get("note") ?? "") })
  if (!v.ok) return { ok: false, error: v.error }
  const res = await resolvePayQuery({ actor: { id: user.id, name: user.name }, queryId, outcome: v.value.outcome, note: v.value.note })
  if (!res.ok) return { ok: false, error: res.error }
  revalidateFor(res.target)
  return { ok: true, message: "Query resolved." }
}
