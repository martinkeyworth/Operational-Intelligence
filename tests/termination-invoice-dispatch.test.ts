import test from "node:test"
import assert from "node:assert/strict"
import { buildTextPdf, type PdfImage } from "@/lib/pdf-text-shared"
import {
  invoiceDocument,
  dispatchStatusLabel,
  INVOICE_DISPATCH_NOTE,
  LTZ_GROUP_BADGE_WIDTH_PT,
  LTZ_GROUP_FOOTER,
  LTZ_GROUP_GOLD,
  EMPTY_ISSUER,
  type InvoiceView,
} from "@/lib/termination-invoice-shared"
import {
  decideInvoiceDispatch,
  invoiceEmailSubject,
  invoiceEmailBody,
  buildPrintAndPostAction,
  checkPrintAndPostAction,
  isHrLeadForInvoiceRelease,
  dispatchLogSummary,
  INVOICE_DISPATCH_FROM,
  INVOICE_DISPATCH_REPLY_TO,
  INVOICE_DISPATCH_HR_OWNER_NAME,
  INVOICE_DISPATCH_PRINT_POST_DUE_DAYS,
} from "@/lib/termination-invoice-dispatch-shared"

const amounts = {
  relatesTo: "rtb",
  periodLabel: "1–31 Dec 2026",
  amountOwingPence: 45000,
  chargePence: 1800,
  paidPence: 5000,
  balancePence: 41800,
}

function view(over: Partial<InvoiceView> = {}): InvoiceView {
  return {
    id: 1,
    number: "LTZ-INV-00001",
    barberId: 9,
    personName: "Test Person",
    breachRef: "BR-7",
    breachId: 3,
    routeId: 4,
    terminationDate: "2026-12-24",
    invoiceDate: "2026-12-24",
    dueDate: "2026-12-31",
    status: "issued",
    lines: [
      { label: "Monies outstanding", basis: "100% of confirmed takings due less received", pence: amounts.amountOwingPence },
      { label: "Admin charge", basis: "As per the termination statement", pence: amounts.chargePence },
    ],
    totalPence: 46800,
    paidPence: 5000,
    balancePence: 41800,
    payments: [],
    overdue: false,
    daysOverdue: 0,
    debtStatus: null,
    ...over,
  }
}

const ISSUER = {
  ...EMPTY_ISSUER,
  bankName: "Tide",
  accountName: "LTZ Youth Ltd",
  sortCode: "04-06-05",
  accountNumber: "18518558",
}

// Minimal 1x1 red PNG (colour type 2, 8-bit, non-interlaced). The PDF writer
// ignores chunk CRCs, so these are zeroed; the IDAT stream is a stored
// (uncompressed) deflate block holding one filter-0 scanline.
const ONE_PIXEL_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10,
  0, 0, 0, 13, 73, 72, 68, 82,
  0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0,
  0, 0, 0, 0,
  0, 0, 0, 14, 73, 68, 65, 84,
  120, 1, 1, 4, 0, 251, 255, 0, 255, 0, 0, 3, 1, 1, 0,
  0, 0, 0, 0,
  0, 0, 0, 0, 73, 69, 78, 68,
  0, 0, 0, 0,
])
const badge: PdfImage = { data: ONE_PIXEL_PNG, mime: "image/png" }
const strip: PdfImage = { data: ONE_PIXEL_PNG, mime: "image/png" }

test("dispatch decision holds fraud invoices even when an email is held", () => {
  assert.equal(decideInvoiceDispatch({ breachType: "fraud", hasEmail: true }), "held")
  assert.equal(decideInvoiceDispatch({ breachType: "fraud", hasEmail: false }), "held")
})

test("dispatch decision emails non-fraud terminations with an email on file", () => {
  assert.equal(decideInvoiceDispatch({ breachType: "non-fraud", hasEmail: true }), "email")
  assert.equal(decideInvoiceDispatch({ breachType: null, hasEmail: true }), "email")
  assert.equal(decideInvoiceDispatch({ breachType: undefined, hasEmail: true }), "email")
})

test("dispatch decision prints and posts when no email is on file", () => {
  assert.equal(decideInvoiceDispatch({ breachType: "non-fraud", hasEmail: false }), "print-and-post")
})

test("dispatch email uses the LTZ HR sender, reply-to and invoice subject", () => {
  assert.equal(INVOICE_DISPATCH_FROM, "LTZ HR")
  assert.equal(INVOICE_DISPATCH_REPLY_TO, "hr@lessthanzerobarbers.com")
  assert.equal(invoiceEmailSubject("LTZ-INV-00001"), "Invoice LTZ-INV-00001 — LTZ Group Ltd")
})

