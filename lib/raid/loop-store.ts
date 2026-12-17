import "server-only"
import { sql } from "drizzle-orm"
import { rows, type Row } from "@/lib/feeds/schema"
import { syntheticLoop } from "./loop-fixtures"
import type { LoopAudit, LoopState, Proposal, RaidPack, Submission } from "./loop-shared"
import type { RaidMeeting } from "./meeting-shared"
import type { RaidItem } from "./raid-shared"
import { meetingMode } from "./schema"

export type LoopLoad = { mode: "live" | "synthetic"; state: LoopState; source: string }

const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v))
const day = (v: unknown) => (iso(v) ?? "").slice(0, 10)

export async function loadLoop(items: RaidItem[], meetings: RaidMeeting[], nowMs = Date.now()): Promise<LoopLoad> {
  if ((await meetingMode()) === "synthetic") return { mode: "synthetic", state: syntheticLoop(items, meetings, nowMs), source: "Synthetic loop (preview)" }
  const [P, S, Q, A] = await Promise.all([
    rows(sql`select * from raid_meeting_packs order by week_of, version`),
    rows(sql`select * from raid_minutes_submissions order by id`),
    rows(sql`select * from raid_proposals order by created_at, id`),
    rows(sql`select * from raid_loop_audit order by id`),
  ])
  return {
    mode: "live",
    source: "raid_meeting_packs / raid_proposals (derived)",
    state: {
      packs: P.map(
        (r: Row): RaidPack => ({
          id: String(r.id), weekOf: day(r.week_of), version: Number(r.version), supersedes: (r.supersedes as string | null) ?? null,
          origin: r.origin as RaidPack["origin"], generatedBy: String(r.generated_by), onBehalfOf: String(r.on_behalf_of),
          generatedAt: iso(r.generated_at)!, timeliness: r.timeliness as RaidPack["timeliness"], agenda: r.agenda as RaidPack["agenda"],
          ownerRequests: (r.owner_requests as RaidPack["ownerRequests"]) ?? [],
        }),
      ),
      submissions: S.map(
        (r: Row): Submission => ({
          id: Number(r.id), packId: String(r.pack_id), weekOf: day(r.week_of), channel: r.channel as Submission["channel"],
          source: r.source as Submission["source"], submittedVia: String(r.submitted_via), onBehalfOf: String(r.on_behalf_of),
          externalId: String(r.external_id), bodyHash: String(r.body_hash), minutesText: String(r.minutes_text), minutesHash: String(r.minutes_hash),
          receivedAt: iso(r.received_at)!, proposalIds: (r.proposal_ids as string[]) ?? [],
        }),
      ),
      proposals: Q.map(
        (r: Row): Proposal => ({
          id: String(r.id), submissionId: Number(r.submission_id), packId: String(r.pack_id), weekOf: day(r.week_of),
          kind: r.kind as Proposal["kind"], ref: (r.ref as string | null) ?? null, fields: r.fields as Record<string, string>,
          original: r.original as Record<string, string>, dedupeKey: String(r.dedupe_key), status: r.status as Proposal["status"],
          submittedVia: String(r.submitted_via), onBehalfOf: String(r.on_behalf_of), createdAt: iso(r.created_at)!,
          edits: (r.edits as Proposal["edits"]) ?? [], decidedBy: (r.decided_by as string | null) ?? null, decidedAt: iso(r.decided_at),
          reason: (r.reason as string | null) ?? null, resultRef: (r.result_ref as string | null) ?? null, changed: (r.changed as string | null) ?? null,
        }),
      ),
      audit: A.map(
        (r: Row): LoopAudit => ({
          at: iso(r.at)!, actor: String(r.actor), via: String(r.via), onBehalfOf: (r.on_behalf_of as string | null) ?? null,
          action: r.action as LoopAudit["action"], weekOf: day(r.week_of), ref: (r.ref as string | null) ?? null, detail: String(r.detail),
        }),
      ),
    },
  }
}

export async function insertAudit(a: LoopAudit) {
  await rows(sql`insert into raid_loop_audit (at, actor, via, on_behalf_of, action, week_of, ref, detail)
    values (${a.at}::timestamptz, ${a.actor}, ${a.via}, ${a.onBehalfOf}, ${a.action}, ${a.weekOf}::date, ${a.ref}, ${a.detail})`)
}

export async function insertPack(p: RaidPack, audit: LoopAudit) {
  await rows(sql`insert into raid_meeting_packs (id, week_of, version, supersedes, origin, generated_by, on_behalf_of, generated_at, timeliness, agenda, agenda_checksum, owner_requests)
    values (${p.id}, ${p.weekOf}::date, ${p.version}, ${p.supersedes}, ${p.origin}, ${p.generatedBy}, ${p.onBehalfOf}, ${p.generatedAt}::timestamptz, ${p.timeliness},
            ${JSON.stringify(p.agenda)}::jsonb, ${p.agenda.checksum}, ${JSON.stringify(p.ownerRequests)}::jsonb)`)
  await insertAudit(audit)
}

/** Stores a new submission and its fresh pending proposals. Replays only add an audit row. */
export async function insertSubmission(s: Submission, created: Proposal[], audit: LoopAudit, replay: boolean): Promise<number> {
  if (replay) {
    await insertAudit(audit)
    return s.id
  }
  const [r] = await rows(sql`insert into raid_minutes_submissions (pack_id, week_of, channel, source, submitted_via, on_behalf_of, external_id, body_hash, minutes_text, minutes_hash, proposal_ids, received_at)
    values (${s.packId}, ${s.weekOf}::date, ${s.channel}, ${s.source}, ${s.submittedVia}, ${s.onBehalfOf}, ${s.externalId}, ${s.bodyHash}, ${s.minutesText}, ${s.minutesHash},
            coalesce((select array_agg(x) from jsonb_array_elements_text(${JSON.stringify(s.proposalIds)}::jsonb) x), '{}'::text[]), ${s.receivedAt}::timestamptz)
    on conflict (source, external_id) do nothing returning id`)
  if (!r) return s.id
  const id = Number(r.id)
  for (const p of created)
    await rows(sql`insert into raid_proposals (id, submission_id, pack_id, week_of, kind, ref, fields, original, dedupe_key, status, submitted_via, on_behalf_of, created_at)
      values (${p.id}, ${id}, ${p.packId}, ${p.weekOf}::date, ${p.kind}, ${p.ref}, ${JSON.stringify(p.fields)}::jsonb, ${JSON.stringify(p.original)}::jsonb, ${p.dedupeKey},
              'pending', ${p.submittedVia}, ${p.onBehalfOf}, ${p.createdAt}::timestamptz)
      on conflict do nothing`)
  await insertAudit(audit)
  return id
}

/** Only ever updates a still-pending row (the DB trigger also enforces this). */
export async function updateProposal(p: Proposal, audit: LoopAudit) {
  await rows(sql`update raid_proposals set fields = ${JSON.stringify(p.fields)}::jsonb, edits = ${JSON.stringify(p.edits)}::jsonb, status = ${p.status},
    decided_by = ${p.decidedBy}, decided_at = ${p.decidedAt}::timestamptz, reason = ${p.reason}, result_ref = ${p.resultRef}, changed = ${p.changed}
    where id = ${p.id} and status = 'pending'`)
  await insertAudit(audit)
}
