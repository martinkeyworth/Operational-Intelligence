import "server-only"
import { sql } from "drizzle-orm"
import { db, pool } from "@/lib/db"
import { londonToday } from "@/lib/dates-shared"
import type { ChargeResult, PackAmounts, RouteKind } from "@/lib/breach-routes-shared"
import { buildTextPdf } from "@/lib/pdf-text-shared"
import { audit } from "@/lib/hr-audit"
import { fmtPence } from "@/lib/breach-shared"
import {
  EMPTY_ISSUER,
  allocateInvoiceNumber,
  buildTerminationInvoice,
  invoiceDocument,
  invoiceState,
  type DebtStatus,
  type InvoiceLine,
  type InvoicePayment,
  type InvoiceView,
  type IssuerSettings,
  type PersonDebt,
} from "@/lib/termination-invoice-shared"

type Row = Record<string, unknown>
const rowsOf = (res: unknown) => ((res as { rows?: Row[] }).rows ?? []) as Row[]
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : "")
const str = (v: unknown) => (v == null ? null : String(v))

/** True once scripts/termination-invoices.sql has been applied. */
export async function terminationInvoiceSchemaReady(): Promise<boolean> {
  try {
    const r = rowsOf(
      await db.execute(sql`
        select to_regclass('public.termination_invoices') is not null
           and to_regclass('public.termination_invoice_payments') is not null
           and to_regclass('public.termination_invoice_counter') is not null
           and to_regclass('public.invoice_issuer_settings') is not null
           and to_regclass('public.person_debts') is not null as ready
      `),
    )[0]
    return Boolean(r?.ready)
  } catch {
    return false
  }
}

// ---- Issuer settings ------------------------------------------------------------

export async function loadIssuer(): Promise<IssuerSettings> {
  if (!(await terminationInvoiceSchemaReady())) return EMPTY_ISSUER
  const r = rowsOf(await db.execute(sql`select * from invoice_issuer_settings where id = 1`))[0]
  if (!r) return EMPTY_ISSUER
  return {
    companyName: str(r.company_name),
    address: str(r.address),
    companyNumber: str(r.company_number),
    vatNumber: str(r.vat_number),
    contactEmail: str(r.contact_email),
    bankName: str(r.bank_name),
    accountName: str(r.account_name),
    sortCode: str(r.sort_code),
    accountNumber: str(r.account_number),
    updatedByName: str(r.updated_by_name),
    updatedAt: r.updated_at ? iso(r.updated_at) : null,
  }
}

export async function saveIssuer(value: Omit<IssuerSettings, "updatedByName" | "updatedAt">, actor: { name: string }): Promise<IssuerSettings> {
  const before = await loadIssuer()
  await db.execute(sql`
    update invoice_issuer_settings set
      company_name = ${value.companyName}, address = ${value.address}, company_number = ${value.companyNumber},
      vat_number = ${value.vatNumber}, contact_email = ${value.contactEmail}, bank_name = ${value.bankName},
      account_name = ${value.accountName}, sort_code = ${value.sortCode}, account_number = ${value.accountNumber},
      updated_by_name = ${actor.name}, updated_at = now()
    where id = 1
  `)
  return before
}

// ---- Creating the invoice inside the termination flow -----------------------------

export type CreateInvoiceResult =
  | { kind: "created"; invoiceId: number; number: string; totalPence: number }
  | { kind: "exists"; invoiceId: number; number: string }
  | { kind: "none"; reason: string }

/**
 * Raises the invoice for a completed termination. One transaction: lock the
 * counter row, re-check this route has no invoice, insert, bump the counter.
 * Concurrent terminations queue on the lock; a failure rolls the number back,
 * so numbers have no gaps and are never reused. Idempotent per route.
 */
export async function createInvoiceForTermination(input: {
  routeId: number
  breachId: number
  barberId: number
  route: RouteKind
  terminationDate: string | null
  amounts: PackAmounts
  charge: Pick<ChargeResult, "basis" | "label">
  actor: { id: string; name: string }
}): Promise<CreateInvoiceResult> {
  const plan = buildTerminationInvoice({ route: input.route, terminationDate: input.terminationDate, amounts: input.amounts, charge: input.charge })
  if (plan.kind === "none") return plan
  const client = await pool.connect()
  try {
    await client.query("begin")
    const counter = await client.query("select last_number from termination_invoice_counter where id = 1 for update")
    if (!counter.rowCount) throw new Error("Invoice counter missing — apply scripts/termination-invoices.sql")
    const existing = await client.query("select id, invoice_number from termination_invoices where route_id = $1", [input.routeId])
    if (existing.rowCount) {
      await client.query("rollback")
      return { kind: "exists", invoiceId: Number(existing.rows[0].id), number: String(existing.rows[0].invoice_number) }
    }
    const next = allocateInvoiceNumber(Number(counter.rows[0].last_number))
    const ins = await client.query(
      `insert into termination_invoices (invoice_seq, invoice_number, route_id, breach_id, barber_id, invoice_date, due_date, lines, total_pence, created_by_user_id, created_by_name)
       values ($1, $2, $3, $4, $5, $6::date, $7::date, $8::jsonb, $9, $10, $11) returning id`,
      [next.seq, next.number, input.routeId, input.breachId, input.barberId, plan.draft.invoiceDate, plan.draft.dueDate, JSON.stringify(plan.draft.lines), plan.draft.totalPence, input.actor.id, input.actor.name],
    )
    await client.query("update termination_invoice_counter set last_number = $1 where id = 1", [next.seq])
    await client.query("commit")
    return { kind: "created", invoiceId: Number(ins.rows[0].id), number: next.number, totalPence: plan.draft.totalPence }
  } catch (e) {
    await client.query("rollback").catch(() => {})
    throw e
  } finally {
    client.release()
  }
}