test("dispatch email body states the amount, due date and bank details from settings", () => {
  const body = invoiceEmailBody({
    personName: "Test Person",
    invoiceNumber: "LTZ-INV-00001",
    amountPence: 41800,
    dueDate: "2026-12-31",
    bankName: "Tide",
    accountName: "LTZ Youth Ltd",
    sortCode: "04-06-05",
    accountNumber: "18518558",
  })
  assert.match(body, /Dear Test Person,/)
  assert.match(body, /LTZ-INV-00001/)
  assert.match(body, /£418\.00/)
  assert.match(body, /2026-12-31/)
  assert.match(body, /Bank: Tide/)
  assert.match(body, /Account name: LTZ Youth Ltd/)
  assert.match(body, /Sort code: 04-06-05/)
  assert.match(body, /Account number: 18518558/)
})

test("dispatch email body falls back when bank details are not set", () => {
  const body = invoiceEmailBody({ personName: "Test Person", invoiceNumber: "LTZ-INV-00001", amountPence: 41800, dueDate: "2026-12-31" })
  assert.match(body, /Bank details will be confirmed by HR\./)
})

test("print-and-post action is SMART and due in two days", () => {
  assert.equal(INVOICE_DISPATCH_PRINT_POST_DUE_DAYS, 2)
  assert.equal(INVOICE_DISPATCH_HR_OWNER_NAME, "Luke Dilly")
  const { title, description } = buildPrintAndPostAction({
    invoiceNumber: "LTZ-INV-00001",
    personName: "Test Person",
    postalAddress: "1 Test Street\nOldham OL1 1AA",
    amountPence: 41800,
    dueDate: "2026-12-31",
    dueDateForAction: "2027-01-01",
  })
  assert.equal(title, "Print and post invoice LTZ-INV-00001 to Test Person")
  assert.match(description, /1 Test Street/)
  assert.match(description, /£418\.00/)
  assert.match(description, /2026-12-31/)
  assert.match(description, /Done when: invoice LTZ-INV-00001 has been printed and posted to Test Person by 2027-01-01\./)
  const check = checkPrintAndPostAction({ title, description, dueDate: "2027-01-01", ownerUserId: "user-1" })
  assert.equal(check.ok, true)
  assert.deepEqual(check.reasons, [])
})

test("print-and-post action states when no postal address is on file", () => {
  const { description } = buildPrintAndPostAction({
    invoiceNumber: "LTZ-INV-00001",
    personName: "Test Person",
    postalAddress: null,
    amountPence: 41800,
    dueDate: "2026-12-31",
    dueDateForAction: "2027-01-01",
  })
  assert.match(description, /No postal address on file — obtain address, then print and post/)
})

test("only HR leads can release a held invoice", () => {
  assert.equal(isHrLeadForInvoiceRelease({ name: "Cosmin", email: "cosmin@lessthanzerobarbers.com" }), true)
  assert.equal(isHrLeadForInvoiceRelease({ name: "Luke Dilly", email: "luke@lessthanzerobarbers.com" }), true)
  assert.equal(isHrLeadForInvoiceRelease({ name: "Cosmin Ionescu", email: null }), true)
  assert.equal(isHrLeadForInvoiceRelease({ name: "Martin Wallis-Keyworth", email: "martin@lessthanzerobarbers.com" }), false)
  assert.equal(isHrLeadForInvoiceRelease({ name: "Someone Else", email: "someone@example.com" }), false)
})

test("dispatch log summarises each dispatch state", () => {
  assert.equal(
    dispatchLogSummary({ status: "held", dispatchedTo: null, dispatchedAt: "2026-12-30 12:00" }),
    "Held — HR release required (logged 2026-12-30 12:00).",
  )
  assert.equal(
    dispatchLogSummary({ status: "emailed", dispatchedTo: "person@example.com", dispatchedAt: "2026-12-30 12:00" }),
    "Invoice emailed to person@example.com on 2026-12-30 12:00.",
  )
  assert.equal(
    dispatchLogSummary({ status: "print-and-post", dispatchedTo: null, dispatchedAt: "2026-12-30 12:00" }),
    "Print-and-post action raised for HR.",
  )
  assert.equal(
    dispatchLogSummary({ status: "failed", dispatchedTo: "person@example.com", dispatchedAt: "2026-12-30 12:00", error: "SMTP refused" }),
    "Email send failed: SMTP refused — print-and-post action raised instead (2026-12-30 12:00).",
  )
  assert.match(dispatchStatusLabel("held"), /held/i)
  assert.match(dispatchStatusLabel("emailed"), /emailed/i)
  assert.match(dispatchStatusLabel("print-and-post"), /print/i)
  assert.match(dispatchStatusLabel("failed"), /failed/i)
})

