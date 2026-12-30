// Termination invoice (Martin, 23 Dec 2026): when a self-employed termination
// completes, the app raises an invoice from the statement of monies outstanding.
// Pure rules only. Money is integer pence. Nothing here sends or emails anything.
import { addDays, type ChargeResult, type PackAmounts, type RouteKind } from "@/lib/breach-routes-shared"
import { fmtPence } from "@/lib/breach-shared"
import type { PdfImage, PdfLine } from "@/lib/pdf-text-shared"
import type { Person, RoutedItem, RoutingDirectory } from "@/lib/routing/routing-shared"

export const INVOICE_DUE_DAYS = 7
export const INVOICE_DISPATCH_NOTE =
  "After a self-employed termination is issued, the invoice is sent automatically: emailed to the person's email address where one is held, otherwise printed and posted by HR. Invoices on the fraud route are held for HR release."
/** @deprecated Use INVOICE_DISPATCH_NOTE. Kept so existing imports still work. */
export const INVOICE_NO_SEND = INVOICE_DISPATCH_NOTE
export const INVOICE_ESCALATION_COPY = "Unpaid after the due date: escalated to Cosmin (COO). Never Martin."
export const INVOICE_SETTINGS_PATH = "/admin/invoice-settings"

// ---- LTZ Group invoice template ----
// The generated invoice PDF uses this fixed group template. The bank
// details in the "How to pay" block still come from invoice settings
// (never hard-coded); only the group header/footer wording is fixed here.
export const LTZ_GROUP_BADGE_WIDTH_PT = 57.6 // 0.8in
export const LTZ_GROUP_GOLD: [number, number, number] = [0.76, 0.62, 0.25]
export const LTZ_GROUP_REGISTERED_OFFICE = "Registered office: 2 Middleton Road, Oldham OL2 5PA"
export const LTZ_GROUP_COMPANIES = "Group companies: LTZ Barbers Ltd · LTZ Training Ltd"
export const LTZ_GROUP_FOOTER = "LTZ Group Ltd · Registered office: 2 Middleton Road, Oldham OL2 5PA"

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

// ---- Lines from the termination statement ----
export type InvoiceLine = { label: string; pence: number; basis?: string }

export type InvoiceDraft = {
  invoiceDate: string
  dueDate: string
  lines: InvoiceLine[]
  totalPence: number
}

