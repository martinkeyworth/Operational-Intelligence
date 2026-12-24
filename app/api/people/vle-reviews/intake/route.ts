import { NextResponse } from "next/server"
import { authMuse } from "@/lib/leaders-meeting/intake-auth"
import { londonToday } from "@/lib/pay-rates"
import { VLE_INTAKE_SOURCES, parseVleSubmission, type VleIntakeSource } from "@/lib/vle/vle-review-shared"
import { recordVleSubmission, vleRoster, vleSchemaReady, vleWriteBlock } from "@/lib/vle/vle-review"

export const dynamic = "force-dynamic"

// Martin's Muse reads the Achievement Training VLE and submits review status here
// (same signed pattern as the contract register). The app never logs in to the VLE.
//   { source: "martin-muse", mode: "roster" }  -> current apprentices + monthly flags
//   { source: "martin-muse", mode: "submit", submissionId, checkDate, sourceNote?,
//     entries: [{ barberId, month?, reviewNumber, reviewStatus, vleStatus?, onBreak? }] }
// Every recorded check is audit-logged. Sends no email.
export async function POST(req: Request) {
  const auth = await authMuse<VleIntakeSource>(req, VLE_INTAKE_SOURCES)
  if (!auth.ok) return auth.res
  if (!(await vleSchemaReady())) return NextResponse.json({ ok: false, error: "VLE review flags not switched on yet." }, { status: 503 })

  const mode = auth.body.mode
  if (mode === "roster") return NextResponse.json({ ok: true, apprentices: await vleRoster() })
  if (mode !== "submit") return NextResponse.json({ ok: false, error: 'mode must be "roster" or "submit".' }, { status: 400 })

  const block = vleWriteBlock()
  if (block) return NextResponse.json({ ok: false, error: block }, { status: 409 })
  const parsed = parseVleSubmission(auth.body, londonToday())
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 })

  const results = await recordVleSubmission(parsed.value, auth.label)
  return NextResponse.json({ ok: results.every((r) => r.ok), results })
}
