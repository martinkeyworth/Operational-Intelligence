import { NextResponse } from "next/server"
import { handlePersonGet } from "@/lib/people/api-shared"
import { apiContext } from "@/lib/people/server"

export const dynamic = "force-dynamic"

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const r = await apiContext(req)
  if (!("ctx" in r)) return NextResponse.json({ error: r.error }, { status: r.status })
  const { data, viewer, asOf, today } = r.ctx
  const res = handlePersonGet(data, viewer, id, asOf, today)
  return NextResponse.json(res.status === 200 ? { source: "synthetic", person: res.body } : res.body, { status: res.status })
}
