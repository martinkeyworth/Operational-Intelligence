import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  BANK_DETAILS_MISSING,
  EMPTY_ISSUER,
  INVOICE_DUE_DAYS,
  allocateInvoiceNumber,
  bankDetailsComplete,
  buildTerminationInvoice,
  formatInvoiceNumber,
  invoiceDocument,
  invoiceEscalations,
  invoiceNumberingProblem,
  invoiceStandingItems,
  invoiceState,
  validateInvoicePayment,
  type InvoiceView,
} from "@/lib/termination-invoice-shared"
import { buildTextPdf } from "@/lib/pdf-text-shared"

const read = (p: string) => readFileSync(p, "utf8")

const amounts = {
  relatesTo: "rtb" as const,
  periodLabel: "Week ending 12 Dec 2026",
  weekEnding: "2026-12-12",
  amountOwingPence: 45_000,
  chargePence: 1_800,
  chargeLabel: "4% over Lloyds base after 21 days",
  paidPence: 5_000,
  balancePence: 41_800,
}

const COSMIN = { userId: "cosmin", email: "cosmin@lessthanzerobarbers.com", name: "Cosmin" }
const MARTIN = { userId: "martin", email: "martin@lessthanzerobarbers.com", name: "Martin" }

function view(over: Partial<InvoiceView> = {}): InvoiceView {
  const total = over.totalPence ?? 41_800
  const payments = over.payments ?? []
  const dueDate = over.dueDate ?? "2026-12-31"
  const s = invoiceState(total, payments, dueDate, "2027-01-05")
  return {
    id: 1,
    number: formatInvoiceNumber(1),
    breachId: 7,
    breachRef: "BR-7",
    routeId: 3,
    barberId: 99,
    personName: "Test Person",
    invoiceDate: "2026-12-24",
    dueDate,
    lines: [],
    totalPence: total,
    payments,
    createdByName: "Luke",
    createdAt: "2026-12-24T10:00:00Z",
    ...s,
    ...over,
  }
}

test("self-employed termination builds exactly one invoice with the right dates, lines and total", () => {
  const r = buildTerminationInvoice({ route: "termination-self-employed", terminationDate: "2026-12-24", amounts, charge: { basis: "contract", label: amounts.chargeLabel } })
  assert.equal(r.kind, "invoice")
  if (r.kind !== "invoice") return
  assert.equal(r.draft.invoiceDate, "2026-12-24")
  assert.equal(r.draft.dueDate, "2026-12-31")
  assert.equal(INVOICE_DUE_DAYS, 7)
  assert.equal(r.draft.lines.length, 3)
  assert.equal(r.draft.totalPence, 41_800)
  assert.equal(r.draft.totalPence, amounts.balancePence, "invoice total equals the statement balance")
  assert.match(r.draft.lines[1].basis ?? "", /own recorded contract terms/)
})

test("interest basis is labelled app default when no contract terms are held", () => {
  const r = buildTerminationInvoice({ route: "termination-self-employed", terminationDate: "2026-12-24", amounts, charge: { basis: "app-default", label: "10%" } })
  assert.ok(r.kind === "invoice" && /App default/.test(r.draft.lines[1].basis ?? ""))
})

test("employed termination and police routes never create an invoice", () => {
  for (const route of ["termination-employed", "police"] as const) {
    const r = buildTerminationInvoice({ route, terminationDate: "2026-12-24", amounts, charge: { basis: "contract", label: "x" } })
    assert.equal(r.kind, "none")
  }
})

test("no invoice without a termination date or when nothing is outstanding", () => {
  assert.equal(buildTerminationInvoice({ route: "termination-self-employed", terminationDate: null, amounts, charge: { basis: "contract", label: "x" } }).kind, "none")
  const settled = { ...amounts, chargePence: 0, paidPence: 45_000 }
  assert.equal(buildTerminationInvoice({ route: "termination-self-employed", terminationDate: "2026-12-24", amounts: settled, charge: { basis: "contract", label: "x" } }).kind, "none")
})

