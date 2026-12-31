// Week 52 (w/e Sat 26 Dec 2026) validation against the two real Booksy
// "Appointments by staff member" exports. The files are not in the repo, so
// these fixtures rebuild them in Booksy's grouped per-staff layout (column A
// empty, data B..P) with the verified per-staff counts and totals.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createHmac, createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { strToU8, zipSync } from "fflate"
import {
  buildImportLines,
  parseAppointmentsReport,
  readXlsxRows,
  shopMismatch,
  takingsPence,
  type AppointmentsReport,
} from "../lib/booksy/import-shared"
import { BOOKSY_FEED_KIND, handleBooksyFeedIntake, memoryBooksyStore } from "../lib/booksy/feed-intake-shared"

type Status = "Completed" | "Cancelled" | "No-show"
type Appt = {
  dateTime: string
  bookingId: string
  service: string
  client: string
  value: number
  addons: number
  status: Status
  revenueNet?: number
  tax?: number
  totalRevenue?: number
}
type Block = { header: string; appts: Appt[] }

const HEADERS = [
  "",
  "",
  "Date & Time",
  "Booking ID",
  "Main category",
  "Service",
  "Client",
  "Service length",
  "Service value",
  "Add-ons value",
  "Revenue net",
  "Discount",
  "Tax",
  "Tip amount",
  "Total revenue",
  "Status",
]

/** n whole-pound values summing to total. */
function split(total: number, n: number): number[] {
  if (n === 0) return []
  const base = Math.floor(total / n)
  return Array.from({ length: n }, (_, i) => base + (i < total - base * n ? 1 : 0))
}

let bookingSeq = 164000000
const DAYS = ["12/21/26", "12/22/26", "12/23/26", "12/24/26"]
const TIMES = ["9:00 AM", "10:15 AM", "11:30 AM", "12:15 PM", "1:40 PM", "3:00 PM", "4:20 PM", "5:45 PM"]

function appts(staff: string, status: Status, count: number, value: number, addons: number, dates = DAYS): Appt[] {
  const v = split(value, count)
  const a = split(addons, count)
  return v.map((val, i) => ({
    dateTime: `${dates[i % dates.length]} ${TIMES[i % TIMES.length]}`,
    bookingId: String(++bookingSeq),
    service: "Skin Fade",
    client: `${staff} client ${status[0]}${i + 1}`,
    value: val,
    addons: a[i],
    status,
  }))
}

