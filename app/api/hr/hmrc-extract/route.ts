import { NextResponse } from "next/server"
import { strToU8, zipSync } from "fflate"
import { canManagePay, getAccessUser } from "@/lib/access"
import { audit } from "@/lib/hr-audit"
import { londonToday } from "@/lib/pay-rates"
import { loadNmwReport } from "@/lib/nmw/server"
import { buildExtractFiles } from "@/lib/nmw/extract-shared"

export const dynamic = "force-dynamic"

export async function GET() {
  const user = await getAccessUser()
  if (!user || !canManagePay(user)) return NextResponse.json({ error: "Not allowed" }, { status: 403 })

  const today = londonToday()
  const report = await loadNmwReport(today)
  const files = buildExtractFiles(report)
  const zip = zipSync(Object.fromEntries(files.map((f) => [f.name, strToU8(f.content)])), { level: 6 })

  await audit({
    barberId: null,
    entity: "export",
    action: "hmrc-nmw-extract",
    summary: `Downloaded HMRC NMW extract (${report.totals.people} people, ${report.totals.weeks} pay periods, ${report.totals.below} below NMW)`,
    actor: { id: user.id, name: user.name },
  })

  return new NextResponse(Buffer.from(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="ltz-nmw-extract-${today}.zip"`,
      "Cache-Control": "no-store",
    },
  })
}