test("sequential numbering: always last + 1, no gaps, no reuse", () => {
  let last = 0
  const used: number[] = []
  for (let i = 0; i < 5; i++) {
    const n = allocateInvoiceNumber(last)
    used.push(n.seq)
    last = n.seq
  }
  assert.deepEqual(used, [1, 2, 3, 4, 5])
  assert.equal(formatInvoiceNumber(3), "LTZ-INV-00003")
  assert.equal(invoiceNumberingProblem(used), null)
  assert.match(invoiceNumberingProblem([1, 2, 4]) ?? "", /00003 is missing/)
  assert.match(invoiceNumberingProblem([1, 2, 2]) ?? "", /used twice/)
  assert.throws(() => allocateInvoiceNumber(-1))
})

test("database enforces one invoice per route/breach, unique numbers, durable counter, append-only payments", () => {
  const sql = read("scripts/termination-invoices.sql")
  assert.match(sql, /termination_invoice_counter/)
  assert.match(sql, /invoice_seq int not null unique/)
  assert.match(sql, /invoice_number text not null unique/)
  assert.match(sql, /route_id int not null unique/)
  assert.match(sql, /breach_id int not null unique/)
  assert.match(sql, /termination_invoice_payments_append_only/)
  const server = read("lib/termination-invoices.ts")
  assert.match(server, /for update|update termination_invoice_counter/i, "counter is taken under a row lock")
})

test("payments: balance, Issued → Part-paid → Paid, Paid only at £0", () => {
  assert.equal(invoiceState(10_000, [], "2026-12-31", "2026-12-25").status, "issued")
  const part = invoiceState(10_000, [{ amountPence: 4_000 }], "2026-12-31", "2026-12-25")
  assert.equal(part.status, "part-paid")
  assert.equal(part.balancePence, 6_000)
  const nearly = invoiceState(10_000, [{ amountPence: 4_000 }, { amountPence: 5_999 }], "2026-12-31", "2026-12-25")
  assert.equal(nearly.status, "part-paid", "1p short is not Paid")
  const paid = invoiceState(10_000, [{ amountPence: 4_000 }, { amountPence: 6_000 }], "2026-12-31", "2026-12-25")
  assert.equal(paid.status, "paid")
  assert.equal(paid.balancePence, 0)
})

test("payment validation: no overpayment, no future date, bank reference required, nothing on a paid invoice", () => {
  const ctx = { balancePence: 6_000, today: "2026-12-28" }
  const ok = validateInvoicePayment({ amount: "60.00", paidOn: "2026-12-27", bankReference: "LTZ-INV-00001" }, ctx)
  assert.ok(ok.ok && ok.value.amountPence === 6_000)
  assert.equal(validateInvoicePayment({ amount: "60.01", paidOn: "2026-12-27", bankReference: "ref" }, ctx).ok, false)
  assert.equal(validateInvoicePayment({ amount: "10", paidOn: "2026-12-29", bankReference: "ref" }, ctx).ok, false)
  assert.equal(validateInvoicePayment({ amount: "10", paidOn: "2026-12-27", bankReference: "" }, ctx).ok, false)
  assert.equal(validateInvoicePayment({ amount: "10.005", paidOn: "2026-12-27", bankReference: "ref" }, ctx).ok, false)
  assert.equal(validateInvoicePayment({ amount: "1", paidOn: "2026-12-27", bankReference: "ref" }, { ...ctx, balancePence: 0 }).ok, false)
})

test("every payment is audit-logged", () => {
  const actions = read("app/hr/invoice-actions.ts")
  assert.match(actions, /from "@\/lib\/hr-audit"/)
  assert.match(actions, /action: "payment-recorded"/)
  assert.match(read("lib/termination-invoices.ts"), /entity: "termination-invoice", entityId: invoice\.invoiceId, action: "created"/)
})

