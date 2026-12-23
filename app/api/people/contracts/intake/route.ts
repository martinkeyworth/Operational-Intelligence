import { NextResponse } from "next/server"
import { authMuse } from "@/lib/leaders-meeting/intake-auth"
import { CONTRACT_INTAKE_SOURCES, parseIntakeEntries, type ContractIntakeSource } from "@/lib/contracts/contract-register-shared"
import { contractSchemaReady, contractWriteBlock, loadRegister, recordContract, runContractSweep } from "@/lib/contracts/contract-register"

export const dynamic = "force-dynamic"

// Muse reads Google Drive and sends contract register entries here (same signed
// pattern as the leaders-meeting agenda/minutes intake). Sends no email.
//   { source, mode: "register" }                    -> current register with barber ids
//   { source, mode: "update", entries: [{ barberId, source, status, contractType?, contractDate?, driveUrl?,
//       splitPercent?, fixedAmount? | fixedAmountPence?, paymentFrequency?, paymentDueDays?, graceDays?,
//       noticePeriodDays?, lateInterestTerms?, note? }] }
// Fields left out keep their current value; null clears. Every change is audit-logged and
// the contract sweep (missing-contract actions, potential breaches) runs afterwards.
export async function POST(req: Request) {
  const auth = await authMuse<ContractIntakeSource>(req, CONTRACT_INTAKE_SOURCES)
  if (!auth.ok) return auth.res
  if (!(await contractSchemaReady())) return NextResponse.json({ ok: false, error: "Contract register not switched on yet." }, { status: 503 })

  const mode = auth.body.mode
  if (mode === "register") {
    const { rows } = await loadRegister()
    return NextResponse.json({
      ok: true,
      people: rows.map((r) => ({
        barberId: r.barberId,
        name: r.name,
        active: r.active,
        employmentType: r.employmentType,
        contract: r.contract,
      })),
    })
  }
  if (mode !== "update") return NextResponse.json({ ok: false, error: 'mode must be "register" or "update".' }, { status: 400 })

  const block = contractWriteBlock()
  if (block) return NextResponse.json({ ok: false, error: block }, { status: 409 })
  const parsed = parseIntakeEntries(auth.body)
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 })

  const results = []
  for (const e of parsed.entries) {
    const r = await recordContract(
      e.barberId,
      e.raw,
      { source: `${auth.label}: ${e.source}`, sourceKind: "muse-intake", actor: { id: null, name: auth.label } },
      { sweep: false },
    )
    results.push(r.ok ? { barberId: e.barberId, ok: true, entryId: r.id, changed: r.changed } : { barberId: e.barberId, ok: false, error: r.error })
  }
  const sweep = await runContractSweep({ apply: true })
  return NextResponse.json({ ok: results.every((r) => r.ok), results, sweep })
}