export function buildTerminationInvoice(i: {
  route: RouteKind
  terminationDate: string | null
  amounts: PackAmounts
  charge: Pick<ChargeResult, "basis" | "label">
}): { kind: "invoice"; draft: InvoiceDraft } | { kind: "none"; reason: string } {
  if (i.route !== "termination-self-employed")
    return { kind: "none", reason: "Only self-employed terminations are invoiced; employed terminations use final pay and the P45 route." }
  if (!i.terminationDate) return { kind: "none", reason: "No termination date: record the person's termination clause or notice period first" }
  const a = i.amounts
  const lines: InvoiceLine[] = [
    {
      label: `Fees owed (${a.relatesTo === "rtb" ? "RTB / house rent" : "pay"}) — ${a.periodLabel}${a.weekEnding ? `, week ending ${a.weekEnding}` : ""}`,
      pence: a.amountOwingPence,
    },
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

// ---- Payments and status ----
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

// ---- Issuer (company + bank) settings ----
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

export const ISSUER_FIELDS = ["companyName", "address", "companyNumber", "vatNumber", "contactEmail", "bankName", "accountName", "sortCode", "accountNumber"] as const
export type IssuerField = (typeof ISSUER_FIELDS)[number]
export const BANK_DETAILS_MISSING = "Bank details to be completed in settings by HR — do not pay until they are set."
export const BANK_DETAILS_MISSING_SHORT = "Bank details are not set in settings."

export function bankDetailsComplete(issuer: IssuerSettings): boolean {
  return Boolean(issuer.bankName && issuer.accountName && issuer.sortCode && issuer.accountNumber)
}

export function issuerGaps(issuer: IssuerSettings): { missingCompany: boolean; missingAddress: boolean; missingBank: boolean; missing: IssuerField[] } {
  const missing = ISSUER_FIELDS.filter((f) => !issuer[f])
  return {
    missingCompany: !issuer.companyName,
    missingAddress: !issuer.address,
    missingBank: !bankDetailsComplete(issuer),
    missing,
  }
}

export function validateIssuerSettings(raw: Record<string, unknown>): { ok: true; value: Record<IssuerField, string | null> } | { ok: false; error: string } {
  const value: Record<IssuerField, string | null> = {} as Record<IssuerField, string | null>
  for (const f of ISSUER_FIELDS) {
    const v = typeof raw[f] === "string" ? raw[f].trim() : ""
    if (f === "sortCode") {
      if (v && !/^\d{2}-\d{2}-\d{2}$/.test(v)) return { ok: false, error: "Sort code must be in the format 04-06-05." }
    }
    if (f === "accountNumber" && v && !/^\d{8}$/.test(v)) return { ok: false, error: "Account number must be exactly 8 digits." }
    value[f] = v || null
  }
  return { ok: true, value }
}

// ---- Dispatch (how the invoice reaches the person) ----
// The latest row in the append-only termination_invoice_dispatches log
// is the invoice's current dispatch status. Fraud-route invoices are
// "held" until an HR lead releases them; nothing is sent for them before.
export type InvoiceDispatchStatus = "held" | "emailed" | "print-and-post" | "failed"

export function dispatchStatusLabel(status: InvoiceDispatchStatus | null | undefined): string {
  if (status === "emailed") return "Emailed"
  if (status === "print-and-post") return "Print and post"
  if (status === "held") return "Held — HR release required"
  if (status === "failed") return "Send failed"
  return "Not sent"
}

export type InvoiceTemplateImages = { badge?: PdfImage; strip?: PdfImage }

export type InvoiceView = {
  id: number
  number: string
  breachId: number | null
  breachRef: string
  routeId: number | null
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
  createdByName: string | null
  createdAt: string
  dispatchStatus?: InvoiceDispatchStatus | null
  dispatchedAt?: string | null
  dispatchedTo?: string | null
  dispatchNote?: string | null
}

export type DocLine = PdfLine

// ---- LTZ Group invoice template ----
// Order is the template order: badge, group name, registered office,
// group companies, gold rule, INVOICE, number/date/due, billed to,
// items table, total, how to pay (bank details from settings only),
// brand strip + footer. Amounts still come only from the termination
// statement lines on the invoice view; nothing here invents a figure.
export function invoiceDocument(inv: InvoiceView, issuer: IssuerSettings, personAddress: string | null, images?: InvoiceTemplateImages): DocLine[] {
  const out: DocLine[] = []
  if (images?.badge) out.push({ text: "", image: { ...images.badge, widthPt: LTZ_GROUP_BADGE_WIDTH_PT }, align: "center" })
  out.push(
    { text: "LTZ GROUP LTD", bold: true, size: 13, align: "center", letterSpacing: 2 },
    { text: LTZ_GROUP_REGISTERED_OFFICE, size: 9, align: "center" },
    { text: LTZ_GROUP_COMPANIES, size: 9, align: "center" },
    { text: "", rule: { color: LTZ_GROUP_GOLD, height: 1 }, gapBefore: 6 },
    { text: "INVOICE", bold: true, size: 20, align: "center", gapBefore: 8 },
    { text: `Invoice number: ${inv.number}`, bold: true, gapBefore: 10 },
    { text: `Invoice date: ${inv.invoiceDate} (termination date)` },
    { text: `Due date: ${inv.dueDate} (${INVOICE_DUE_DAYS} days after the invoice date)` },
    { text: `Breach / termination reference: ${inv.breachRef}` },
    { text: "Billed to:", bold: true, gapBefore: 10 },
    { text: inv.personName },
    ...(personAddress ? personAddress.split(/\r?\n/).map((t) => ({ text: t })) : [{ text: "[Address not recorded in the app]" }]),
    { text: "Items (from the termination statement of monies outstanding)", bold: true, gapBefore: 10 },
    { text: "Description | Period / detail | Amount (£)", bold: true, cells: ["Description", "Period / detail", "Amount (£)"], fill: [0, 0, 0] },
  )
  for (const l of inv.lines) {
    out.push({ text: `${l.label}: ${fmtPence(l.pence)}`, cells: [l.label, l.basis ?? "", fmtPence(l.pence)] })
  }
  out.push({ text: `Total due: ${fmtPence(inv.totalPence)}`, bold: true, gapBefore: 4, cells: ["TOTAL DUE", "", fmtPence(inv.totalPence)] })
  if (inv.paidPence > 0) out.push({ text: `Paid so far: ${fmtPence(inv.paidPence)}` }, { text: `Balance: ${fmtPence(inv.balancePence)}` })
  out.push({ text: `Status: ${INVOICE_STATUS_LABEL[inv.status]}${inv.overdue ? " — OVERDUE" : ""}` })
  out.push({ text: "How to pay", bold: true, gapBefore: 10 })
  if (bankDetailsComplete(issuer)) {
    out.push({ text: "Please pay by bank transfer, quoting the invoice number as the payment reference:" })
    if (issuer.bankName) out.push({ text: `Bank: ${issuer.bankName}` })
    out.push({ text: `Account name: ${issuer.accountName}` }, { text: `Sort code: ${issuer.sortCode}` }, { text: `Account number: ${issuer.accountNumber}` })
  } else out.push({ text: BANK_DETAILS_MISSING, bold: true })
  out.push({ text: paymentReferenceCopy(inv.number) })
  if (images?.strip) out.push({ text: "", image: { ...images.strip, widthPt: 495 }, align: "center", gapBefore: 10 })
  out.push({ text: LTZ_GROUP_FOOTER, size: 8, align: "center", gapBefore: 4 })
  out.push({ text: INVOICE_DISPATCH_NOTE, size: 8, gapBefore: 14 })
  return out
}

export const INVOICE_ESCALATION_RULE = "breach-invoice-overdue"

export function invoiceEscalations(invoices: readonly InvoiceView[], dir: Pick<RoutingDirectory, "coo" | "ceo" | "cfo" | "hr">): RoutedItem[] {
  const coo: Person | null = dir.coo && dir.coo.userId !== dir.ceo?.userId ? dir.coo : null
  if (!coo) return []
  return invoices
    .filter((i) => i.overdue)
    .map((i) => {
      const dispatchNote =
        i.dispatchStatus === "emailed"
          ? `Emailed to ${i.dispatchedTo ?? "the person"}${i.dispatchedAt ? ` on ${i.dispatchedAt}` : ""}.`
          : i.dispatchStatus === "print-and-post"
            ? "Sent by print and post."
            : i.dispatchStatus === "held"
              ? "Held for HR release — not sent."
              : i.dispatchStatus === "failed"
                ? "Email send failed — print and post was raised instead."
                : "Not sent yet."
      return {
        key: `invoice-overdue:${i.number}`,
        category: "HR" as const,
        title: `Chase overdue invoice ${i.number} (${i.personName}): ${fmtPence(i.balancePence)} unpaid`,
        detail: `Due ${i.dueDate}, ${i.daysOverdue} day${i.daysOverdue === 1 ? "" : "s"} overdue. Record payments on the breach. ${dispatchNote}`,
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
      }
    })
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
