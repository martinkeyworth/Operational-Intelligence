import "server-only"
// Reads and appends historical rows in person_attribute_history for the HR history editor.
// Writes only on production: preview builds share the live database.
import { sql, type SQL } from "drizzle-orm"
import { db } from "@/lib/db"
import { audit } from "@/lib/hr-audit"
import {
  ATTR_LABEL,
  HISTORY_ATTRS,
  composeEvidence,
  describeValue,
  parseValue,
  type EvidenceBasis,
  type HistoryAttr,
  type HistoryInput,
  type HistoryOptions,
  type HistoryRow,
} from "@/lib/people/history-editor-shared"

type Row = Record<string, unknown>
async function rows(q: SQL): Promise<Row[]> {
  const res = await db.execute(q)
  return (res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])
}
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))
const jsonVal = (v: unknown): unknown => {
  if (typeof v !== "string") return v
  try {
    return JSON.parse(v)
  } catch {
    return v
  }
}

const ACTOR_LABEL: Record<string, string> = {
  "stage-10-backfill": "Stage 10 backfill (from payslips)",
  "martin-instruction": "Recorded on Martin's instruction",
}

export const HISTORY_WRITE_LOCK =
  "History can only be saved on the live app. This preview shares the live database, so saving is switched off here."

export const historyWriteBlock = (): string | null =>
  process.env.VERCEL_ENV === "production" ? null : HISTORY_WRITE_LOCK

export type HistoryEditorData = {
  rows: HistoryRow[]
  options: HistoryOptions
  names: { sites: Record<number, string>; users: Record<string, string> }
  siteChoices: { id: number; name: string }[]
  managerChoices: { id: string; name: string }[]
  targetUserId: string | null
  live: Partial<Record<HistoryAttr, unknown>>
}

export async function loadHistoryEditor(barberId: number): Promise<HistoryEditorData | null> {
  const [ready] = await rows(sql`select to_regclass('public.person_attribute_history') is not null as ok`)
  if (ready?.ok !== true) return null
  const attrs = sql.join(HISTORY_ATTRS.map((a) => sql`${a}`), sql`, `)
  const [hist, users, sites, person] = await Promise.all([
    rows(sql`select id, attr, value, effective_from, date_evidenced, evidence, reason, actor_user_id, created_at
             from person_attribute_history where barber_id = ${barberId} and attr in (${attrs})
             order by attr, effective_from, id`),
    rows(sql`select id, name, suspended_at from "user" order by name`),
    rows(sql`select id, name from sites order by id`),
    rows(sql`select role, site_id, manager_user_id, user_id from barbers where id = ${barberId}`),
  ])
  if (!person[0]) return null
  const userNames: Record<string, string> = Object.fromEntries(users.map((u) => [String(u.id), String(u.name)]))
  const siteNames: Record<number, string> = Object.fromEntries(sites.map((s) => [Number(s.id), String(s.name)]))
  const p = person[0]
  return {
    rows: hist.map((h) => {
      const actor = String(h.actor_user_id)
      return {
        id: Number(h.id),
        attr: String(h.attr) as HistoryAttr,
        value: jsonVal(h.value),
        effectiveFrom: iso(h.effective_from),
        dateEvidenced: Boolean(h.date_evidenced),
        evidence: h.evidence == null ? null : String(h.evidence),
        reason: String(h.reason ?? ""),
        actorUserId: actor,
        actorName: userNames[actor] ?? ACTOR_LABEL[actor] ?? actor,
        recordedAt: h.created_at instanceof Date ? h.created_at.toISOString() : String(h.created_at),
      }
    }),
    options: { siteIds: sites.map((s) => Number(s.id)), managerIds: users.map((u) => String(u.id)) },
    names: { sites: siteNames, users: userNames },
    siteChoices: sites.map((s) => ({ id: Number(s.id), name: String(s.name) })),
    managerChoices: users.map((u) => ({ id: String(u.id), name: String(u.name) })),
    targetUserId: p.user_id == null ? null : String(p.user_id),
    live: {
      role: p.role == null ? null : String(p.role),
      siteId: p.site_id == null ? null : Number(p.site_id),
      managerId: p.manager_user_id == null ? null : String(p.manager_user_id),
    },
  }
}

/** Append one validated historical row and its HR audit entry. Caller validates first. */
export async function appendHistoryEntry(
  input: HistoryInput,
  data: HistoryEditorData,
  actor: { id: string; name: string },
): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  const lock = historyWriteBlock()
  if (lock) return { ok: false, error: lock }
  const attr = input.attr as HistoryAttr
  const parsed = parseValue(attr, input.value, data.options)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  const evidence = composeEvidence(input.basis as EvidenceBasis, input.evidence)
  let id: number
  try {
    const [row] = await rows(sql`
      insert into person_attribute_history (barber_id, attr, value, effective_from, date_evidenced, evidence, reason, actor_user_id)
      values (${input.barberId}, ${attr}, ${JSON.stringify(parsed.value)}::jsonb, ${input.effectiveFrom}, ${input.dateEvidenced},
              ${evidence}, ${input.reason.trim()}, ${actor.id})
      returning id`)
    id = Number(row.id)
  } catch (e) {
    if ((e as { code?: string }).code === "23505")
      return { ok: false, error: "An entry from that date already exists. History can't be overwritten." }
    throw e
  }
  const label = describeValue(attr, parsed.value, data.names)
  await audit({
    barberId: input.barberId,
    entity: "person_attribute_history",
    entityId: id,
    action: "history-entry-recorded",
    summary: `Historical ${ATTR_LABEL[attr].toLowerCase()} recorded: ${label} from ${input.effectiveFrom}${input.dateEvidenced ? "" : " (date not evidenced)"}`,
    detail: {
      attr,
      value: parsed.value,
      effectiveFrom: input.effectiveFrom,
      dateEvidenced: input.dateEvidenced,
      basis: input.basis,
      evidence,
      reason: input.reason.trim(),
      historical: true,
    },
    actor,
  })
  return { ok: true, id }
}
