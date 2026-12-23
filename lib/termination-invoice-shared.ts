// Termination invoice (Martin, 23 Dec 2026): when a self-employed termination
// completes, the app raises an invoice from the statement of monies outstanding.
// Pure rules only. Money is integer pence. Nothing here sends or emails anything.

import { addDays, type ChargeResult, type PackAmounts, type RouteKind } from "@/lib/breach-routes-shared"
import { fmtPence } from "@/lib/breach-shared"
import type { Person, RoutedItem, RoutingDirectory } from "@/lib/routing/routing-shared"

export const INVOICE_DUE_DAYS = 7
export const INVOICE_NO_SEND = "The app does not send or email this invoice. HR give it to the person themselves."
export const INVOICE_ESCALATION_COPY = "Unpaid after the due date: escalated to Cosmin (COO). Never Martin."
export const INVOICE_SETTINGS_PATH = "/admin/invoice-settings"

export const formatInvoiceNumber = (n: number) => `LTZ-INV-${String(n).padStart(5, "0")}`
/** Next number from the durable counter: always last + 1, so there are no gaps and no reuse. */
export function allocateInvoiceNumber(lastNumber: number): { seq: number; number: string } {
  if (!Number.isInteger(lastNumber) || lastNumber < 0) throw new Error("Invoice counter is corrupt")
  const seq = lastNumber + 1
  return { seq, number: formatInvoiceNumber(seq) }
}

/** Numbers in use must be exactly 1..n. Returns the first problem, or null. */
export function invoiceNumberingProblem(seqs: readonly number[]): string | null {
  const sorted = [...seqs].sort((a, b) => a - b)
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i] === sorted[i - 1]) return `Invoice number ${formatInvoiceNumber(sorted[i])} is used twice`
    if (sorted[i] !== i + 1) return `Invoice number ${formatInvoiceNumber(i + 1)} is missing`
  }
  return null
}

export const paymentReferenceCopy = (number: string) => `Use your invoice number (${number}) as the payment reference.`

// ---- Lines from the termination statement ----------------------------------------

export type InvoiceLine = { label: string; pence: number; basis?: string }

export type InvoiceDraft = {
  invoiceDate: string
  dueDate: string
  lines: InvoiceLine[]
  totalPence: number
}

/**
 * The invoice for a completed termination. Employed terminations go the final
 * pay / P45 route and never get an invoice. Lines mirror the statement of monies
 * outstanding exactly, so the invoice total is the statement's balance.
 */
export function buildTerminationInvoice(i: {
  route: RouteKind
  terminationDate: string | null
  amounts: PackAmounts
  charge: Pick<ChargeResult, "basis" | "label">
}): { kind: "invoice"; draft: InvoiceDraft } | { kind: "none"; reason: string } {
  if (i.route !== "termination-self-employed") return { kind: "none", reason: "Only self-employed terminations are invoiced; employed terminations use final pay and the P45 route." }
  if (!i.terminationDate) return { kind: "none", reason: "No termination date: record the person's termination clause or notice period first." }
  const a = i.amounts
  const lines: InvoiceLine[] = [
    { label: `Fees owed (${a.relatesTo === "rtb" ? "RTB / house rent" : "pay"}) — ${a.periodLabel}${a.weekEnding ? `, week ending ${a.weekEnding}` : ""}`, pence: a.amountOwingPence },
  ]
  if (a.chargePence > 0)
    lines.push({
      label: `Late charge / interest — ${a.chargeLabel}`,
      pence: a.chargePence,
      basis: i.charge.basis === "contract" ? "Person's own recorded contract terms" : "App default (no contract late-charge terms recorded)",
    })
  if (a.paidPence > 0) lines.push({ label: "Less: already paid towards this breach", pence: -a.paidPence })
  const totalPence = lines.reduce((n, l) => n + l.pence, 0)
  if (totalPence <= 0) return { kind: "none", reason: "Nothing is outstanding on the statement, so no invoice is due." }
  return { kind: "invoice", draft: { invoiceDate: i.terminationDate, dueDate: addDays(i.terminationDate, INVOICE_DUE_DAYS), lines, totalPence } }
}

// ---- Payments and status ---------------------------------------------------------

export type InvoiceStatus = "issued" | "part-paid" | "paid"
export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = { issued: "Issued", "part-paid": "Part-paid", paid: "Paid" }

export type InvoicePayment = { id: number; amountPence: number; paidOn: string; bankReference: string; recordedByName: string; recordedAt: string }