function grid(shopLine: string, blocks: Block[]): string[][] {
  const rows: string[][] = []
  for (const b of blocks) {
    rows.push(["", b.header], [], ["", shopLine], ["", "Period from 12/21/26 to 12/27/26"], [], HEADERS.slice(1).map((h, i) => (i === 0 ? "" : h)))
    rows[rows.length - 1].unshift("")
    let sv = 0
    let ad = 0
    let rn = 0
    let tx = 0
    let tr = 0
    b.appts.forEach((x, i) => {
      sv += x.value
      ad += x.addons
      rn += x.revenueNet ?? 0
      tx += x.tax ?? 0
      tr += x.totalRevenue ?? 0
      rows.push([
        "",
        String(i + 1),
        x.dateTime,
        x.bookingId,
        "Hair",
        x.service,
        x.client,
        "00h:40min",
        String(x.value),
        String(x.addons),
        String(x.revenueNet ?? 0),
        "0",
        String(x.tax ?? 0),
        "0",
        String(x.totalRevenue ?? 0),
        x.status,
      ])
    })
    // Booksy's own Total row: every status, every date in the file.
    rows.push(["", "Total", "", "", "", "", "", "", String(sv), String(ad), String(Math.round(rn * 100) / 100), "0", String(Math.round(tx * 100) / 100), "0", String(tr), ""])
    rows.push([])
  }
  return rows
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
const col = (i: number) => String.fromCharCode(65 + i)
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

// ---------------------------------------------------------------- Soresby (180 rows, 149 Completed)

const MARIO_SUNDAY: Appt = {
  dateTime: "12/27/26 11:00 AM",
  bookingId: "164072640",
  service: "Signature Fade",
  client: "Chris Keen",
  value: 33,
  addons: 0,
  status: "Completed",
}
const LEWIS_NO_SHOW: Appt = {
  dateTime: "12/24/26 11:00 AM",
  bookingId: "164050001",
  service: "Skin Fade",
  client: "Aryan c",
  value: 28,
  addons: 0,
  status: "No-show",
  revenueNet: 23.33,
  tax: 4.67,
  totalRevenue: 28,
}

const SORESBY_BLOCKS: Block[] = [
  { header: "Alex - Senior Barber", appts: [...appts("Alex", "Completed", 21, 594, 0), ...appts("Alex", "Cancelled", 2, 56, 0), ...appts("Alex", "No-show", 2, 56, 0)] },
  {
    header: "Cosmin - Owner",
    appts: [
      ...appts("Cosmin", "Completed", 31, 858, 125),
      ...appts("Cosmin", "Cancelled", 3, 81, 0, ["12/25/26"]),
      ...appts("Cosmin", "No-show", 2, 54, 0),
    ],
  },
  { header: "Ellis - Barber", appts: [...appts("Ellis", "Completed", 10, 215, 15), ...appts("Ellis", "Cancelled", 3, 84, 0)] },
  {
    header: "Lewis - Barber",
    appts: [...appts("Lewis", "Completed", 24, 688, 0), LEWIS_NO_SHOW, ...appts("Lewis", "Cancelled", 2, 56, 0), ...appts("Lewis", "No-show", 2, 56, 0)],
  },
  { header: "Luke - Senior Barber", appts: appts("Luke", "Cancelled", 1, 25, 0) },
  {
    header: "Mario - Manager",
    appts: [...appts("Mario", "Completed", 41, 1151, 158), MARIO_SUNDAY, ...appts("Mario", "Cancelled", 5, 150, 0), ...appts("Mario", "No-show", 3, 90, 0)],
  },
  { header: "Ravi - Senior Barber", appts: [...appts("Ravi", "Completed", 21, 606, 98), ...appts("Ravi", "Cancelled", 3, 84, 0), ...appts("Ravi", "No-show", 2, 56, 0)] },
]
const SORESBY_SHOP = "LESS THAN ZERO - Chesterfield, 7 Soresby Street, S40 1JW"
const SORESBY = grid(SORESBY_SHOP, SORESBY_BLOCKS)

// ---------------------------------------------------------------- Woodseats (89 rows, 79 Completed)

const WOODSEATS_BLOCKS: Block[] = [
  { header: "Logan - Apprentice", appts: [...appts("Logan", "Completed", 25, 168, 17), ...appts("Logan", "Cancelled", 2, 60, 0), ...appts("Logan", "No-show", 1, 30, 0)] },
  { header: "Luke - Manager", appts: [...appts("Luke", "Completed", 34, 959, 126), ...appts("Luke", "Cancelled", 3, 90, 0), ...appts("Luke", "No-show", 1, 30, 0)] },
  { header: "Wendy - Barber", appts: [...appts("Wendy", "Completed", 20, 517, 26), ...appts("Wendy", "Cancelled", 2, 42, 0), ...appts("Wendy", "No-show", 1, 20, 0)] },
]
const WOODSEATS_SHOP = "LESS THAN ZERO - Woodseats, 623 Chesterfield Road, S8 0RX, Sheffield"
const WOODSEATS = grid(WOODSEATS_SHOP, WOODSEATS_BLOCKS)

// ---------------------------------------------------------------- helpers

const allAppts = (blocks: Block[]) => blocks.flatMap((b) => b.appts)
const sum = (xs: Appt[], f: (a: Appt) => number) => xs.reduce((s, a) => s + f(a), 0)

function parse(g: string[][]): AppointmentsReport {
  const rows = readXlsxRows(xlsx(g))
  assert.ok(rows.ok, rows.ok ? "" : rows.error)
  const r = parseAppointmentsReport(rows.value)
  assert.ok(r.ok, r.ok ? "" : r.error)
  return r.value
}
const staff = (r: AppointmentsReport, name: string) => {
  const s = r.staff.find((x) => x.staffName === name)
  assert.ok(s, `staff ${name} present`)
  return s
}
const P = (pounds: number) => Math.round(pounds * 100)

// ---------------------------------------------------------------- fixtures match the verified file figures

test("fixtures reproduce the real files' raw figures", () => {
  const s = allAppts(SORESBY_BLOCKS)
  assert.equal(s.length, 180)
  assert.equal(s.filter((a) => a.status === "Completed").length, 149)
  assert.equal(sum(s.filter((a) => a.status === "Completed"), (a) => a.value), 4145)
  assert.equal(sum(s, (a) => a.value), 5021)
  assert.equal(sum(s.filter((a) => a.status === "Completed"), (a) => a.addons), 396)
  assert.equal(s.filter((a) => a.dateTime.startsWith("12/25/26")).length, 3)
  assert.equal(s.filter((a) => a.dateTime.startsWith("12/26/26")).length, 0)
  const w = allAppts(WOODSEATS_BLOCKS)
  assert.equal(w.length, 89)
  assert.equal(w.filter((a) => a.status === "Completed").length, 79)
  assert.equal(sum(w.filter((a) => a.status === "Completed"), (a) => a.value), 1644)
  assert.equal(sum(w, (a) => a.value), 1916)
  assert.equal(sum(w.filter((a) => a.status === "Completed"), (a) => a.addons), 169)
})

// ---------------------------------------------------------------- parser

test("grouped layout: shop, period (MM/DD/YY, Mon–Sun) and app week ending Sat 26 Dec", () => {
  const r = parse(SORESBY)
  assert.equal(r.periodFrom, "2026-12-21")
  assert.equal(r.periodTo, "2026-12-27")
  assert.equal(r.weekEnding, "2026-12-26")
  assert.equal(r.dateOrder, "mdy")
  assert.equal(r.rowsInFile, 180)
  assert.deepEqual(
    r.staff.map((s) => s.staffName),
    ["Alex", "Cosmin", "Ellis", "Lewis", "Luke", "Mario", "Ravi"],
  )
  assert.equal(staff(r, "Alex").staffLabel, "Alex - Senior Barber")
  assert.equal(shopMismatch(r, 1), null)
  assert.match(shopMismatch(r, 3) ?? "", /Soresby/)
})

test("Soresby w/e 26 Dec: Completed-only Service + Add-ons, per staff", () => {
  const r = parse(SORESBY)
  const expected: [string, number, number, number][] = [
    ["Alex", 21, 594, 0],
    ["Cosmin", 31, 858, 125],
    ["Ellis", 10, 215, 15],
    ["Lewis", 24, 688, 0],
    ["Luke", 0, 0, 0],
    ["Mario", 41, 1151, 158],
    ["Ravi", 21, 606, 98],
  ]
  for (const [name, count, value, addons] of expected) {
    const s = staff(r, name)
    assert.equal(s.completedCount, count, `${name} completed`)
    assert.equal(s.completedServiceValuePence, P(value), `${name} service value`)
    assert.equal(s.completedAddonsPence, P(addons), `${name} add-ons`)
  }
  assert.equal(staff(r, "Luke").cancelledCount, 1)
  const completed = r.staff.reduce((n, s) => n + s.completedCount, 0)
  const value = r.staff.reduce((n, s) => n + s.completedServiceValuePence, 0)
  const addons = r.staff.reduce((n, s) => n + s.completedAddonsPence, 0)
  assert.equal(completed, 148)
  assert.equal(value, P(4112))
  assert.equal(addons, P(396))
  assert.equal(r.staff.reduce((n, s) => n + takingsPence(s), 0), P(4508))
})

test("Sunday boundary row (Mario 27 Dec, 164072640) is excluded and carried to w/e 2 Jan", () => {
  const r = parse(SORESBY)
  assert.equal(r.outOfWeek.length, 1)
  const [sun] = r.outOfWeek
  assert.equal(sun.staffName, "Mario")
  assert.equal(sun.bookingId, "164072640")
  assert.equal(sun.date, "2026-12-27")
  assert.equal(sun.service, "Signature Fade")
  assert.equal(sun.status, "completed")
  assert.equal(sun.serviceValuePence, P(33))
  assert.equal(sun.weekEnding, "2027-01-02")
  assert.ok(!JSON.stringify(sun).includes("Chris Keen"), "client names are never kept")
  // Before the exclusion the file had Mario 42 / £1,184.
  assert.equal(staff(r, "Mario").completedCount + 1, 42)
  assert.equal(staff(r, "Mario").completedServiceValuePence + sun.serviceValuePence, P(1184))
})

test("Total-row trap: Booksy's per-staff Total (all statuses) is never takings", () => {
  const r = parse(SORESBY)
  const mario = staff(r, "Mario")
  assert.equal(mario.booksyTotalRowPence, P(1151 + 33 + 150 + 90))
  assert.notEqual(mario.completedServiceValuePence, mario.booksyTotalRowPence)
  const fileTotal = r.staff.reduce((n, s) => n + (s.booksyTotalRowPence ?? 0), 0)
  assert.equal(fileTotal, P(5021), "Total rows sum all statuses")
  assert.notEqual(r.staff.reduce((n, s) => n + s.completedServiceValuePence, 0), fileTotal)
})

test("Revenue columns never feed takings (Lewis's No-show with Revenue net £23.33 adds nothing)", () => {
  const r = parse(SORESBY)
  const lewis = staff(r, "Lewis")
  assert.equal(lewis.noShowCount, 3)
  assert.equal(takingsPence(lewis), P(688))
  const src = readFileSync("lib/booksy/import-shared.ts", "utf8")
  assert.ok(!/cols\.revenue\]/.test(src))
})

