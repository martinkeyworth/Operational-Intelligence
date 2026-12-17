import { NextResponse } from "next/server"
import { LOOP_SOURCES, generatePack, loopSecretEnv, parseSubmission, submitMinutes } from "@/lib/raid/loop-shared"
import { loopAuthFailure, parseLoopRequest } from "@/lib/raid/loop-intake-shared"
import { insertPack, insertSubmission, loadLoop } from "@/lib/raid/loop-store"
import { weekOf } from "@/lib/raid/meeting-shared"
import { loadMeetings } from "@/lib/raid/meeting-store"
import { meetingWriteBlock } from "@/lib/raid/schema"
import { loadRaid } from "@/lib/raid/store"

export const dynamic = "force-dynamic"

// Muse intake. Headers: x-raid-source, x-raid-timestamp (unix s), x-raid-signature (HMAC of
// "<timestamp>.<body>" with RAID_INTAKE_SECRET_<SOURCE>). Each source is limited to its scope:
// Martin's Muse generates packs on Martin's behalf; Cosmin's/Mario's Muse submit minutes.
// Submissions only ever create pending proposals; nothing changes the RAID log until approved.
export async function POST(req: Request) {
  const rawBody = await req.text()
  const source = req.headers.get("x-raid-source")
  const fail = loopAuthFailure({
    source,
    timestamp: req.headers.get("x-raid-timestamp"),
    signature: req.headers.get("x-raid-signature"),
    rawBody,
    secret: source && source in LOOP_SOURCES ? process.env[loopSecretEnv(source as keyof typeof LOOP_SOURCES)] : undefined,
    nowMs: Date.now(),
  })
  if (fail) return NextResponse.json({ ok: false, error: fail.reason }, { status: fail.status })
  const parsed = parseLoopRequest(rawBody, source as keyof typeof LOOP_SOURCES)
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: parsed.status })
  const { source: src, scope, body } = parsed.value
  const who = LOOP_SOURCES[src]

  const raid = await loadRaid()
  const meet = await loadMeetings(raid.items)
  const loop = await loadLoop(raid.items, meet.meetings)
  const block = await meetingWriteBlock()

  if (scope === "pack") {
    const week = typeof body.weekOf === "string" ? body.weekOf : weekOf(Date.now())
    const last = meet.meetings.filter((m) => m.heldAt && m.weekOf < week).sort((a, b) => (a.weekOf < b.weekOf ? 1 : -1))[0]
    const r = generatePack(raid.items, loop.state.packs, {
      nowMs: Date.now(), weekOf: week, lastHeldAt: last?.heldAt ?? null, source: raid.source, origin: "martin-muse", actor: who.label, onBehalfOf: who.onBehalfOf.name,
      dismissedPairs: last?.dismissedDuplicates,
    })
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 400 })
    const p = r.value.pack
    const out = { packId: p.id, version: p.version, supersedes: p.supersedes, timeliness: p.timeliness, checksum: p.agenda.checksum, ownerRequests: p.ownerRequests }
    if (block) return NextResponse.json({ ok: false, saved: false, error: block, wouldCreate: out }, { status: 503 })
    await insertPack(p, r.value.audit)
    return NextResponse.json({ ok: true, saved: true, ...out }, { status: 201 })
  }

  const sub = parseSubmission(body, loop.state.packs, who.onBehalfOf.name)
  if (!sub.ok) return NextResponse.json({ ok: false, error: sub.error }, { status: 400 })
  const r = submitMinutes(loop.state, sub.value, { channel: "intake", source: src, submittedVia: who.label, actor: who.label, nowMs: Date.now() })
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 409 })
  const v = r.value
  const out = {
    replay: v.replay,
    minutesDuplicate: v.minutesDuplicate,
    created: v.created.map((p) => ({ id: p.id, kind: p.kind, ref: p.ref, status: p.status })),
    originals: v.originals.map((p) => ({ id: p.id, kind: p.kind, ref: p.ref, status: p.status })),
    rejected: sub.value.rejected,
    note: "Pending approval by Cosmin (chair) or Martin. The RAID log is unchanged.",
  }
  if (block) return NextResponse.json({ ok: false, saved: false, error: block, wouldRecord: out }, { status: 503 })
  const saved = v.state.submissions.find((x) => x.source === src && x.externalId === sub.value.payload.submissionId)!
  await insertSubmission(saved, v.created, v.state.audit.at(-1)!, v.replay)
  return NextResponse.json({ ok: true, saved: true, ...out }, { status: v.replay ? 200 : 201 })
}