export function invoiceState(totalPence: number, payments: readonly Pick<InvoicePayment, "amountPence">[], dueDate: string, today: string) {
  const paidPence = payments.reduce((n, p) => n + p.amountPence, 0)
  const balancePence = Math.max(0, totalPence - paidPence)
  const status: InvoiceStatus = balancePence === 0 ? "paid" : paidPence > 0 ? "part-paid" : "issued"
  return { paidPence, balancePence, status, overdue: balancePence > 0 && today > dueDate, daysOverdue: balancePence > 0 && today > dueDate ? daysBetweenIso(dueDate, today) : 0 }
}

const daysBetweenIso = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)

export function validateInvoicePayment(
  raw: { amount: unknown; paidOn: unknown; bankReference: unknown },
  ctx: { balancePence: number; today: string },
): { ok: true; value: { amountPence: number; paidOn: string; bankReference: string } } | { ok: false; error: string } {
  if (ctx.balancePence <= 0) return { ok: false, error: "This invoice is already paid in full." }
  const amount = Number(typeof raw.amount === "string" ? raw.amount.trim() : raw.amount)
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Enter the amount received in pounds." }
  const amountPence = Math.round(amount * 100)
  if (Math.abs(amount * 100 - amountPence) > 1e-6) return { ok: false, error: "Enter the amount to the penny (e.g. 120.50)." }
  if (amountPence > ctx.balancePence) return { ok: false, error: `That is more than the balance of ${fmtPence(ctx.balancePence)}.` }
  const paidOn = typeof raw.paidOn === "string" ? raw.paidOn.trim() : ""
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || Number.isNaN(Date.parse(paidOn))) return { ok: false, error: "Enter the date the payment arrived." }
  if (paidOn > ctx.today) return { ok: false, error: "The payment date can't be in the future." }
  const bankReference = typeof raw.bankReference === "string" ? raw.bankReference.trim() : ""
  if (bankReference.length < 2 || bankReference.length > 80) return { ok: false, error: "Enter the bank reference shown on the statement (2–80 characters)." }
  return { ok: true, value: { amountPence, paidOn, bankReference } }
}

// ---- Issuer (company + bank) settings --------------------------------------------

export type IssuerSettings = {
  companyName: string | null
  address: string | null
  companyNumber: string | null
  vatNumber: string | null
  contactEmail: string | null
  bankName: string | null
  accountName: string | null
  sortCode: string | null
  accountNumber: string | null
  updatedByName: string | null
  updatedAt: string | null
}

export const EMPTY_ISSUER: IssuerSettings = {
  companyName: null,
  address: null,
  companyNumber: null,
  vatNumber: null,
  contactEmail: null,
  bankName: null,
  accountName: null,
  sortCode: null,
  accountNumber: null,
  updatedByName: null,
  updatedAt: null,
}

export const ISSUER_FIELDS: { key: Exclude<keyof IssuerSettings, "updatedByName" | "updatedAt">; label: string; group: "company" | "bank"; max: number; multiline?: boolean }[] = [
  { key: "companyName", label: "Issuing company name", group: "company", max: 120 },
  { key: "address", label: "Registered address", group: "company", max: 400, multiline: true },
  { key: "companyNumber", label: "Company number", group: "company", max: 20 },
  { key: "vatNumber", label: "VAT number (if registered)", group: "company", max: 20 },
  { key: "contactEmail", label: "Contact email for invoices", group: "company", max: 120 },
  { key: "bankName", label: "Bank name", group: "bank", max: 80 },
  { key: "accountName", label: "Account name", group: "bank", max: 120 },
  { key: "sortCode", label: "Sort code", group: "bank", max: 8 },
  { key: "accountNumber", label: "Account number", group: "bank", max: 8 },
]

export const BANK_DETAILS_MISSING = "Bank details to be completed in settings by HR — do not pay until they are shown here."

export function bankDetailsComplete(s: IssuerSettings): boolean {
  return Boolean(s.accountName && s.sortCode && s.accountNumber)
}

export function issuerGaps(s: IssuerSettings): string[] {
  const gaps: string[] = []
  if (!s.companyName) gaps.push("Issuing company name")
  if (!s.address) gaps.push("Registered address")
  if (!bankDetailsComplete(s)) gaps.push("Bank details (account name, sort code, account number)")
  return gaps
}

