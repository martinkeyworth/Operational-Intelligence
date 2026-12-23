import { NextResponse } from "next/server"
import { AGENDA_READERS, MINUTES_SOURCES, parseDocLink } from "@/lib/leaders-meeting/meeting-shared"
import { authMuse } from "@/lib/leaders-meeting/intake-auth"
import { setDocLink } from "@/lib/leaders-meeting/store"

export const dynamic = "force-dynamic"

const DOC_SOURCES = { ...AGENDA_READERS, ...MINUTES_SOURCES }

// Records a Google Drive link for the agenda or minutes document. The file
// itself lives in Drive (placed there by Muse); the app only keeps the link.
// Body: { source, instanceId, kind: "agenda" | "minutes", url }
export async function POST(req: Request) {
  const auth = await authMuse<keyof typeof DOC_SOURCES>(req, DOC_SOURCES)
  if (!auth.ok) return auth.res
  const parsed = parseDocLink(auth.body)
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 })
  const { instanceId, kind, url } = parsed.value
  const scope = kind === "agenda" ? AGENDA_READERS : MINUTES_SOURCES
  if (!Object.hasOwn(scope, auth.source)) return NextResponse.json({ ok: false, error: `${auth.label} can't link the ${kind} document.` }, { status: 403 })
  const r = await setDocLink(instanceId, kind, url, auth.label, "Muse intake")
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.error.includes("isn't switched on") || r.error.includes("preview") ? 503 : 400 })
  return NextResponse.json({ ok: true, instanceId, kind, url })
}
