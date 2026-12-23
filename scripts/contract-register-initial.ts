/**
 * Initial contract register entries from the Drive check by Martin's Muse
 * (23 Dec 2026). Writes through recordContract — the same audited route the
 * HR form and the Muse intake use. Dry run by default; --apply writes.
 * Idempotent: an unchanged entry writes nothing. Key terms are NOT set here
 * (they follow via Muse intake) and no Drive links were supplied.
 *
 * Run: tsx --require <server-only stub> scripts/contract-register-initial.ts [--apply]
 */
import { loadContractHistory, recordContract, runContractSweep } from "../lib/contracts/contract-register"
import { INITIAL_DRIVE_CHECK_SOURCE } from "../lib/contracts/contract-register-shared"

export const INITIAL_ENTRIES: { barberId: number; name: string; raw: Record<string, unknown> }[] = [
  { barberId: 3, name: "Ravi Bhachoo", raw: { status: "on-file", contractType: "Contractor Contract", contractDate: "2022-10-01" } },
  { barberId: 4, name: "Luke Dilly", raw: { status: "on-file", contractType: "Contractor Contract", contractDate: "2022-10-01" } },
  { barberId: 6, name: "Rossco McKay", raw: { status: "on-file", contractType: "Contractor Contract", contractDate: "2025-10-08" } },
  { barberId: 1, name: "Cosmin Sustar", raw: { status: "on-file", contractType: "Manager Contractor Contract", contractDate: "2022-01-01" } },
  { barberId: 2, name: "Mario Karaj", raw: { status: "on-file", contractType: "Independent Contractor Agreement", contractDate: "2021-09-11" } },
  { barberId: 44, name: "Rowan Stancer", raw: { status: "on-file", contractType: "Apprentice Agreement" } },
  { barberId: 52, name: "Dan Boam", raw: { status: "missing", note: "No contract findable in Drive by name." } },
  { barberId: 53, name: "Scarlett Swann", raw: { status: "missing", note: "No contract findable in Drive by name." } },
]

async function main() {
  const apply = process.argv.includes("--apply")
  const actor = { id: null, name: "Martin's Muse (Drive check) via HR script" }
  for (const e of INITIAL_ENTRIES) {
    const current = (await loadContractHistory(e.barberId))[0] ?? null
    if (!apply) {
      console.log(`[dry-run] ${e.barberId} ${e.name}: ${current ? `current ${current.status}` : "no entry"} -> ${JSON.stringify(e.raw)}`)
      continue
    }
    const r = await recordContract(e.barberId, e.raw, { source: INITIAL_DRIVE_CHECK_SOURCE, sourceKind: "script", actor }, { sweep: false })
    console.log(`${e.barberId} ${e.name}:`, r.ok ? (r.id ? `entry #${r.id} (${r.changed.join(", ")})` : "unchanged") : `ERROR ${r.error}`)
    if (!r.ok) process.exitCode = 1
  }
  const sweep = await runContractSweep({ apply })
  console.log("sweep", JSON.stringify(sweep, null, 2))
  process.exit()
}

if (process.argv[1]?.endsWith("contract-register-initial.ts")) void main()