test("overdue only after the due date while a balance remains", () => {
  assert.equal(invoiceState(10_000, [], "2026-12-31", "2026-12-31").overdue, false)
  const late = invoiceState(10_000, [], "2026-12-31", "2027-01-03")
  assert.equal(late.overdue, true)
  assert.equal(late.daysOverdue, 3)
  assert.equal(invoiceState(10_000, [{ amountPence: 10_000 }], "2026-12-31", "2027-01-03").overdue, false)
})

test("overdue invoices escalate to Cosmin (COO) only — never Martin", () => {
  const items = invoiceEscalations([view(), view({ id: 2, number: formatInvoiceNumber(2), dueDate: "2027-02-01", overdue: false })], { coo: COSMIN, ceo: MARTIN })
  assert.equal(items.length, 1)
  assert.deepEqual(items[0].ownerUserIds, ["cosmin"])
  assert.ok(!items[0].ownerUserIds.includes("martin"))
  assert.equal(items[0].escalated, true)
  assert.deepEqual(invoiceEscalations([view()], { coo: MARTIN, ceo: MARTIN }), [], "never routes to the CEO even if mis-set as COO")
})

test("unpaid invoices are weekly-meeting standing items until Paid, then drop off", () => {
  const unpaid = view()
  const paid = view({ id: 2, number: formatInvoiceNumber(2), payments: [{ id: 1, amountPence: 41_800, paidOn: "2026-12-30", bankReference: "x", recordedByName: "Luke", recordedAt: "" }] })
  const items = invoiceStandingItems([unpaid, paid])
  assert.equal(items.length, 1)
  assert.equal(items[0].key, "invoice:LTZ-INV-00001")
  assert.match(items[0].summary, /escalated to Cosmin/)
  const store = read("lib/leaders-meeting/store.ts")
  assert.match(store, /invoiceStandingItems\(invoices\)/)
})

test("termination flow raises the invoice itself after the termination is issued", () => {
  const src = read("lib/breach-routes.ts")
  const issued = src.indexOf("status = 'drafted'")
  const raised = src.indexOf("await raiseTerminationInvoice(")
  assert.ok(issued > 0 && raised > issued, "invoice is raised inside the issue step, after the status change")
  assert.match(src, /route === "termination-self-employed"/)
})

test("HR-only: actions and PDF route use the payslip HR gate", () => {
  assert.match(read("app/hr/invoice-actions.ts"), /canManagePayslips\(user\)/)
  const route = read("app/api/hr/invoices/[id]/route.ts")
  assert.match(route, /canManagePayslips\(user\)/)
  assert.match(route, /status: 404/)
  assert.match(read("app/people/[id]/page.tsx"), /invoiceReady = isHr/)
})

test("invoice document shows payment reference and never invents bank details", () => {
  const doc = invoiceDocument(view(), EMPTY_ISSUER, null).map((l) => l.text).join("\n")
  assert.equal(bankDetailsComplete(EMPTY_ISSUER), false)
  assert.ok(doc.includes(BANK_DETAILS_MISSING))
  assert.match(doc, /Use your invoice number \(LTZ-INV-00001\) as the payment reference/)
  assert.doesNotMatch(doc, /\b\d{8}\b/, "no account number is made up")
})

test("PDF download produces a valid PDF", () => {
  const pdf = buildTextPdf(invoiceDocument(view(), EMPTY_ISSUER, null), "Invoice LTZ-INV-00001")
  const text = new TextDecoder("latin1").decode(pdf)
  assert.ok(text.startsWith("%PDF-"))
  assert.ok(text.trimEnd().endsWith("%%EOF"))
  assert.match(read("app/api/hr/invoices/[id]/route.ts"), /application\/pdf/)
})

test("nothing is emailed or sent by the invoice build", () => {
  for (const f of ["lib/termination-invoice-shared.ts", "lib/termination-invoices.ts", "app/hr/invoice-actions.ts", "app/api/hr/invoices/[id]/route.ts", "components/hr/invoice-panel.tsx"]) {
    const src = read(f)
    assert.doesNotMatch(src, /from "@\/lib\/(email|resend|google-chat|chat)/, f)
    assert.doesNotMatch(src, /sendEmail\(|resend\./i, f)
  }
})
