import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { strToU8, zipSync } from "fflate"
import {
  BOOKSY_IMPORT_LABEL,
  buildImportLines,
  classifyStatus,
  decideImport,
  matchStaff,
  parseAppointmentsReport,
  parseDurationMinutes,
  parseMoneyPence,
  parseOccupancy,
  parseUkDate,
  readXlsxRows,
  type AppointmentsReport,
} from "../lib/booksy/import-shared"
import { computeUtilisation } from "../lib/utilisation"

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
const col = (i: number) => String.fromCharCode(65 + i)

/** Minimal real XLSX (inline strings) from a grid. */
function xlsx(rows: string[][]): Uint8Array {
  const body = rows
    .map(
      (r, ri) =>
        `<row r="${ri + 1}">${r
          .map((v, ci) => (v === "" ? "" : `<c r="${col(ci)}${ri + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`))
          .join("")}</row>`,
    )
    .join("")
  return zipSync({
    "xl/worksheets/sheet1.xml": strToU8(`<?xml version="1.0"?><worksheet><sheetData>${body}</sheetData></worksheet>`),
  })
}

const HEADER = ["Date", "Client", "Service", "Service value", "Revenue", "Status"]

// Shape of Booksy's "Appointments by staff member" export for one business, one week.
const REPORT: string[][] = [
  ["Less Than Zero Barbers"],
  ["12 High Street", "Chesterfield S41 0AA"],
  ["Period from 20/12/2026 to 26/12/2026"],
  [],
  ["Cosmin Focsa"],
  HEADER,
  ["21/12/2026", "A", "Skin fade", "£25.00", "£0.00", "Completed"],
  ["21/12/2026", "B", "Beard", "£15.50", "£0.00", "Completed"],
  ["22/12/2026", "C", "Skin fade", "£25.00", "£0.00", "Cancelled"],
  ["23/12/2026", "D", "Cut", "£20.00", "£0.00", "No-show"],
  ["Total", "", "", "£85.50", "£0.00", ""],
  [],
  ["Staff member: Mario"],
  HEADER,
  ["22/12/2026", "E", "Cut", "£1,020.00", "£0.00", "Completed"],
  ["23/12/2026", "F", "Cut", "£20.00", "", "Pending"],
  ["Total", "", "", "£1,040.00", "", ""],
]

const OCCUPANCY: string[][] = [
  ["Staff Occupancy"],
  ["Staff member", "Visit Time", "Working Hours", "Occupancy"],
  ["Cosmin Focsa", "24h 30m", "40h", "61%"],
  ["Mario", "30:15", "38.5", "78%"],
  ["Wendy", "10h", "20h", "50%"],
  ["Total", "64h 45m", "98h 30m", ""],
]

function parsed(): AppointmentsReport {
  const rows = readXlsxRows(xlsx(REPORT))
  assert.ok(rows.ok)
  const r = parseAppointmentsReport(rows.value)
  assert.ok(r.ok, r.ok ? "" : r.error)
  return r.value
}

test("reads business, address and period header rows from a real XLSX", () => {
  const r = parsed()
  assert.equal(r.businessName, "Less Than Zero Barbers")
  assert.equal(r.businessAddress, "12 High Street Chesterfield S41 0AA")
  assert.equal(r.periodFrom, "2026-12-20")
  assert.equal(r.periodTo, "2026-12-26")
  assert.equal(r.weekEnding, "2026-12-26")
})

test("takings = Service value of Completed appointments only", () => {
  const [cosmin, mario] = parsed().staff
  assert.equal(cosmin.staffName, "Cosmin Focsa")
  assert.equal(cosmin.completedServiceValuePence, 4050)
  assert.deepEqual([cosmin.completedCount, cosmin.cancelledCount, cosmin.noShowCount], [2, 1, 1])
  assert.equal(mario.staffName, "Mario", "Staff member: prefix stripped")
  assert.equal(mario.completedServiceValuePence, 102000)
  assert.equal(mario.otherCount, 1, "Pending is neither takings nor a cancellation")
})

test("Booksy Revenue and the Total row never feed takings", () => {
  const [cosmin] = parsed().staff
  // Revenue column is £0 throughout; takings still 40.50.
  assert.notEqual(cosmin.completedServiceValuePence, 0)
  // Total row (all statuses) is kept for reference only.
  assert.equal(cosmin.booksyTotalRowPence, 8550)
  assert.notEqual(cosmin.completedServiceValuePence, cosmin.booksyTotalRowPence)
  const src = readFileSync("lib/booksy/import-shared.ts", "utf8")
  assert.ok(!/cols\.revenue\]/.test(src), "the Revenue column is never read into a figure")
})

test("a report spanning two weeks or without a period row is refused", () => {
  const two = REPORT.map((r) => (r[0]?.startsWith("Period") ? ["Period from 20/12/2026 to 02/01/2027"] : r))
  const a = parseAppointmentsReport(two)
  assert.equal(a.ok, false)
  const none = parseAppointmentsReport(REPORT.filter((r) => !r[0]?.startsWith("Period")))
  assert.equal(none.ok, false)
  assert.equal(readXlsxRows(strToU8("not a zip")).ok, false)
})

test("value parsers: UK dates, money, durations, statuses", () => {
  assert.equal(parseUkDate("21 Dec 2026"), "2026-12-21")
  assert.equal(parseUkDate("31/02/2026"), null)
  assert.equal(parseMoneyPence("£1,234.50"), 123450)
  assert.equal(parseMoneyPence("abc"), null)
  assert.equal(parseDurationMinutes("24h 30m"), 1470)
  assert.equal(parseDurationMinutes("30:15"), 1815)
  assert.equal(parseDurationMinutes("38.5"), 2310)
  assert.equal(parseDurationMinutes(""), null)
  assert.equal(classifyStatus("No-show"), "no-show")
  assert.equal(classifyStatus("Cancelled by client"), "cancelled")
})

test("occupancy inputs are taken exactly as exported, Total row skipped", () => {
  const rows = readXlsxRows(xlsx(OCCUPANCY))
  assert.ok(rows.ok)
  const occ = parseOccupancy(rows.value)
  assert.ok(occ.ok)
  assert.deepEqual(occ.value, [
    { staffName: "Cosmin Focsa", visitMinutes: 1470, workingMinutes: 2400, occupancyPercent: 61 },
    { staffName: "Mario", visitMinutes: 1815, workingMinutes: 2310, occupancyPercent: 78 },
    { staffName: "Wendy", visitMinutes: 600, workingMinutes: 1200, occupancyPercent: 50 },
  ])
  assert.equal(parseOccupancy([["Name", "Hours"]]).ok, false)
})

test("import lines join takings + occupancy; utilisation uses the app's existing formula", () => {
  const occ = parseOccupancy(OCCUPANCY)
  assert.ok(occ.ok)
  const lines = buildImportLines(parsed(), occ.value, [
    { id: 1, name: "Cosmin Focsa" },
    { id: 2, name: "Mario Rossi" },
  ])
  assert.equal(lines.length, 3)
  const wendy = lines.find((l) => l.staffName === "Wendy")!
  assert.equal(wendy.completedServiceValuePence, 0, "occupancy-only barber has no takings")
  assert.equal(wendy.barberId, null)
  assert.equal(lines[0].barberId, 1)
  assert.equal(lines[1].barberId, 2, "unique first-name match")
  const u = computeUtilisation({ availableMinutes: lines[0].workingMinutes!, bookedMinutes: lines[0].visitMinutes, reservationMinutes: null })
  assert.equal(u.occupiedMinutes, 1470)
})

test("staff matching never guesses between two candidates", () => {
  assert.deepEqual(matchStaff("Luke", [{ id: 1, name: "Luke A" }, { id: 2, name: "Luke B" }]), { barberId: null, how: "ambiguous" })
  assert.equal(matchStaff("Nobody", [{ id: 1, name: "Luke" }]).how, "none")
})

const line = parseAppointmentsReport(REPORT)
const lines = line.ok ? buildImportLines(line.value, [], []) : []

test("re-import replaces the previous unconfirmed import", () => {
  const d = decideImport({ state: { confirmed: false, locked: false }, weekEnding: "2026-12-26", todayIso: "2026-12-29", lines, previousUnconfirmedRows: 2 })
  assert.deepEqual(d, { ok: true, replacesPrevious: true })
  const first = decideImport({ state: { confirmed: false, locked: false }, weekEnding: "2026-12-26", todayIso: "2026-12-29", lines, previousUnconfirmedRows: 0 })
  assert.deepEqual(first, { ok: true, replacesPrevious: false })
})

test("confirmed and locked weeks are never touched", () => {
  const conf = decideImport({ state: { confirmed: true, locked: false }, weekEnding: "2026-12-26", todayIso: "2026-12-29", lines, previousUnconfirmedRows: 2 })
  assert.equal(conf.ok, false)
  assert.equal(!conf.ok && conf.reason, "confirmed")
  const locked = decideImport({ state: { confirmed: false, locked: true }, weekEnding: "2026-12-26", todayIso: "2026-12-29", lines, previousUnconfirmedRows: 2 })
  assert.equal(!locked.ok && locked.reason, "locked")
  const future = decideImport({ state: { confirmed: false, locked: false }, weekEnding: "2027-01-09", todayIso: "2026-12-29", lines, previousUnconfirmedRows: 0 })
  assert.equal(!future.ok && future.reason, "future")
})

test("store: replace deletes unconfirmed rows only, re-checks state inside the transaction, never confirms", () => {
  const src = readFileSync("lib/booksy/import.ts", "utf8")
  const save = src.slice(src.indexOf("export async function saveImport"))
  assert.ok(save.includes("db.transaction"))
  assert.ok(save.indexOf("loadSiteWeekState(input.siteId, input.weekEnding, tx)") < save.indexOf(".delete(booksyWeeklyImports)"))
  const del = save.slice(save.indexOf(".delete(booksyWeeklyImports)"), save.indexOf("const importId"))
  assert.ok(del.includes('eq(booksyWeeklyImports.status, "unconfirmed")'))
  assert.ok(save.includes('status: "unconfirmed"'))
  assert.ok(!/siteConfirmations|weeklyTakings|weekly_takings/.test(save), "import writes only its own table")
  assert.ok(!/insert\(siteConfirmations\)|update\(siteConfirmations\)/.test(src))
  const sql = readFileSync("scripts/booksy-weekly-import.sql", "utf8")
  assert.match(sql, /check \(status = 'unconfirmed'\)/i)
})

test("wording: labelled unconfirmed, UK dates, no RAG or Critical", () => {
  assert.equal(BOOKSY_IMPORT_LABEL, "From Booksy import — unconfirmed")
  for (const f of [
    "lib/booksy/import-shared.ts",
    "app/booksy-import/page.tsx",
    "app/booksy-import/actions.ts",
    "components/booksy/booksy-import-form.tsx",
    "components/booksy/booksy-import-history.tsx",
  ]) {
    const s = readFileSync(f, "utf8")
    assert.ok(!/critical/i.test(s), `${f} mentions Critical`)
    assert.ok(!/\bRAG\b|rag-(red|amber|green)/.test(s), `${f} uses RAG`)
    assert.ok(!/en-US/.test(s), `${f} uses US dates`)
  }
})

test("no Booksy credentials are read or stored", () => {
  for (const f of ["lib/booksy/import.ts", "app/booksy-import/actions.ts", "scripts/booksy-weekly-import.sql"]) {
    const s = readFileSync(f, "utf8")
    assert.ok(!/BOOKSY_(PASSWORD|TOKEN|API|USER)|password|api[_-]?key/i.test(s), f)
  }
})
