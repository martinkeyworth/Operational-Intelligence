/**
 * Builds the HMRC NMW extract files from a loaded report — pure, so the
 * download route and the tests produce identical output.
 */
import { NMW_RESULT_LABEL } from "@/lib/nmw/nmw-shared"
import { POPULATION_CAVEAT, nmwApplies } from "@/lib/nmw/history-shared"
import type { NmwReport } from "@/lib/nmw/server"

/** CSV cell with spreadsheet-formula neutralising. */
export function safeCell(v: unknown): string {
  if (v == null) return ""
  let s = String(v)
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function csv(header: string[], rows: unknown[][]): string {
  return "\uFEFF" + [header, ...rows].map((r) => r.map(safeCell).join(",")).join("\r\n") + "\r\n"
}

const money = (v: number | null | undefined) => (v == null ? "" : v.toFixed(2))

export type ExtractFile = { name: string; content: string }

/** People whose whole record ended before the six-year window are historical and leave the extract. */
export const extractPeople = (report: NmwReport) => report.people.filter((p) => !p.historicalOnly)

export function buildExtractFiles(report: NmwReport): ExtractFile[] {
  const people = extractPeople(report)
  const summary = csv(
    ["Person", "Record in app", "Site", "Active", "Date of birth", "Apprentice start", "Apprentice evidence", "Weeks", "Checked", "Pass", "Zero headroom", "Below NMW", "Insufficient data", "Total shortfall (GBP)", "Main gaps"],
    people.map((p) => [
      p.name,
      p.barberId == null ? "No" : `Yes (#${p.barberId})`,
      p.siteName,
      p.active ? "Yes" : "No",
      p.dateOfBirth ?? "not recorded",
      p.apprenticeStartDate ?? (p.isApprentice ? "not recorded" : ""),
      p.apprenticeEvidence.join("; "),
      p.summary.weeks,
      p.summary.checked,
      p.summary.pass,
      p.summary.zeroHeadroom,
      p.summary.below,
      p.summary.insufficient,
      money(p.summary.shortfall),
      p.summary.topGaps.slice(0, 3).join("; "),
    ]),
  )

  const weeks = csv(
    ["Person", "Source", "Reference", "Period start", "Period end", "Pay date", "Rate basis date", "Age", "Band", "Rate (GBP/h)", "Rate reason", "Hours", "Gross pay", "SSP (excluded)", "Holiday pay (excluded)", "Reducing deductions", "NMW pay", "Effective rate", "Required", "Headroom per hour", "Result", "Shortfall", "Gaps", "Individual confirmed", "Manager confirmed", "HR exception"],
    people.flatMap((p) =>
      p.weeks.map((w) => {
        const ind = w.confirmations.find((c) => c.side === "individual")
        const mgr = w.confirmations.find((c) => c.side === "manager")
        return [
          p.name,
          w.source,
          w.ref,
          w.periodStart ?? "not recorded",
          w.periodEnd ?? "not recorded",
          w.payDate,
          w.basis.basisDate,
          w.basis.age,
          w.bandName,
          money(w.outcome.rate),
          w.basis.reason,
          w.hours,
          money(w.grossPay),
          money(w.ssp),
          money(w.holiday),
          money(w.deductions),
          money(w.outcome.nmwPay),
          w.outcome.effectiveRate == null ? "" : w.outcome.effectiveRate.toFixed(4),
          money(w.outcome.required),
          w.outcome.headroomPerHour == null ? "" : w.outcome.headroomPerHour.toFixed(4),
          NMW_RESULT_LABEL[w.outcome.result],
          money(w.outcome.shortfall),
          w.outcome.gaps.join("; "),
          ind ? `${ind.byName} ${ind.at.slice(0, 10)}${ind.outcome ? ` (${ind.outcome})` : ""}` : "",
          mgr ? `${mgr.byName} ${mgr.at.slice(0, 10)}` : "",
          w.hrException ?? "",
        ]
      }),
    ),
  )

  const periods = csv(
    ["Person", "Record in app", "Kind", "Period", "Status", "In six-year window", "NMW applies", "Source", "Note", "Still needed"],
    people.flatMap((p) =>
      p.periods.filter((x) => x.scope !== "outside").map((x) => [
        p.name,
        p.barberId == null ? "No (shell record)" : `Yes (#${p.barberId})`,
        x.period.kind,
        x.label,
        x.period.status,
        x.scope === "partial" ? `Partly (from ${report.windowStart} only)` : "Yes",
        nmwApplies(x.period.kind) ? "Yes" : "No",
        x.period.source,
        x.period.note ?? "",
        x.gaps.join("; "),
      ]),
    ),
  )

  const evidence = csv(
    ["Person", "Employer", "Tax week", "Pay date", "Role", "Rate checked", "Hours", "Gross", "Net", "YTD", "YTD explanation", "Deductions", "Statutory table", "Band", "Minimum rate", "Minimum pay", "Result", "Zero headroom", "Shortfall", "Correction", "Earlier payslip versions", "Check note", "Source"],
    people.flatMap((p) =>
      p.evidencePoints.filter((x) => x.inWindow).map(({ point: e, check: c }) => [
        p.name,
        e.employer,
        e.taxWeek,
        e.payDate,
        e.role,
        e.rate.toFixed(2),
        e.hours,
        e.gross.toFixed(2),
        e.net?.toFixed(2) ?? "",
        e.ytd?.toFixed(2) ?? "",
        e.ytdNote ?? "",
        e.deductions ?? "",
        c.tableLabel ?? "",
        c.bandName,
        c.minRate?.toFixed(2) ?? "",
        c.minPay?.toFixed(2) ?? "",
        c.result === "PASS" ? "Pass" : NMW_RESULT_LABEL[c.result],
        c.zeroHeadroom ? "Yes" : "No",
        c.shortfall.toFixed(2),
        e.correction ?? "",
        e.versions.map((v) => `${v.label}: ${v.rate.toFixed(2)}/h x ${v.hours}h = ${v.gross.toFixed(2)}`).join(" | "),
        c.note,
        e.source,
      ]),
    ),
  )

  const t = report.totals
  const readme = [
    "Less Than Zero Barbers - National Minimum Wage extract",
    `Generated: ${report.generatedOn}`,
    `Window: ${report.windowStart} to ${report.generatedOn} (six years)`,
    "",
    ...(report.completenessNote ? [report.completenessNote, ""] : []),
    `People: ${t.people}   Pay periods: ${t.weeks}`,
    `Below NMW: ${t.below} (total shortfall GBP ${t.shortfall.toFixed(2)})`,
    `Zero headroom (2p/h or less above the rate): ${t.zeroHeadroom}`,
    `Insufficient data: ${t.insufficient}`,
    "",
    "Files",
    "  summary.csv  one row per person",
    "  weeks.csv    one row per pay period with the rate, hours, pay and result",
    "  periods.csv  employment / apprenticeship periods as stated, and what is still needed",
    "  evidence.csv historical payslips supplied outside the app, each checked, with any rate correction and earlier versions",
    "  (NI numbers are not recorded in this extract.)",
    "",
    "Rules applied",
    "  The rate is fixed on the first day of the pay reference period (or the first day employed).",
    "  Apprentice rate applies under 19, or in the first 12 months of the apprenticeship.",
    "  SSP and holiday pay are excluded. Tax, NI and pension do not reduce NMW pay; other deductions do.",
    "  'Insufficient data' means the period could not be checked - it is not a pass.",
    "",
    POPULATION_CAVEAT,
    "",
  ].join("\r\n")

  return [
    { name: "README.txt", content: readme },
    { name: "summary.csv", content: summary },
    { name: "weeks.csv", content: weeks },
    { name: "periods.csv", content: periods },
    { name: "evidence.csv", content: evidence },
  ]
}