test("Woodseats w/e 26 Dec: per staff, no boundary rows", () => {
  const r = parse(WOODSEATS)
  assert.equal(r.weekEnding, "2026-12-26")
  assert.equal(r.rowsInFile, 89)
  assert.equal(r.outOfWeek.length, 0)
  assert.equal(shopMismatch(r, 3), null)
  assert.match(shopMismatch(r, 1) ?? "", /Woodseats/)
  const expected: [string, number, number, number][] = [
    ["Logan", 25, 168, 17],
    ["Luke", 34, 959, 126],
    ["Wendy", 20, 517, 26],
  ]
  for (const [name, count, value, addons] of expected) {
    const s = staff(r, name)
    assert.equal(s.completedCount, count, `${name} completed`)
    assert.equal(s.completedServiceValuePence, P(value), `${name} service value`)
    assert.equal(s.completedAddonsPence, P(addons), `${name} add-ons`)
  }
  assert.equal(r.staff.reduce((n, s) => n + s.completedCount, 0), 79)
  assert.equal(r.staff.reduce((n, s) => n + s.completedServiceValuePence, 0), P(1644))
  assert.equal(r.staff.reduce((n, s) => n + takingsPence(s), 0), P(1813))
  assert.equal(r.staff.reduce((n, s) => n + (s.booksyTotalRowPence ?? 0), 0), P(1916))
})