export function validateIssuerSettings(raw: Record<string, unknown>): { ok: true; value: Omit<IssuerSettings, "updatedByName" | "updatedAt"> } | { ok: false; error: string } {
  const out: Record<string, string | null> = {}
  for (const f of ISSUER_FIELDS) {
    const v = typeof raw[f.key] === "string" ? (raw[f.key] as string).trim() : ""
    if (v.length > f.max) return { ok: false, error: `${f.label} is too long (max ${f.max}).` }
    out[f.key] = v || null
  }
  if (out.sortCode) {
    const digits = out.sortCode.replace(/[\s-]/g, "")
    if (!/^\d{6}$/.test(digits)) return { ok: false, error: "Sort code must be 6 digits (e.g. 12-34-56)." }
    out.sortCode = `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`
  }
  if (out.accountNumber && !/^\d{8}$/.test(out.accountNumber)) return { ok: false, error: "Account number must be 8 digits." }
  if (out.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.contactEmail)) return { ok: false, error: "Enter a valid contact email." }
  return { ok: true, value: out as Omit<IssuerSettings, "updatedByName" | "updatedAt"> }
}

// ---- Invoice document ------------------------------------------------------------

export type InvoiceView = {
  id: number
  number: string
  breachId: number
  breachRef: string
  routeId: number
  barberId: number
  personName: string
  invoiceDate: string
  dueDate: string
  lines: InvoiceLine[]
  totalPence: number
  payments: InvoicePayment[]
  paidPence: number
  balancePence: number
  status: InvoiceStatus
  overdue: boolean
  daysOverdue: number
  createdByName: string
  createdAt: string
}

export type DocLine = { text: string; bold?: boolean; size?: number; gapBefore?: number }

/** The invoice as printable lines (used by the PDF and the in-app view). */
export function invoiceDocument(inv: InvoiceView, issuer: IssuerSettings, personAddress: string | null): DocLine[] {
  const company = issuer.companyName ?? "[Issuing company name — to be completed in settings]"
  const out: DocLine[] = [
    { text: "INVOICE", bold: true, size: 18 },
    { text: company, bold: true, gapBefore: 8 },
    ...(issuer.address ?? "[Registered address — to be completed in settings]").split(/\r?\n/).map((t) => ({ text: t })),
  ]
  if (issuer.companyNumber) out.push({ text: `Company number: ${issuer.companyNumber}` })
  if (issuer.vatNumber) out.push({ text: `VAT number: ${issuer.vatNumber}` })
  if (issuer.contactEmail) out.push({ text: `Email: ${issuer.contactEmail}` })
  out.push(
    { text: `Invoice number: ${inv.number}`, bold: true, gapBefore: 10 },
    { text: `Invoice date: ${inv.invoiceDate} (termination date)` },
    { text: `Due date: ${inv.dueDate} (${INVOICE_DUE_DAYS} days after the invoice date)` },
    { text: `Breach / termination reference: ${inv.breachRef}` },
    { text: "Bill to", bold: true, gapBefore: 10 },
    { text: inv.personName },
    ...(personAddress ? personAddress.split(/\r?\n/).map((t) => ({ text: t })) : [{ text: "[Address not recorded in the app]" }]),
    { text: "Items (from the termination statement of monies outstanding)", bold: true, gapBefore: 10 },
  )
  for (const l of inv.lines) {
    out.push({ text: `${l.label}: ${fmtPence(l.pence)}` })
    if (l.basis) out.push({ text: `   Basis: ${l.basis}`, size: 9 })
  }
  out.push({ text: `Total due: ${fmtPence(inv.totalPence)}`, bold: true, gapBefore: 4 })
  if (inv.paidPence > 0) out.push({ text: `Paid so far: ${fmtPence(inv.paidPence)}` }, { text: `Balance: ${fmtPence(inv.balancePence)}`, bold: true })
  out.push({ text: `Status: ${INVOICE_STATUS_LABEL[inv.status]}${inv.overdue ? " — OVERDUE" : ""}` })
  out.push({ text: "How to pay", bold: true, gapBefore: 10 })
  if (bankDetailsComplete(issuer)) {
    if (issuer.bankName) out.push({ text: `Bank: ${issuer.bankName}` })
    out.push({ text: `Account name: ${issuer.accountName}` }, { text: `Sort code: ${issuer.sortCode}` }, { text: `Account number: ${issuer.accountNumber}` })
  } else out.push({ text: BANK_DETAILS_MISSING, bold: true })
  out.push({ text: paymentReferenceCopy(inv.number) }, { text: INVOICE_NO_SEND, size: 8, gapBefore: 14 })
  return out
}

// ---- Escalation + weekly meeting --------------------------------------------------

export const INVOICE_ESCALATION_RULE = "breach-invoice-overdue" as const

