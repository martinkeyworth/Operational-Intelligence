import { NextResponse } from "next/server"
import { DEMO_PERIOD } from "@/lib/people/fixtures"
import { handleExportGet } from "@/lib/people/api-shared"
import { apiContext } from "@/lib/people/server"

export const dynamic = "force-dynamic"

/** TaxAssist CSV download. Generating the file never sends anything. */
export async function GET(req: Request) {
  const r = await apiContext(req)
  if (!("ctx" in r)) return NextResponse.json({ error: r.error }, { status: r.status })
  const url = new URL(req.url)
  const start = url.searchParams.get("start") ?? DEMO_PERIOD.start
  const end = url.searchParams.get("end") ?? DEMO_PERIOD.end
  const res = handleExportGet(r.ctx.data, r.ctx.viewer, start, end, DEMO_PERIOD.label)
  if (res.status !== 200) return NextResponse.json(res.body, { status: res.status })
  return new NextResponse(res.body.csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="SYNTHETIC-taxassist-${start}-${end}.csv"`,
      "x-content-hash": res.body.instruction.contentHash,
      "x-idempotency-key": res.body.instruction.idempotencyKey,
    },
  })
}