// ---------------------------------------------------------------- end-to-end store behaviour

const SORESBY_BARBERS = [
  { id: 1, name: "Cosmin Focsa" },
  { id: 2, name: "Mario" },
  { id: 3, name: "Ravi Bhachoo" },
  { id: 7, name: "Lewis" },
  { id: 5, name: "Alex" },
  { id: 15, name: "Ellis Siddall" },
]
const WOODSEATS_BARBERS = [
  { id: 4, name: "Luke Dilly" },
  { id: 10, name: "Logan" },
  { id: 8, name: "Wendy" },
]
const SECRET = "test-crawl-secret"
const NOW = Date.parse("2027-01-02T19:50:00Z")

function signed(body: object) {
  const raw = JSON.stringify(body)
  const ts = String(Math.floor(NOW / 1000))
  const sig = "sha256=" + createHmac("sha256", SECRET).update(`${ts}.${raw}`).digest("hex")
  return { raw, ts, sig, sha: createHash("sha256").update(raw).digest("hex") }
}

function send(store: ReturnType<typeof memoryBooksyStore>, body: object, over: Partial<{ sig: string; secret: string | undefined }> = {}) {
  const s = signed(body)
  return handleBooksyFeedIntake({
    rawBody: s.raw,
    timestamp: s.ts,
    signature: over.sig ?? s.sig,
    contentType: "application/json",
    secret: "secret" in over ? over.secret : SECRET,
    nowMs: NOW,
    bodySha256: s.sha,
    store,
  })
}