/** Overdue unpaid invoices → one My actions item each for Cosmin (COO). Never the CEO; no email. */
export function invoiceEscalations(invoices: readonly InvoiceView[], dir: Pick<RoutingDirectory, "coo" | "ceo">): RoutedItem[] {
  const coo: Person | null = dir.coo && dir.coo.userId !== dir.ceo?.userId ? dir.coo : null
  if (!coo) return []
  return invoices
    .filter((i) => i.overdue)
    .map((i) => ({
      key: `invoice-overdue:${i.number}`,
      category: "HR" as const,
      title: `Chase overdue invoice ${i.number} (${i.personName}): ${fmtPence(i.balancePence)} unpaid`,
      detail: `Due ${i.dueDate}, ${i.daysOverdue} day${i.daysOverdue === 1 ? "" : "s"} overdue. Record payments on the breach. No email has been sent by the app.`,
      href: `/people/${i.barberId}#invoice-${i.id}`,
      siteId: null,
      ownerUserIds: [coo.userId],
      ownerLabel: coo.name,
      rule: INVOICE_ESCALATION_RULE,
      reason: INVOICE_ESCALATION_COPY,
      unrouted: false,
      escalated: true,
      overdue: true,
      dueDate: i.dueDate,
      createdAt: i.invoiceDate,
    }))
}

export type InvoiceStanding = { key: string; title: string; summary: string; escalated: boolean }

/** Every invoice with a balance stays a weekly-meeting standing item until it is Paid. */
export function invoiceStandingItems(invoices: readonly InvoiceView[]): InvoiceStanding[] {
  return invoices
    .filter((i) => i.balancePence > 0)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.number.localeCompare(b.number))
    .map((i) => ({
      key: `invoice:${i.number}`,
      title: `Unpaid invoice ${i.number} — ${i.personName}`,
      summary: `${fmtPence(i.balancePence)} of ${fmtPence(i.totalPence)} outstanding · ${INVOICE_STATUS_LABEL[i.status]} · due ${i.dueDate}${i.overdue ? ` · OVERDUE ${i.daysOverdue}d, escalated to Cosmin` : ""}`,
      escalated: i.overdue,
    }))
}

// ---- Debts held outside the invoice flow -----------------------------------------

export type DebtStatus = "outstanding" | "with-debt-recovery-agency" | "settled"
export const DEBT_STATUS_LABEL: Record<DebtStatus, string> = {
  outstanding: "Outstanding",
  "with-debt-recovery-agency": "With debt recovery agency",
  settled: "Settled",
}

export type PersonDebt = {
  id: number
  barberId: number
  amountPence: number
  raisedExternally: boolean
  raisedVia: string | null
  status: DebtStatus
  agencyName: string | null
  invoiceDates: string | null
  hrNote: string | null
  gaps: string[]
  source: string
  createdByName: string
  createdAt: string
  updatedByName: string | null
  updatedAt: string | null
}

export const EXTERNAL_DEBT_NO_INVOICE = "Raised outside the app — the app will not raise a second invoice for this amount."

/** Gaps still open on a debt: the stored list minus anything HR has since filled in. */
export function openDebtGaps(d: Pick<PersonDebt, "gaps" | "agencyName" | "invoiceDates">): string[] {
  return d.gaps.filter((g) => !(d.agencyName && /agency/i.test(g)) && !(d.invoiceDates && /invoice dates/i.test(g)))
}

export function validateDebtUpdate(raw: { status: unknown; agencyName: unknown; invoiceDates: unknown; hrNote: unknown }):
  | { ok: true; value: { status: DebtStatus; agencyName: string | null; invoiceDates: string | null; hrNote: string | null } }
  | { ok: false; error: string } {
  const s = typeof raw.status === "string" ? raw.status : ""
  if (!(s in DEBT_STATUS_LABEL)) return { ok: false, error: "Choose a status." }
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim() : "").slice(0, max + 1)
  const agencyName = text(raw.agencyName, 120)
  const invoiceDates = text(raw.invoiceDates, 200)
  const hrNote = text(raw.hrNote, 1000)
  if (agencyName.length > 120) return { ok: false, error: "Agency name is too long (max 120)." }
  if (invoiceDates.length > 200) return { ok: false, error: "Invoice dates are too long (max 200)." }
  if (hrNote.length > 1000) return { ok: false, error: "HR note is too long (max 1000)." }
  return { ok: true, value: { status: s as DebtStatus, agencyName: agencyName || null, invoiceDates: invoiceDates || null, hrNote: hrNote || null } }
}
