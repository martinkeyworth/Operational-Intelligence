import { NextResponse } from "next/server"
import { MINUTES_SOURCES, parseMinutes, type MinutesSource } from "@/lib/leaders-meeting/meeting-shared"
import { authMuse } from "@/lib/leaders-meeting/intake-auth"
import { submitMinutes } from "@/lib/leaders-meeting/store"

export const dynamic = "force-dynamic"

// Cosmin's or Mario's Muse submits the minutes. The minutes document itself is
// in Google Drive (minutesDocUrl is required); the app records attendance and
// turns outcomes into in-app actions, RAID updates and decisions. Idempotent by
// submissionId.
export async function POST(req: Request) {
  const auth = await authMuse<MinutesSource>(req, MINUTES_SOURCES)
  if (!auth.ok) return auth.res
  const parsed = parseMinutes(auth.body)
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 })
  const r = await submitMinutes(parsed.value, auth.source)
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status })
  return NextResponse.json(r, { status: r.duplicate ? 200 : 201 })
}