const b64 = (g: string[][]) => Buffer.from(xlsx(g)).toString("base64")

test("manual path: both shops import UNCONFIRMED; re-import replaces the previous unconfirmed import", async () => {
  const store = memoryBooksyStore({ todayIso: "2026-12-31", barbers: { 1: SORESBY_BARBERS, 3: WOODSEATS_BARBERS } })
  const save = async (g: string[][], siteId: number, barbers: typeof SORESBY_BARBERS) => {
    const r = parse(g)
    const rows = readXlsxRows(xlsx(g))
    assert.ok(rows.ok)
    return store.save({
      siteId,
      weekEnding: r.weekEnding,
      periodFrom: r.periodFrom,
      periodTo: r.periodTo,
      businessName: r.businessName,
      sourceFile: null,
      occupancySource: "none",
      lines: buildImportLines(r, [], barbers),
      outOfWeek: r.outOfWeek,
      bookingIdsInFile: new Set(),
      barbers,
      mode: "manual",
      user: { id: "u", name: "HR" },
    })
  }
  const a = await save(SORESBY, 1, SORESBY_BARBERS)
  assert.ok(a.ok)
  assert.equal(a.written, 7)
  assert.equal(a.carriedOut, 1)
  const b = await save(WOODSEATS, 3, WOODSEATS_BARBERS)
  assert.ok(b.ok)
  assert.equal(b.written, 3)
  assert.ok(store.rows.every((r) => r.status === "unconfirmed"))
  const again = await save(SORESBY, 1, SORESBY_BARBERS)
  assert.ok(again.ok)
  assert.equal(again.replaced, 7)
  assert.equal(store.rows.filter((r) => r.siteId === 1).length, 7, "replaced, not duplicated")
  const soresbyTakings = store.rows.filter((r) => r.siteId === 1).reduce((n, r) => n + takingsPence(r), 0)
  assert.equal(soresbyTakings, P(4508))
  assert.equal(store.carried.size, 1, "the Sunday row is held once for w/e 2 Jan")
})

test("confirmed weeks are never overwritten by either path", async () => {
  const store = memoryBooksyStore({ todayIso: "2026-12-31", state: () => ({ confirmed: true, locked: false }) })
  const res = await send(store, { kind: BOOKSY_FEED_KIND, shop: "soresby", fileBase64: b64(SORESBY) })
  assert.equal(res.status, 409)
  assert.equal(store.rows.length, 0)
})

