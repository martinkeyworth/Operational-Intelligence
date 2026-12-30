// Termination invoice dispatch rules (Martin, 30 Dec 2026).
// Pure rules only: how a generated termination invoice reaches the
// person, and who may release a held one. Nothing here sends or
// emails anything — the server module does that, through lib/email.
//
//   non-fraud + email on file  -> email the invoice PDF (LTZ HR,
//     reply-to hr@lessthanzerobarbers.com)
//   non-fraud + no email        -> print-and-post action for Luke Dilly
//   fraud (any route)           -> held; only an HR lead (Cosmin or
//     Luke) may release it, and release follows the same rules again
//   email send fails            -> print-and-post action, failure logged
//
// Amounts are never derived here: the invoice already carries the
// contractual amount from the termination statement.
import { checkSmart } from "@/lib/action-smart-shared"
import { fmtPence } from "@/lib/breach-shared"
import type { InvoiceDispatchStatus } from "@/lib/termination-invoice-shared"

export const INVOICE_DISPATCH_FROM = "LTZ HR"
export const INVOICE_DISPATCH_REPLY_TO = "hr@lessthanzerobarbers.com"
export const INVOICE_DISPATCH_HR_OWNER_NAME = "Luke Dilly"
export const INVOICE_DISPATCH_HR_OWNER_EMAIL = "luke@lessthanzerobarbers.com"
export const INVOICE_DISPATCH_PRINT_POST_DUE_DAYS = 2

export const HR_LEAD_EMAILS = ["cosmin@lessthanzerobarbers.com", "luke@lessthanzerobarbers.com"] as const

/** Only an HR lead (Cosmin or Luke) may release a held fraud-route invoice. */
export function isHrLeadForInvoiceRelease(actor: { name?: string | null; email?: string | null }): boolean {
  const email = (actor.email ?? "").trim().toLowerCase()
  if ((HR_LEAD_EMAILS as readonly string[]).includes(email)) return true
  const name = (actor.name ?? "").trim()
  return name === "Luke Dilly" || name.startsWith("Cosmin")
}

export type InvoiceDispatchDecision = "email" | "print-and-post" | "held"

/** Fraud is held whatever the route; otherwise email wins when an address is held. */
export function decideInvoiceDispatch(input: { breachType?: string | null; hasEmail: boolean }): InvoiceDispatchDecision {
  if ((input.breachType ?? "").trim().toLowerCase() === "fraud") return "held"
  return input.hasEmail ? "email" : "print-and-post"
}

export function invoiceEmailSubject(invoiceNumber: string): string {
  return `Invoice ${invoiceNumber} — LTZ Group Ltd`
}

export function invoiceEmailBody(input: {
  personName: string
  invoiceNumber: string
  amountPence: number
  dueDate: string
  bankName?: string | null
  accountName?: string | null
  sortCode?: string | null
  accountNumber?: string | null
}): string {
  const bank =
    input.bankName && input.accountName && input.sortCode && input.accountNumber
      ? [`Bank: ${input.bankName}`, `Account name: ${input.accountName}`, `Sort code: ${input.sortCode}`, `Account number: ${input.accountNumber}`].join("\n")
      : "Bank details will be confirmed by HR."
  return [
    `Dear ${input.personName},`,
    "",
    `Invoice ${input.invoiceNumber} from LTZ Group Ltd is attached.`,
    `The amount due is ${fmtPence(input.amountPence)} and payment is due by ${input.dueDate}.`,
    "",
    "Please pay by bank transfer, quoting the invoice number as the payment reference:",
    bank,
    "",
    "LTZ Group Ltd",
    "Registered office: 2 Middleton Road, Oldham OL2 5PA",
  ].join("\n")
}

export function buildPrintAndPostAction(input: {
  invoiceNumber: string
  personName: string
  postalAddress: string | null
  amountPence: number
  dueDate: string
  dueDateForAction: string
}): { title: string; description: string } {
  const title = `Print and post invoice ${input.invoiceNumber} to ${input.personName}`
  const addressLine = input.postalAddress?.trim()
    ? `Postal address on file: ${input.postalAddress}`
    : "No postal address on file — obtain address, then print and post"
  const description = [
    `Print invoice ${input.invoiceNumber} for ${input.personName} (${fmtPence(input.amountPence)}, due ${input.dueDate}) and post it to the address below.`,
    addressLine,
    `Done when: invoice ${input.invoiceNumber} has been printed and posted to ${input.personName} by ${input.dueDateForAction}.`,
  ].join("\n")
  return { title, description }
}

/** The print-and-post action as the app's SMART gate sees it. */
export function checkPrintAndPostAction(input: {
  title: string
  description: string
  dueDate: string
  ownerUserId: string | null
}): { ok: boolean; reasons: string[] } {
  const result = checkSmart({ title: input.title, description: input.description, checklist: null, dueDate: input.dueDate, ownerUserId: input.ownerUserId })
  return { ok: result.ok, reasons: result.missing.map((m) => m.element) }
}

export type InvoiceDispatchLogEntry = {
  status: InvoiceDispatchStatus
  dispatchedTo: string | null
  dispatchedAt: string
  releasedByName?: string | null
  error?: string | null
  note?: string | null
}

/** One-line summary of a dispatch log entry for the invoice record. */
export function dispatchLogSummary(entry: InvoiceDispatchLogEntry): string {
  if (entry.status === "emailed") return `Invoice emailed to ${entry.dispatchedTo ?? "the person"} on ${entry.dispatchedAt}.`
  if (entry.status === "print-and-post") return `Print-and-post action raised for HR${entry.dispatchedTo ? ` (${entry.dispatchedTo})` : ""} on ${entry.dispatchedAt}.`
  if (entry.status === "held") return `Held — HR release required (logged ${entry.dispatchedAt}).`
  return `Email send failed${entry.error ? `: ${entry.error}` : ""} — print-and-post action raised instead (${entry.dispatchedAt}).`
}
