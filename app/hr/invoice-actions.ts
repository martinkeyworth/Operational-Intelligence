"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { canManagePayslips } from "@/lib/access-rules"
import { audit } from "@/lib/hr-audit"
import { londonToday } from "@/lib/dates-shared"
import { fmtPence } from "@/lib/breach-shared"
import { hrWriteBlock } from "@/lib/hr-exception-breach"
import { retryTerminationInvoice } from "@/lib/breach-routes"
import { INVOICE_STATUS_LABEL, invoiceState, validateDebtUpdate, validateInvoicePayment, validateIssuerSettings } from "@/lib/termination-invoice-shared"
import { auditInvoiceOutcome, loadInvoices, recordInvoicePayment, saveIssuer, terminationInvoiceSchemaReady, updatePersonDebt } from "@/lib/termination-invoices"
import { releaseHeldTerminationInvoice } from "@/lib/termination-invoice-dispatch"

export type InvoiceActionState = { ok: boolean; error?: string; message?: string }
const fail = (error: string): InvoiceActionState => ({ ok: false, error })

async function hrGate() {
  const user = await requireUser()
  if (!canManagePayslips(user)) return { error: "Only HR (Martin, Cosmin, Luke) can manage invoices." } as const
  const blocked = await hrWriteBlock()
  if (blocked) return { error: blocked } as const
  if (!(await terminationInvoiceSchemaReady())) return { error: "The invoice tables have not been created yet." } as const
  return { user, actor: { id: user.id, name: user.name } } as const
}

export async function recordInvoicePaymentAction(_prev: InvoiceActionState, formData: FormData): Promise<InvoiceActionState> {
  const g = await hrGate()
  if ("error" in g) return fail(g.error ?? "Not allowed.")
  const invoiceId = Number(formData.get("invoiceId"))
  const [inv] = Number.isInteger(invoiceId) ? await loadInvoices({ invoiceId }) : []
  if (!inv) return fail("Invoice not found.")
  const today = londonToday()
  const v = validateInvoicePayment(
    { amount: formData.get("amount"), paidOn: formData.get("paidOn"), bankReference: formData.get("bankReference") },
    { balancePence: inv.balancePence, today },
  )
  if (!v.ok) return fail(v.error)
  let paymentId: number
  try {
    paymentId = await recordInvoicePayment(inv.id, v.value, g.actor)
  } catch (e) {
    const msg = e instanceof Error && /exceeds the invoice balance/.test(e.message) ? "That is more than the balance (another payment may have just been recorded)." : "Couldn't record the payment."
    return fail(msg)
  }
  const after = invoiceState(inv.totalPence, [...inv.payments, { amountPence: v.value.amountPence }], inv.dueDate, today)
  await audit({
    barberId: inv.barberId,
    entity: "termination-invoice",
    entityId: inv.id,
    action: "payment-recorded",
    summary: `Payment ${fmtPence(v.value.amountPence)} received ${v.value.paidOn} (ref ${v.value.bankReference}) against ${inv.number}. Balance ${fmtPence(after.balancePence)} — ${INVOICE_STATUS_LABEL[after.status]}.`,
    detail: { paymentId, number: inv.number, ...v.value, balancePence: after.balancePence, statusBefore: inv.status, statusAfter: after.status },
    actor: g.actor,
  })
  revalidatePath(`/people/${inv.barberId}`)
  revalidatePath("/my-work")
  return { ok: true, message: `Recorded. Balance ${fmtPence(after.balancePence)} — ${INVOICE_STATUS_LABEL[after.status]}.` }
}

export async function retryInvoiceAction(_prev: InvoiceActionState, formData: FormData): Promise<InvoiceActionState> {
  const g = await hrGate()
  if ("error" in g) return fail(g.error ?? "Not allowed.")
  const routeId = Number(formData.get("routeId"))
  const barberId = Number(formData.get("barberId"))
  const breachId = Number(formData.get("breachId"))
  if (![routeId, barberId, breachId].every(Number.isInteger)) return fail("Choose the termination.")
  const res = await retryTerminationInvoice(routeId, g.actor)
  if (res.kind === "none") return fail(res.reason)
  const note = await auditInvoiceOutcome(barberId, routeId, breachId, res, g.actor)
  revalidatePath(`/people/${barberId}`)
  return res.kind === "error" ? fail(res.error) : { ok: true, message: note.trim() }
}

