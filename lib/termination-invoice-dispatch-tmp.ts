// Termination invoice dispatch (server only). Runs immediately after a
// termination invoice is generated on the self-employed route, and only
// after the two-step breach confirmation has already happened upstream.
//
//   email on file (non-fraud) -> email the invoice PDF, from "LTZ HR",
//     reply-to hr@lessthanzerobarbers.com, subject "Invoice [number] —
//     LTZ Group Ltd". The dispatch is logged on the invoice (append-only
//     dispatch log) and the log is what the person's record shows.
//   no email on file           -> print-and-post action for Luke Dilly
//     (due in 2 days, SMART wording), logged the same way.
//   fraud route                -> held; nothing is sent. Only an HR lead
//     (Cosmin or Luke) can release it from the invoice record, and the
//     release then follows the same rules above.
//   email send fails          -> print-and-post action instead, and the
//     failure is recorded on the invoice.
//
// Amounts are never derived here: the invoice already carries the
// contractual amount from the termination statement. Dispatch never
// changes the invoice, its numbering, its due date or its status.
import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { actions } from "@/lib/db/schema"
import { sendEmail } from "@/lib/email"
import { addDays } from "@/lib/breach-routes-shared"
import { loadInvoices, invoicePdf, loadIssuer } from "@/lib/termination-invoices"
import type { InvoiceDispatchStatus } from "@/lib/termination-invoice-shared"
import {
  buildPrintAndPostAction,
  checkPrintAndPostAction,
  decideInvoiceDispatch,
  dispatchLogSummary,
  invoiceEmailBody,
  invoiceEmailSubject,
  INVOICE_DISPATCH_FROM,
  INVOICE_DISPATCH_HR_OWNER_EMAIL,
  INVOICE_DISPATCH_HR_OWNER_NAME,
  INVOICE_DISPATCH_PRINT_POST_DUE_DAYS,
  INVOICE_DISPATCH_REPLY_TO,
  isHrLeadForInvoiceRelease,
  type InvoiceDispatchDecision,
  type InvoiceDispatchLogEntry,
} from "./termination-invoice-dispatch-shared"

export type DispatchActor = { id: string; name: string; email?: string | null }

type Row = Record<string, unknown>
function rowsOf(res: unknown): Row[] {
  const r = res as { rows?: Row[] }
  return Array.isArray(r?.rows) ? r.rows : []
}
function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null
}

export async function terminationInvoiceDispatchSchemaReady(): Promise<boolean> {
  try {
    const r = await db.execute(sql`select to_regclass('public.termination_invoice_dispatches') as t`)
    return Boolean(rowsOf(r)[0]?.t)
  } catch {
    return false
  }
}

export async function getLatestInvoiceDispatch(invoiceId: number): Promise<InvoiceDispatchLogEntry | null> {
  if (!(await terminationInvoiceDispatchSchemaReady())) return null
  const res = await db.execute(
    sql`select status, dispatched_to, dispatched_at, released_by_name, error from termination_invoice_dispatches where invoice_id = ${invoiceId} order by dispatched_at desc, id desc limit 1`,
  )
  const row = rowsOf(res)[0]
  if (!row) return null
  const entry: InvoiceDispatchLogEntry = {
    status: row.status as InvoiceDispatchStatus,
    dispatchedTo: str(row.dispatched_to),
    dispatchedAt: String(row.dispatched_at),
    releasedByName: str(row.released_by_name),
    error: str(row.error),
  }
  entry.note = dispatchLogSummary(entry)
  return entry
}

async function logInvoiceDispatch(input: {
  invoiceId: number
  personId: number
  status: InvoiceDispatchStatus
  dispatchedTo?: string | null
  releasedByName?: string | null
  error?: string | null
  createdByName?: string | null
}): Promise<InvoiceDispatchLogEntry> {
  const entry: InvoiceDispatchLogEntry = {
    status: input.status,
    dispatchedTo: input.dispatchedTo ?? null,
    dispatchedAt: new Date().toISOString(),
    releasedByName: input.releasedByName ?? null,
    error: input.error ?? null,
  }
  entry.note = dispatchLogSummary(entry)
  if (await terminationInvoiceDispatchSchemaReady()) {
    await db.execute(
      sql`insert into termination_invoice_dispatches (invoice_id, person_id, status, dispatched_to, released_by_name, error, created_by_name) values (${input.invoiceId}, ${input.personId}, ${input.status}, ${input.dispatchedTo ?? null}, ${input.releasedByName ?? null}, ${input.error ?? null}, ${input.createdByName ?? null})`,
    )
  }
  return entry
}