test("automatic feed: signed delivery creates the same unconfirmed rows, stores occupancy %, re-send skipped", async () => {
  const store = memoryBooksyStore({ todayIso: "2027-01-02", barbers: { 1: SORESBY_BARBERS, 3: WOODSEATS_BARBERS } })
  const body = {
    kind: BOOKSY_FEED_KIND,
    shop: "soresby",
    weekEnding: "2026-12-26",
    fileName: "appointments-soresby-2026-w52.xlsx",
    fileBase64: b64(SORESBY),
    occupancy: [
      { staff: "Mario", occupancyPercent: 81.5 },
      { staff: "Cosmin", occupancyPercent: "74%" },
      { staff: "Luke", occupancyPercent: null },
    ],
  }
  const first = await send(store, body)
  assert.equal(first.status, 201, JSON.stringify(first.body))
  assert.equal(first.body.status, "unconfirmed")
  assert.equal(first.body.rowsInFile, 180)
  assert.equal(first.body.completed, 148)
  assert.equal(first.body.takingsPence, P(4508))
  assert.deepEqual(first.body.carriedToOtherWeeks, [{ staff: "Mario", date: "2026-12-27", bookingId: "164072640", weekEnding: "2027-01-02" }])
  assert.equal(first.body.occupancyMatched, 2)
  const rows = store.rows.filter((r) => r.siteId === 1)
  assert.equal(rows.length, 7)
  assert.ok(rows.every((r) => r.status === "unconfirmed" && r.source === "feed"))
  assert.equal(rows.find((r) => r.staffName === "Mario")!.occupancyPercent, 81.5)
  assert.equal(rows.find((r) => r.staffName === "Cosmin")!.occupancyPercent, 74)
  assert.equal(rows.find((r) => r.staffName === "Luke")!.occupancyPercent, null)

  const resend = await send(store, body)
  assert.equal(resend.status, 200)
  assert.equal(resend.body.result, "duplicate")
  assert.equal(store.rows.filter((r) => r.siteId === 1).length, 7, "never duplicated")
  assert.deepEqual(
    store.deliveries.map((d) => d.result),
    ["stored", "duplicate"],
  )

  const w = await send(store, { kind: BOOKSY_FEED_KIND, shop: "woodseats", fileBase64: b64(WOODSEATS) })
  assert.equal(w.status, 201)
  assert.equal(w.body.takingsPence, P(1813))
  assert.equal(w.body.completed, 79)
})

test("automatic feed: auth and shop checks", async () => {
  const store = memoryBooksyStore({ todayIso: "2027-01-02" })
  const body = { kind: BOOKSY_FEED_KIND, shop: "soresby", fileBase64: b64(SORESBY) }
  assert.equal((await send(store, body, { sig: "sha256=" + "0".repeat(64) })).status, 401)
  assert.equal((await send(store, body, { secret: undefined })).status, 503, "secret unset → intake off, as the social feed intake")
  const wrongShop = await send(store, { kind: BOOKSY_FEED_KIND, shop: "woodseats", fileBase64: b64(SORESBY) })
  assert.equal(wrongShop.status, 409)
  const wrongWeek = await send(store, { ...body, weekEnding: "2027-01-02" })
  assert.equal(wrongWeek.status, 409)
  assert.equal((await send(store, { ...body, shop: "cavendish" })).status, 400)
  assert.equal(store.rows.length, 0)
  const blocked = memoryBooksyStore({ todayIso: "2027-01-02", block: "Booksy import is not switched on yet." })
  assert.equal((await send(blocked, body)).status, 503)
})

test("next week's file picks up the carried Sunday row once", async () => {
  const store = memoryBooksyStore({ todayIso: "2027-01-02", barbers: { 1: SORESBY_BARBERS } })
  await send(store, { kind: BOOKSY_FEED_KIND, shop: "soresby", fileBase64: b64(SORESBY) })
  const next = grid(SORESBY_SHOP, [{ header: "Mario - Manager", appts: [{ ...MARIO_SUNDAY, dateTime: "12/28/26 10:00 AM", bookingId: "164090000", client: "X" }] }]).map((r) =>
    r[1]?.startsWith("Period") ? ["", "Period from 12/28/26 to 01/03/27"] : r,
  )
  const res = await send(store, { kind: BOOKSY_FEED_KIND, shop: "soresby", fileBase64: b64(next) })
  assert.equal(res.status, 201, JSON.stringify(res.body))
  assert.equal(res.body.weekEnding, "2027-01-02")
  assert.equal(res.body.carriedInFromEarlierFile, 1)
  const mario = store.rows.find((r) => r.weekEnding === "2027-01-02" && r.staffName === "Mario")!
  assert.equal(mario.completedCount, 2)
  assert.equal(mario.completedServiceValuePence, P(66))
})

test("route uses the crawl intake secret and never auto-confirms", () => {
  const route = readFileSync("app/api/booksy/feed-intake/route.ts", "utf8")
  assert.match(route, /CRAWL_INTAKE_SECRET/)
  assert.ok(!/BOOKSY_.*SECRET/.test(route), "no new secret")
  const store = readFileSync("lib/booksy/import.ts", "utf8")
  assert.ok(!/status: "confirmed"/.test(store))
})