export async function saveIssuerSettingsAction(_prev: InvoiceActionState, formData: FormData): Promise<InvoiceActionState> {
  const g = await hrGate()
  if ("error" in g) return fail(g.error ?? "Not allowed.")
  const raw: Record<string, unknown> = {}
  for (const [k, v] of formData.entries()) raw[k] = v
  const v = validateIssuerSettings(raw)
  if (!v.ok) return fail(v.error)
  const before = await saveIssuer(v.value, g.actor)
  const changed = Object.keys(v.value).filter((k) => (before as Record<string, unknown>)[k] !== (v.value as Record<string, unknown>)[k])
  await audit({
    barberId: null,
    entity: "invoice-issuer-settings",
    entityId: "1",
    action: "updated",
    summary: changed.length ? `Invoice company/bank settings updated: ${changed.join(", ")}.` : "Invoice settings saved (no changes).",
    detail: { changed },
    actor: g.actor,
  })
  revalidatePath("/admin/invoice-settings")
  return { ok: true, message: "Saved." }
}

export async function updatePersonDebtAction(_prev: InvoiceActionState, formData: FormData): Promise<InvoiceActionState> {
  const g = await hrGate()
  if ("error" in g) return fail(g.error ?? "Not allowed.")
  const debtId = Number(formData.get("debtId"))
  const barberId = Number(formData.get("barberId"))
  if (!Number.isInteger(debtId) || !Number.isInteger(barberId)) return fail("Choose the debt.")
  const v = validateDebtUpdate({ status: formData.get("status"), agencyName: formData.get("agencyName"), invoiceDates: formData.get("invoiceDates"), hrNote: formData.get("hrNote") })
  if (!v.ok) return fail(v.error)
  const before = await updatePersonDebt(debtId, barberId, v.value, g.actor)
  if (!before) return fail("That debt is not on this person's record.")
  await audit({
    barberId,
    entity: "person-debt",
    entityId: debtId,
    action: "updated",
    summary: `Debt record updated by HR (status ${v.value.status}${v.value.agencyName ? `, agency ${v.value.agencyName}` : ""}${v.value.invoiceDates ? `, invoice dates ${v.value.invoiceDates}` : ""}).`,
    detail: { before: { status: before.status, agencyName: before.agencyName, invoiceDates: before.invoiceDates, hrNote: before.hrNote }, after: v.value },
    actor: g.actor,
  })
  revalidatePath(`/people/${barberId}`)
  return { ok: true, message: "Saved." }
}

export async function releaseHeldInvoiceAction(_prev: InvoiceActionState, formData: FormData): Promise<InvoiceActionState> {
  const g = await hrGate()
  if ("error" in g) return fail(g.error ?? "Not allowed.")
  const invoiceId = Number(formData.get("invoiceId"))
  const [inv] = Number.isInteger(invoiceId) ? await loadInvoices({ invoiceId }) : []
  if (!inv) return fail("Invoice not found.")
  const res = await releaseHeldTerminationInvoice({
    invoiceId: inv.id,
    actor: { id: g.user.id, name: g.user.name, email: g.user.email ?? null },
  })
  if (!res.ok) return fail(res.error)
  await audit({
    barberId: inv.barberId,
    entity: "termination-invoice",
    entityId: inv.id,
    action: "dispatch-released",
    summary: `Held invoice ${inv.number} released by ${g.user.name}. ${res.result.log.note ?? ""}`,
    detail: { number: inv.number, decision: res.result.decision, dispatchedTo: res.result.log.dispatchedTo, dispatchedAt: res.result.log.dispatchedAt },
    actor: g.actor,
  })
  revalidatePath(`/people/${inv.barberId}`)
  revalidatePath("/my-work")
  return { ok: true, message: `Released. ${res.result.log.note ?? ""}` }
}