/** The person's email lives on the breach flag / their user record, not on the barber row. */
async function personEmailForInvoice(invoice: { breachId: number | null; barberId: number }): Promise<string | null> {
  if (invoice.breachId) {
    try {
      const res = await db.execute(sql`select barber_email from breach_flags where id = ${invoice.breachId}`)
      const email = str(rowsOf(res)[0]?.barber_email)
      if (email) return email
    } catch {
      // Older schemas may not carry the address on the flag; fall through.
    }
  }
  try {
    const res = await db.execute(sql`select email from "user" where id = (select user_id from barbers where id = ${invoice.barberId})`)
    const email = str(rowsOf(res)[0]?.email)
    if (email) return email
  } catch {
    // No linked user record.
  }
  return null
}

async function personAddressForInvoice(barberId: number): Promise<string | null> {
  try {
    const res = await db.execute(sql`select home_address from barbers where id = ${barberId}`)
    return str(rowsOf(res)[0]?.home_address)
  } catch {
    return null
  }
}

async function hrOwnerForPrintAndPost(): Promise<{ id: string | null; name: string; email: string }> {
  try {
    const res = await db.execute(sql`select id, name, email from "user" where lower(email) = ${INVOICE_DISPATCH_HR_OWNER_EMAIL}`)
    const row = rowsOf(res)[0]
    if (row) return { id: String(row.id), name: String(row.name ?? INVOICE_DISPATCH_HR_OWNER_NAME), email: String(row.email ?? INVOICE_DISPATCH_HR_OWNER_EMAIL) }
  } catch {
    // Fall through to the named owner without a user id.
  }
  return { id: null, name: INVOICE_DISPATCH_HR_OWNER_NAME, email: INVOICE_DISPATCH_HR_OWNER_EMAIL }
}

async function createPrintAndPostAction(input: {
  invoiceId: number
  invoiceNumber: string
  personName: string
  personId: number
  postalAddress: string | null
  amountPence: number
  dueDate: string
  actor: DispatchActor
}): Promise<{ smart: boolean }> {
  const owner = await hrOwnerForPrintAndPost()
  const dueDateForAction = addDays(new Date().toISOString().slice(0, 10), INVOICE_DISPATCH_PRINT_POST_DUE_DAYS)
  const { title, description } = buildPrintAndPostAction({
    invoiceNumber: input.invoiceNumber,
    personName: input.personName,
    postalAddress: input.postalAddress,
    amountPence: input.amountPence,
    dueDate: input.dueDate,
    dueDateForAction,
  })
  const smart = checkPrintAndPostAction({ title, description, dueDate: dueDateForAction, ownerUserId: owner.id })
  await db.insert(actions).values({
    title,
    description,
    ownerUserId: owner.id,
    ownerName: owner.name,
    ownerEmail: owner.email,
    createdByUserId: input.actor.id,
    createdByName: input.actor.name,
    dueDate: dueDateForAction,
    priority: "high",
    source: "Invoice",
    relatedPersonId: input.personId,
    relatedPersonName: input.personName,
    smart: smart.ok,
    status: "Open",
  })
  return { smart: smart.ok }
}

export type InvoiceDispatchResult = { decision: InvoiceDispatchDecision; log: InvoiceDispatchLogEntry; actionCreated: boolean }

/**
 * Dispatch a freshly generated termination invoice. Safe to call from
 * the breach flow: it never throws for a dispatch problem — a failed
 * email falls back to print and post, and a held invoice is simply
 * logged. Returns null only when the invoice itself cannot be found.
 */