/** Audits the invoice step of the termination flow and returns the copy for HR. Never sends anything. */
export async function auditInvoiceOutcome(
  barberId: number,
  routeId: number,
  breachId: number,
  invoice: CreateInvoiceResult | { kind: "error"; error: string },
  actor: { id: string; name: string },
): Promise<string> {
  if (invoice.kind === "created") {
    await audit({ barberId, entity: "termination-invoice", entityId: invoice.invoiceId, action: "created", summary: `Invoice ${invoice.number} raised automatically on termination: ${fmtPence(invoice.totalPence)}. Not sent by the app.`, detail: { routeId, breachId, number: invoice.number, totalPence: invoice.totalPence }, actor })
    return ` Invoice ${invoice.number} raised for ${fmtPence(invoice.totalPence)} (sent automatically — held for HR release on the fraud route).` }
  if (invoice.kind === "exists") return ` Invoice ${invoice.number} already exists for this termination.`
  if (invoice.kind === "error") return ` ${invoice.error}`
  return ""
}

// ---- Loading ----------------------------------------------------------------------

export async function loadInvoices(opts: { barberIds?: number[]; invoiceId?: number } = {}, today = londonToday()): Promise<InvoiceView[]> {
  if (!(await terminationInvoiceSchemaReady())) return []
  const where = opts.invoiceId
    ? sql`where i.id = ${opts.invoiceId}`
    : opts.barberIds
      ? opts.barberIds.length
        ? sql`where i.barber_id in (${sql.join(opts.barberIds.map((id) => sql`${id}`), sql`, `)})`
        : sql`where false`
      : sql``
  const inv = rowsOf(
    await db.execute(sql`
      select i.*, to_char(i.invoice_date, 'YYYY-MM-DD') as inv_date, to_char(i.due_date, 'YYYY-MM-DD') as due,
             b.name as person_name, br.notice_ref
      from termination_invoices i
      join barbers b on b.id = i.barber_id
      join breaches br on br.id = i.breach_id
      ${where}
      order by i.invoice_seq
    `),
  )
  if (!inv.length) return []
  const pays = rowsOf(
    await db.execute(sql`
      select *, to_char(paid_on, 'YYYY-MM-DD') as paid_on_d from termination_invoice_payments
      where invoice_id in (${sql.join(inv.map((r) => sql`${Number(r.id)}`), sql`, `)})
      order by paid_on, id
    `),
  )
  const views = inv.map((r) => {
    const payments: InvoicePayment[] = pays
      .filter((p) => Number(p.invoice_id) === Number(r.id))
      .map((p) => ({
        id: Number(p.id),
        amountPence: Number(p.amount_pence),
        paidOn: String(p.paid_on_d),
        bankReference: String(p.bank_reference),
        recordedByName: String(p.recorded_by_name),
        recordedAt: iso(p.recorded_at),
      }))
    const total = Number(r.total_pence)
    const due = String(r.due)
    return {
      id: Number(r.id),
      number: String(r.invoice_number),
      breachId: Number(r.breach_id),
      breachRef: String(r.notice_ref),
      routeId: Number(r.route_id),
      barberId: Number(r.barber_id),
      personName: String(r.person_name),
      invoiceDate: String(r.inv_date),
      dueDate: due,
      lines: (r.lines as InvoiceLine[]) ?? [],
      totalPence: total,
      payments,
      ...invoiceState(total, payments, due, today),
      createdByName: String(r.created_by_name),
      createdAt: iso(r.created_at),
    }
  })
    await attachInvoiceDispatch(views)
    return views
}

export async function recordInvoicePayment(invoiceId: number, value: { amountPence: number; paidOn: string; bankReference: string }, actor: { id: string; name: string }) {
  const res = await db.execute(sql`
    insert into termination_invoice_payments (invoice_id, amount_pence, paid_on, bank_reference, recorded_by_user_id, recorded_by_name)
    values (${invoiceId}, ${value.amountPence}, ${value.paidOn}::date, ${value.bankReference}, ${actor.id}, ${actor.name})
    returning id
  `)
  return Number(rowsOf(res)[0]?.id)
}

