"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import {
  bookingIdsInRows,
  buildImportLines,
  parseAppointmentsReport,
  parseDurationMinutes,
  parseOccupancy,
  parsePercent,
  type OutOfWeekRow,
  readXlsxRows,
  type AppointmentsReport,
  type ImportLine,
  type OccupancyRow,
} from "@/lib/booksy/import-shared"
import { booksyImportWriteBlock, loadSiteBarbers, loadSiteWeekState, saveImport } from "@/lib/booksy/import"

const MAX_FILE_BYTES = 3 * 1024 * 1024

export type BooksyImportState = {
  ok: boolean
  error?: string
  message?: string
  preview?: {
    siteId: number
    businessName: string | null
    businessAddress: string | null
    periodFrom: string
    periodTo: string
    weekEnding: string
    warnings: string[]
    lines: ImportLine[]
    rowsInFile: number
    outOfWeek: OutOfWeekRow[]
    confirmed: boolean
    locked: boolean
    barberNames: Record<number, string>
  }
}

async function readXlsx(file: FormDataEntryValue | null, label: string) {
  if (!(file instanceof File) || file.size === 0) return { ok: false as const, error: `Choose the ${label} file.` }
  if (file.size > MAX_FILE_BYTES) return { ok: false as const, error: `The ${label} file is larger than 3 MB.` }
  return readXlsxRows(new Uint8Array(await file.arrayBuffer()))
}

/** Occupancy figures typed on the screen, keyed by Booksy staff name. Blank = not given. */
function enteredOccupancy(form: FormData): Map<string, OccupancyRow> {
  const out = new Map<string, OccupancyRow>()
  for (const [key, value] of form.entries()) {
    const m = key.match(/^occ_(visit|work|pct)::(.+)$/)
    if (!m || typeof value !== "string") continue
    const row = out.get(m[2]) ?? { staffName: m[2], visitMinutes: null, workingMinutes: null, occupancyPercent: null }
    if (m[1] === "pct") row.occupancyPercent = value.trim() ? parsePercent(value) : null
    else if (m[1] === "visit") row.visitMinutes = parseDurationMinutes(value)
    else row.workingMinutes = parseDurationMinutes(value)
    out.set(m[2], row)
  }
  return out
}

export async function booksyImportAction(_prev: BooksyImportState, form: FormData): Promise<BooksyImportState> {
  const user = await requireUser()
  if (!(isHrUser(user) || user.canViewDashboard)) return { ok: false, error: "Only HR and leaders can import Booksy figures." }

  const siteId = Number(form.get("siteId"))
  if (!Number.isInteger(siteId) || siteId <= 0) return { ok: false, error: "Choose the site this Booksy business belongs to." }

  const appts = await readXlsx(form.get("appointments"), '"Appointments by staff member"')
  if (!appts.ok) return { ok: false, error: appts.error }
  const parsed = parseAppointmentsReport(appts.value)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  const report: AppointmentsReport = parsed.value

  let occupancy: OccupancyRow[] = []
  let occupancySource: "file" | "entered" | "none" = "none"
  const occFile = form.get("occupancy")
  if (occFile instanceof File && occFile.size > 0) {
    const occRows = await readXlsx(occFile, "Staff Occupancy")
    if (!occRows.ok) return { ok: false, error: occRows.error }
    const occ = parseOccupancy(occRows.value)
    if (!occ.ok) return { ok: false, error: occ.error }
    occupancy = occ.value
    occupancySource = "file"
  }
  const entered = enteredOccupancy(form)
  if (entered.size > 0) {
    const byName = new Map(occupancy.map((o) => [o.staffName, o]))
    for (const [name, row] of entered) byName.set(name, row)
    occupancy = Array.from(byName.values())
    if (
      occupancySource === "none" &&
      Array.from(entered.values()).some((r) => r.visitMinutes !== null || r.workingMinutes !== null || r.occupancyPercent != null)
    ) {
      occupancySource = "entered"
    }
  }

  const barbers = await loadSiteBarbers(siteId)
  const lines = buildImportLines(report, occupancy, barbers)
  const state = await loadSiteWeekState(siteId, report.weekEnding)
  const preview: BooksyImportState["preview"] = {
    siteId,
    businessName: report.businessName,
    businessAddress: report.businessAddress,
    periodFrom: report.periodFrom,
    periodTo: report.periodTo,
    weekEnding: report.weekEnding,
    warnings: report.warnings,
    lines,
    rowsInFile: report.rowsInFile,
    outOfWeek: report.outOfWeek,
    confirmed: state.confirmed,
    locked: state.locked,
    barberNames: Object.fromEntries(barbers.map((b) => [b.id, b.name])),
  }

  if (form.get("intent") !== "save") return { ok: true, preview }

  const block = await booksyImportWriteBlock()
  if (block) return { ok: false, error: block, preview }
  const file = form.get("appointments") as File
  const res = await saveImport({
    siteId,
    weekEnding: report.weekEnding,
    periodFrom: report.periodFrom,
    periodTo: report.periodTo,
    businessName: report.businessName,
    sourceFile: file.name.slice(0, 200),
    occupancySource,
    lines,
    outOfWeek: report.outOfWeek,
    bookingIdsInFile: bookingIdsInRows(appts.value),
    barbers,
    mode: "manual",
    user: { id: user.id, name: user.name },
  })
  if (!res.ok) return { ok: false, error: res.error, preview }
  const carried = res.carriedOut
    ? ` ${res.carriedOut} appointment${res.carriedOut === 1 ? "" : "s"} dated after Saturday ${res.carriedOut === 1 ? "was" : "were"} kept for the following week, not this one.`
    : ""
  revalidatePath("/booksy-import")
  revalidatePath(`/sites/${siteId}`)
  return {
    ok: true,
    preview,
    message: res.replaced
      ? `Imported ${res.written} barbers as unconfirmed. The previous unconfirmed import for this week was replaced.${carried}`
      : `Imported ${res.written} barbers as unconfirmed.${carried}`,
  }
}
