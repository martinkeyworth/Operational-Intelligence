import { NextResponse } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { queueIntake } from "@/lib/automation-intake"

export const runtime = "nodejs"

function tokenMatches(provided: string | null, expected: string): boolean {
  if (!provided) return false
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Machine intake for payslip PDFs (the HR@ mailbox watcher posts here).
 * multipart/form-data: file (PDF), record (optional JSON), sourceRef (e.g. message id).
 * Items only enter the review queue; HR approves each one on /automation/intake.
 */
export async function POST(req: Request) {
  const expected = process.env.AUTOMATION_INTAKE_TOKEN
  if (!expected) {
    return NextResponse.json({ error: "Intake is not configured (AUTOMATION_INTAKE_TOKEN unset)." }, { status: 503 })
  }
  const auth = req.headers.get("authorization")
  const provided = auth?.startsWith("Bearer ") ? auth.slice(7) : null
  if (!tokenMatches(provided, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return NextResponse.json({ error: "Send multipart/form-data." }, { status: 400 })
  }
  const file = form.get("file")
  if (!(file instanceof File)) return NextResponse.json({ error: "No file supplied" }, { status: 400 })
  const record = form.get("record")
  const sourceRef = form.get("sourceRef")
  const source = form.get("source") === "email" ? "email" : "api"

  const res = await queueIntake({
    file,
    recordJson: typeof record === "string" ? record : null,
    source,
    sourceRef: typeof sourceRef === "string" ? sourceRef.slice(0, 300) : null,
    actor: { id: null, name: source === "email" ? "HR mailbox watcher" : "Intake API" },
  })
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status })
  return NextResponse.json(res, { status: 201 })
}
