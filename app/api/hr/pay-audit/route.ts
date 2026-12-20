import { NextResponse } from "next/server"
import { getAccessUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import { loadPayTimelines } from "@/lib/pay-oversight"
import { payAuditExportRow } from "@/lib/pay-oversight-shared"

export const dynamic = "force-dynamic"

const cell = (v: string) => {
  let s = v
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** HMRC weekly pay audit: both confirmations (names, timestamps, roles) per in-scope week. HR only. */
export async function GET() {
  const user = await getAccessUser()
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if (!isHrUser(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })

  const rows = (await loadPayTimelines()).flatMap((t) =>
    t.weeks.filter((w) => w.scope.kind !== "excluded").map((w) => payAuditExportRow(t.person, w, t.payslipCount)),
  )
  const headers = rows[0] ? Object.keys(rows[0]) : ["person", "week_ending"]
  const body = [headers.join(","), ...rows.map((r) => headers.map((h) => cell(r[h] ?? "")).join(","))].join("\r\n")
  return new NextResponse("\uFEFF" + body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="pay-audit.csv"`,
      "Cache-Control": "no-store",
    },
  })
}