export async function invoicePdf(invoiceId: number): Promise<{ pdf: Uint8Array; fileName: string; barberId: number; number: string } | null> {
  const [inv] = await loadInvoices({ invoiceId })
  if (!inv) return null
  const [issuer, addr] = await Promise.all([
    loadIssuer(),
    db.execute(sql`select home_address from barbers where id = ${inv.barberId}`).then((r) => str(rowsOf(r)[0]?.home_address)),
  ])
  const pdf = buildTextPdf(invoiceDocument(inv, issuer, addr, await loadInvoiceTemplateImages()), `Invoice ${inv.number}`)
  return { pdf, fileName: `${inv.number}.pdf`, barberId: inv.barberId, number: inv.number }
}

// ---- Debts held outside the invoice flow -----------------------------------------

export async function loadPersonDebts(barberId: number): Promise<PersonDebt[]> {
  if (!(await terminationInvoiceSchemaReady())) return []
  return rowsOf(await db.execute(sql`select * from person_debts where barber_id = ${barberId} order by id`)).map((r) => ({
    id: Number(r.id),
    barberId: Number(r.barber_id),
    amountPence: Number(r.amount_pence),
    raisedExternally: Boolean(r.raised_externally),
    raisedVia: str(r.raised_via),
    status: String(r.status) as DebtStatus,
    agencyName: str(r.agency_name),
    invoiceDates: str(r.invoice_dates),
    hrNote: str(r.hr_note),
    gaps: (r.gaps as string[]) ?? [],
    source: String(r.source),
    createdByName: String(r.created_by_name),
    createdAt: iso(r.created_at),
    updatedByName: str(r.updated_by_name),
    updatedAt: r.updated_at ? iso(r.updated_at) : null,
  }))
}

export async function updatePersonDebt(
  debtId: number,
  barberId: number,
  value: { status: DebtStatus; agencyName: string | null; invoiceDates: string | null; hrNote: string | null },
  actor: { name: string },
): Promise<PersonDebt | null> {
  const before = (await loadPersonDebts(barberId)).find((d) => d.id === debtId) ?? null
  if (!before) return null
  await db.execute(sql`
    update person_debts set status = ${value.status}, agency_name = ${value.agencyName}, invoice_dates = ${value.invoiceDates},
      hr_note = ${value.hrNote}, updated_by_name = ${actor.name}, updated_at = now()
    where id = ${debtId} and barber_id = ${barberId}
  `)
  return before
}

// ---- Invoice dispatch support --------------------------------------------
// Template images for the LTZ Group invoice (badge + brand strip),
// loaded from public/ at PDF time. A missing file only means the PDF
// renders without that image; it never fails the download.
async function loadInvoiceTemplateImages(): Promise<{ badge?: { data: Uint8Array; mime: "image/png" }; strip?: { data: Uint8Array; mime: "image/jpeg" } }> {
  const images: { badge?: { data: Uint8Array; mime: "image/png" }; strip?: { data: Uint8Array; mime: "image/jpeg" } } = {}
  try {
    const { readFileSync } = await import("node:fs")
    const { join } = await import("node:path")
    const read = (name: string) => new Uint8Array(readFileSync(join(process.cwd(), "public", name)))
    try {
      images.badge = { data: read("ltz-group-badge.png"), mime: "image/png" }
    } catch {
      // Badge is decorative.
    }
    try {
      images.strip = { data: read("ltz-brand-strip.jpg"), mime: "image/jpeg" }
    } catch {
      // Strip is decorative.
    }
  } catch {
    // Images are decorative; the PDF still renders.
  }
  return images
}

// Attach the latest dispatch log entry (if the dispatch table exists) to
// each invoice view, so the person's record shows how the invoice was
// sent — or that it is held for HR release. Display-only: a missing
// table or a failed lookup never breaks the invoice list.
async function attachInvoiceDispatch(views: InvoiceView[]): Promise<void> {
  if (!views.length) return
  let ready = false
  try {
    const r = await db.execute(sql`select to_regclass('public.termination_invoice_dispatches') as t`)
    ready = Boolean(rowsOf(r)[0]?.t)
  } catch {
    return
  }
  if (!ready) return
  for (const v of views) {
    try {
      const res = await db.execute(
        sql`select status, dispatched_to, dispatched_at from termination_invoice_dispatches where invoice_id = ${v.id} order by dispatched_at desc, id desc limit 1`,
      )
      const row = rowsOf(res)[0]
      if (!row) continue
      const status = String(row.status) as InvoiceView["dispatchStatus"]
      const label =
        status === "emailed" ? "Emailed" : status === "print-and-post" ? "Print and post" : status === "held" ? "Held — HR release required" : status === "failed" ? "Send failed" : "Not sent"
      v.dispatchStatus = status
      v.dispatchedAt = String(row.dispatched_at)
      v.dispatchedTo = str(row.dispatched_to)
      v.dispatchNote = `${label}${v.dispatchedTo ? ` — ${v.dispatchedTo}` : ""}${v.dispatchedAt ? ` — ${v.dispatchedAt}` : ""}`
    } catch {
      // Leave dispatch unset for this invoice.
    }
  }
}
