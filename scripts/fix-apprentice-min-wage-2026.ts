// One-off correction (Dec 2026): the Apprentice minimum-wage band was entered
// effective 5 Apr 2026, but every band changed on 1 Apr 2026. Rather than edit
// or delete the original row (which is part of the audit history), this adds
// an Apprentice £8.00 rate effective 1 Apr 2026 and logs the correction, then
// refreshes the stored minimum-wage checks on wage records. Hours, pay and
// payments are not touched. Safe to re-run.
//
//   pnpm exec tsx scripts/fix-apprentice-min-wage-2026.ts
import { and, eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { apprenticeWageRecords, hrAuditLog, minimumWageRates } from "@/lib/db/schema"
import { checkMinimumWage, type WageLine } from "@/lib/wages-shared"

const EFFECTIVE_FROM = "2026-04-01"
const RATE = "8.00"

async function main() {
  const [existing] = await db
    .select({ id: minimumWageRates.id })
    .from(minimumWageRates)
    .where(and(eq(minimumWageRates.band, "apprentice"), eq(minimumWageRates.effectiveFrom, EFFECTIVE_FROM)))

  if (existing) {
    console.log(`Apprentice rate from ${EFFECTIVE_FROM} already present (id ${existing.id}).`)
  } else {
    // set_by_user_id is required; attribute to whoever entered the original
    // apprentice rate, and say in the name that this is a system correction.
    const [original] = await db
      .select({ setByUserId: minimumWageRates.setByUserId, setByName: minimumWageRates.setByName })
      .from(minimumWageRates)
      .where(and(eq(minimumWageRates.band, "apprentice"), eq(minimumWageRates.effectiveFrom, "2026-04-05")))
    if (!original) throw new Error("Original apprentice rate (5 Apr 2026) not found; nothing to correct.")
    const [row] = await db
      .insert(minimumWageRates)
      .values({
        band: "apprentice",
        hourlyRate: RATE,
        effectiveFrom: EFFECTIVE_FROM,
        reason: "Correction: align with 1 Apr 2026 national minimum wage change",
        setByUserId: original.setByUserId,
        setByName: `System correction (original by ${original.setByName})`,
      })
      .returning({ id: minimumWageRates.id })
    await db.insert(hrAuditLog).values({
      barberId: null,
      entity: "minimum_wage_rate",
      entityId: String(row.id),
      action: "correct",
      summary: `Apprentice minimum wage £${RATE}/hr now effective ${EFFECTIVE_FROM} to match the other bands (original 5 Apr 2026 entry kept).`,
      detail: { band: "apprentice", hourlyRate: RATE, effectiveFrom: EFFECTIVE_FROM, supersedesFrom: "2026-04-05" },
      actorUserId: null,
      actorName: "System",
    })
    console.log(`Added apprentice rate id ${row.id} from ${EFFECTIVE_FROM}.`)
  }

  // Refresh stored checks only (mirrors recheckMinimumWage in lib/wages.ts,
  // which is server-only and can't be imported from a script).
  const [records, minimums, people] = await Promise.all([
    db.select().from(apprenticeWageRecords),
    db.select().from(minimumWageRates),
    db.query.barbers.findMany({
      columns: { id: true, dateOfBirth: true, isApprentice: true, apprenticeStartDate: true },
    }),
  ])
  const byId = new Map(people.map((p) => [p.id, p]))
  let changed = 0
  for (const r of records) {
    const p = byId.get(r.barberId)
    const profile = {
      dateOfBirth: p?.dateOfBirth ? String(p.dateOfBirth) : null,
      isApprentice: Boolean(p?.isApprentice),
      apprenticeStartDate: p?.apprenticeStartDate ? String(p.apprenticeStartDate) : null,
    }
    const before = { issues: r.issues, below: r.belowMinimum }
    const result = checkMinimumWage((r.lines as WageLine[]) ?? [], profile, minimums)
    if (
      JSON.stringify(result.lines) === JSON.stringify(r.lines) &&
      JSON.stringify(result.issues) === JSON.stringify(r.issues) &&
      result.belowMinimum === r.belowMinimum
    )
      continue
    await db
      .update(apprenticeWageRecords)
      .set({ lines: result.lines, issues: result.issues, belowMinimum: result.belowMinimum })
      .where(eq(apprenticeWageRecords.id, r.id))
    changed++
    console.log(`Record ${r.id} (w/e ${r.weekEnding}):`, before, "->", { issues: result.issues, below: result.belowMinimum })
  }
  console.log(`Rechecked ${records.length} wage records, updated ${changed}.`)
  process.exit(0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
