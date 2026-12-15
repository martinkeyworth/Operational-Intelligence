import { NextResponse } from "next/server"
import { getAccessUser } from "@/lib/access"
import { searchForUser } from "@/lib/search"

export const dynamic = "force-dynamic"

export async function GET(req: Request) {
  const user = await getAccessUser()
  if (!user) return NextResponse.json({ results: [] }, { status: 401 })
  const q = new URL(req.url).searchParams.get("q") ?? ""
  const results = await searchForUser(user, q)
  return NextResponse.json({ results }, { headers: { "Cache-Control": "private, no-store" } })
}