export async function dispatchTerminationInvoice(input: {
  invoiceId: number
  breachType?: string | null
  actor: DispatchActor
  releasedByName?: string | null
}): Promise<InvoiceDispatchResult | null> {
  let invoice
  try {
    invoice = (await loadInvoices({ invoiceId: input.invoiceId }))[0]
  } catch {
    return null
  }
  if (!invoice) return null
  // Never dispatch twice: an invoice already emailed, or already handed
  // to print and post, is left alone.
  const existing = await getLatestInvoiceDispatch(input.invoiceId)
  if (existing && (existing.status === "emailed" || existing.status === "print-and-post")) {
    return { decision: existing.status === "emailed" ? "email" : "print-and-post", log: existing, actionCreated: false }
  }
  const email = await personEmailForInvoice(invoice)
  // A release by an HR lead authorises dispatch under the normal rules,
  // even though the invoice was held for the fraud route.
  const decision = input.releasedByName
    ? decideInvoiceDispatch({ breachType: "non-fraud", hasEmail: Boolean(email) })
    : decideInvoiceDispatch({ breachType: input.breachType, hasEmail: Boolean(email) })
  if (decision === "held") {
    const log = await logInvoiceDispatch({ invoiceId: invoice.id, personId: invoice.barberId, status: "held", createdByName: input.actor.name })
    return { decision, log, actionCreated: false }
  }
  if (decision === "print-and-post") {
    const address = await personAddressForInvoice(invoice.barberId)
    await createPrintAndPostAction({
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      personName: invoice.personName,
      personId: invoice.barberId,
      postalAddress: address,
      amountPence: invoice.totalPence,
      dueDate: invoice.dueDate,
      actor: input.actor,
    })
    const log = await logInvoiceDispatch({ invoiceId: invoice.id, personId: invoice.barberId, status: "print-and-post", dispatchedTo: address, releasedByName: input.releasedByName ?? null, createdByName: input.actor.name })
    return { decision, log, actionCreated: true }
  }
  try {
    const pdf = await invoicePdf(invoice.id)
    const issuer = await loadIssuer()
    if (!pdf) throw new Error("Invoice PDF could not be generated")
    // The PDF is ASCII-only (WinAnsi text, ASCII85 image streams), so it
    // round-trips through the mail helper's text attachment exactly.
    const pdfText = Buffer.from(pdf.pdf).toString("latin1")
    const result = await sendEmail({
      to: email!,
      from: INVOICE_DISPATCH_FROM,
      replyTo: INVOICE_DISPATCH_REPLY_TO,
      subject: invoiceEmailSubject(invoice.number),
      html: invoiceEmailBody({
        personName: invoice.personName,
        invoiceNumber: invoice.number,
        amountPence: invoice.totalPence,
        dueDate: invoice.dueDate,
        bankName: issuer.bankName,
        accountName: issuer.accountName,
        sortCode: issuer.sortCode,
        accountNumber: issuer.accountNumber,
      }).replace(/\n/g, "<br />"),
      kind: "hr",
      attachments: [{ filename: pdf.fileName, content: pdfText, contentType: "application/pdf" }],
    })
    if (result.kind !== "sent" && result.kind !== "logged") throw new Error(`Email was not sent (${result.kind})`)
    const log = await logInvoiceDispatch({ invoiceId: invoice.id, personId: invoice.barberId, status: "emailed", dispatchedTo: email, releasedByName: input.releasedByName ?? null, createdByName: input.actor.name })
    return { decision, log, actionCreated: false }
  } catch (error) {
    // A failed send falls back to print and post, and the failure is
    // recorded on the invoice so HR can see what happened.
    const address = await personAddressForInvoice(invoice.barberId)
    await createPrintAndPostAction({
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      personName: invoice.personName,
      personId: invoice.barberId,
      postalAddress: address,
      amountPence: invoice.totalPence,
      dueDate: invoice.dueDate,
      actor: input.actor,
    })
    const log = await logInvoiceDispatch({
      invoiceId: invoice.id,
      personId: invoice.barberId,
      status: "failed",
      dispatchedTo: email,
      releasedByName: input.releasedByName ?? null,
      error: error instanceof Error ? error.message : String(error),
      createdByName: input.actor.name,
    })
    return { decision, log, actionCreated: true }
  }
}

/**
 * Release a held (fraud-route) invoice. Only an HR lead (Cosmin or
 * Luke) may do this, from the invoice record. The release then follows
 * the normal dispatch rules (email where an address is held, otherwise
 * print and post).
 */
export async function releaseHeldTerminationInvoice(input: {
  invoiceId: number
  actor: DispatchActor
}): Promise<{ ok: boolean; error?: string; result?: InvoiceDispatchResult }> {
  if (!isHrLeadForInvoiceRelease(input.actor)) {
    return { ok: false, error: "Only an HR lead (Cosmin or Luke) can release a held invoice." }
  }
  const latest = await getLatestInvoiceDispatch(input.invoiceId)
  if (!latest || latest.status !== "held") {
    return { ok: false, error: "This invoice is not held for HR release." }
  }
  const result = await dispatchTerminationInvoice({ invoiceId: input.invoiceId, actor: input.actor, releasedByName: input.actor.name })
  if (!result) return { ok: false, error: "Invoice not found." }
  return { ok: true, result }
}