test("restyled invoice follows the LTZ Group template order", () => {
  const lines = invoiceDocument(view(), ISSUER, "1 Test Street\nOldham OL1 1AA", { badge, strip })
  const text = lines.map((l) => l.text)
  const at = (s: string) => text.findIndex((t) => t === s)
  assert.ok(lines[0].image, "badge image is the first line")
  assert.equal(lines[0].image?.widthPt, LTZ_GROUP_BADGE_WIDTH_PT)
  assert.equal(lines[0].align, "center")
  assert.equal(lines[1].text, "LTZ GROUP LTD")
  assert.equal(lines[1].bold, true)
  assert.equal(lines[1].letterSpacing, 2)
  assert.match(lines[2].text, /Registered office: 2 Middleton Road, Oldham OL2 5PA/)
  assert.match(lines[3].text, /Group companies: LTZ Barbers Ltd · LTZ Training Ltd/)
  assert.deepEqual(lines[4].rule?.color, LTZ_GROUP_GOLD)
  assert.equal(lines[4].rule?.height, 1)
  assert.ok(at("LTZ GROUP LTD") < at("INVOICE"))
  assert.ok(at("INVOICE") < at("Billed to:"))
  assert.ok(at("Billed to:") < at("Description | Period / detail | Amount (£)"))
  assert.ok(text.includes("Test Person"))
  assert.ok(text.includes("1 Test Street"))
  assert.ok(text.includes("Oldham OL1 1AA"))
  const header = lines.find((l) => l.cells?.[0] === "Description")
  assert.deepEqual(header?.cells, ["Description", "Period / detail", "Amount (£)"])
  assert.deepEqual(header?.fill, [0, 0, 0])
  const total = lines.find((l) => l.cells?.[0] === "TOTAL DUE")
  assert.equal(total?.cells?.[2], "£468.00")
  assert.equal(total?.bold, true)
  assert.ok(at("How to pay") > at("Description | Period / detail | Amount (£)"))
  assert.match(lines[at("How to pay") + 1].text, /Please pay by bank transfer, quoting the invoice number as the payment reference:/)
  const stripLine = lines.find((l) => l.image && l.image.widthPt === 495)
  assert.ok(stripLine, "all-brand strip image is in the footer")
  assert.equal(lines[lines.indexOf(stripLine!) + 1].text, LTZ_GROUP_FOOTER)
  assert.equal(lines.at(-1)?.text, INVOICE_DISPATCH_NOTE)
})

test("invoice bank details come from settings, never hard-coded", () => {
  const other = invoiceDocument(view(), { ...EMPTY_ISSUER, bankName: "Other Bank", accountName: "Other Ltd", sortCode: "12-34-56", accountNumber: "12345678" }, null)
  const text = other.map((l) => l.text).join("\n")
  assert.match(text, /Bank: Other Bank/)
  assert.match(text, /Account name: Other Ltd/)
  assert.match(text, /Sort code: 12-34-56/)
  assert.match(text, /Account number: 12345678/)
  assert.doesNotMatch(text, /Bank: Tide/)
})

test("invoice amounts come from the termination statement lines only", () => {
  const lines = invoiceDocument(view(), ISSUER, null)
  const rows = lines.filter((l) => l.cells && l.cells[0] !== "Description" && l.cells[0] !== "TOTAL DUE")
  assert.deepEqual(rows.map((r) => r.cells?.[0]), ["Monies outstanding", "Admin charge"])
  assert.deepEqual(rows.map((r) => r.cells?.[2]), ["£450.00", "£18.00"])
  assert.doesNotMatch(lines.map((l) => l.text).join("\n"), /RTB/)
})

test("invoice PDF with the LTZ images stays ASCII-only and valid", () => {
  const withImages = buildTextPdf(invoiceDocument(view(), ISSUER, "1 Test Street\nOldham OL1 1AA", { badge, strip }), "Invoice LTZ-INV-00001")
  const withoutImages = buildTextPdf(invoiceDocument(view(), ISSUER, "1 Test Street\nOldham OL1 1AA"), "Invoice LTZ-INV-00001")
  const text = new TextDecoder().decode(withImages)
  assert.ok(text.startsWith("%PDF-"))
  assert.ok(text.trimEnd().endsWith("%%EOF"))
  assert.ok(withImages.every((b) => b < 128), "PDF bytes are ASCII-only")
  assert.match(text, /\/Image/)
  assert.ok(withImages.length > withoutImages.length, "embedded images add content")
})
