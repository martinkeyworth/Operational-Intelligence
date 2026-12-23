import { test } from "node:test"
import assert from "node:assert/strict"
import { buildExtractFiles, safeCell } from "@/lib/nmw/extract-shared"
import { summarise, wageWeekToPersonWeek, type RawPerson } from "@/lib/nmw/compute-shared"
import type { NmwReport } from "@/lib/nmw/server"

const jake: RawPerson = {
  barberId: 17,
  name: "Jake Wright",
  active: true,
  suspended: false,
  role: "Apprentice",
  siteName: "Soresby",
  leavingDate: null,
  employmentType: null,
  employmentEvidenced: false,
  dateOfBirth: "2007-08-23",
  isApprentice: true,
  apprenticeStartDate: "2026-10-26",
}

function report(): NmwReport {
  const lines = ["2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23"].map((date) => ({ date, kind: "worked", paidMins: 240, amount: 32 }))
  const w = wageWeekToPersonWeek(jake, { weekEnding: "2026-10-24", lines, grossPay: 128, hoursStatus: "confirmed" }, "2026-10-20", [], null)
  const weeks = [w]
  return {
    generatedOn: "2026-12-23",
    windowStart: "2020-12-23",
    completenessNote: null,
    people: [
      {
        barberId: 17,
        name: "Jake Wright",
        siteName: "Soresby",
        active: true,
        dateOfBirth: jake.dateOfBirth,
        apprenticeStartDate: jake.apprenticeStartDate,
        isApprentice: true,
        apprenticeEvidence: ["apprentice-flag"],
        historicalOnly: false,
        weeks,
        summary: summarise(weeks),
        periods: [],
        evidencePoints: [],
      },
    ],
    totals: { people: 1, weeks: 1, below: 1, zeroHeadroom: 0, insufficient: 0, shortfall: summarise(weeks).shortfall },
  }
}

test("extract has the five files", () => {
  assert.deepEqual(buildExtractFiles(report()).map((f) => f.name), ["README.txt", "summary.csv", "weeks.csv", "periods.csv", "evidence.csv"])
})

test("week before the apprenticeship starts is checked at the 18-20 rate and shows the shortfall", () => {
  const weeks = buildExtractFiles(report()).find((f) => f.name === "weeks.csv")!.content
  const row = weeks.split("\r\n")[1]
  assert.match(row, /Below NMW/)
  assert.match(row, /10\.85/)
  assert.match(row, /45\.60/)
})

test("cells that look like formulas are neutralised; negative numbers are not", () => {
  assert.equal(safeCell("=HYPERLINK(1)"), "'=HYPERLINK(1)")
  assert.equal(safeCell("-1.50"), "-1.50")
  assert.equal(safeCell('a,"b"'), '"a,""b"""')
})

test("README states insufficient data is not a pass and carries the population caveat", () => {
  const readme = buildExtractFiles(report())[0].content
  assert.match(readme, /not a pass/)
  assert.match(readme, /payroll \/ accountant history/)
})
