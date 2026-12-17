import { NextResponse } from "next/server"
import { handlePeopleList } from "@/lib/people/api-shared"
import { apiContext } from "@/lib/people/server"

export const dynamic = "force-dynamic"

export async function GET(req: Request) {
  const r = await apiContext(req)
  if (!("ctx" in r)) return NextResponse.json({ error: r.error }, { status: r.status })
  const { data, viewer, asOf, today } = r.ctx
  const res = handlePeopleList(data, viewer, asOf, today)
  return NextResponse.json({ source: "synthetic", ...res.body }, { status: res.status })
}
