import "server-only"
import { cache } from "react"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { rows, type Row } from "@/lib/feeds/schema"
import { previewWriteBlock } from "@/lib/payslip-schema"
import { loadRaid } from "@/lib/raid/store"
import { escalationFor, isLive } from "@/lib/raid/raid-shared"
import { viewAll } from "@/lib/decisions/decision-shared"
import { SEED_DECISIONS } from "@/lib/decisions/seed-shared"
import { loadEvents } from "@/lib/decisions/store"
import { invoiceStandingItems } from "@/lib/termination-invoice-shared"
import { loadInvoices, terminationInvoiceSchemaReady } from "@/lib/termination-invoices"
import {
  COSMIN,
  HR_LEAD,
  LEADERS,
  SERIES,
  VIA,
  agendaChanged,
  agendaRefreshable,
  buildAgenda,
  docLinkError,
  instanceStart,
  londonDate,
  nextMeetingDate,
  planMinutes,
  snapshotDue,
  type ActionInput,
  type Agenda,
  type DecisionInput,
  type DocKind,
  type Instance,
  type Minutes,
  type MinutesSource,
  type RaidInput,
  type StandingInput,
} from "./meeting-shared"

export const LM_TABLES = ["leaders_meeting_series", "leaders_meeting_instances", "leaders_meeting_minutes", "leaders_meeting_decisions", "leaders_meeting_audit"] as const

export const leadersMeetingSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const [r] = await rows(sql`
      select count(*)::int as n from unnest(${sql.raw(`array[${LM_TABLES.map((t) => `'${t}'`).join(",")}]`)}) as t(name)
      where to_regclass('public.' || t.name) is not null`)
    return Number(r?.n) === LM_TABLES.length
  } catch (e) {
    console.error("[leaders-meeting] schema readiness check failed", e)
    return false
  }
})

export const LM_MIGRATION_PENDING = "The leaders meeting isn't switched on yet: scripts/leaders-meeting.sql hasn't been applied. Nothing was saved."

export async function leadersMeetingWriteBlock(): Promise<string | null> {
  const preview = previewWriteBlock()
  if (preview) return preview
  if (!(await leadersMeetingSchemaReady())) return LM_MIGRATION_PENDING
  return null
}

const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())
const ymd = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))
const json = <T,>(v: unknown): T | null => (v == null ? null : typeof v === "string" ? (JSON.parse(v) as T) : (v as T))

function toInstance(r: Row): Instance {
  return {
    id: Number(r.id),
    meetingDate: ymd(r.meeting_date)!,
    startsAt: iso(r.starts_at)!,
    status: r.status as Instance["status"],
    attendance: json<Instance["attendance"]>(r.attendance) ?? [],
    agenda: json<Agenda>(r.agenda),
    agendaGeneratedAt: iso(r.agenda_generated_at),
    agendaVersion: Number(r.agenda_version ?? 0),
    snapshot: json<Agenda>(r.snapshot),
    snapshotAt: iso(r.snapshot_at),
    cancelledReason: (r.cancelled_reason as string) ?? null,
    agendaDocUrl: (r.agenda_doc_url as string) ?? null,
    minutesDocUrl: (r.minutes_doc_url as string) ?? null,
  }
}

export async function loadInstances(): Promise<Instance[]> {
  if (!(await leadersMeetingSchemaReady())) return []
  return (await rows(sql`select * from leaders_meeting_instances order by meeting_date desc`)).map(toInstance)
}

export async function loadInstance(id: number): Promise<Instance | null> {
  if (!(await leadersMeetingSchemaReady())) return null
  const [r] = await rows(sql`select * from leaders_meeting_instances where id = ${id}`)
  return r ? toInstance(r) : null
}

export type MinutesRecord = { id: number; submissionId: string; source: string; minutesDocUrl: string; submittedAt: string; changes: unknown[] }
export type AppRecord = { kind: "action" | "raid" | "decision"; id: number; label: string; href: string | null; change: string }

export async function loadMinutes(instanceId: number): Promise<MinutesRecord[]> {
  if (!(await leadersMeetingSchemaReady())) return []
  return (await rows(sql`select * from leaders_meeting_minutes where instance_id = ${instanceId} order by id`)).map((r) => ({
    id: Number(r.id),
    submissionId: String(r.submission_id),
    source: String(r.source),
    minutesDocUrl: String(r.minutes_doc_url),
    submittedAt: iso(r.submitted_at)!,
    changes: json<unknown[]>(r.changes) ?? [],
  }))
}

/** In-app records created or changed from this meeting's minutes (from the audit trail). */
export async function loadAppRecords(instanceId: number): Promise<AppRecord[]> {
  if (!(await leadersMeetingSchemaReady())) return []
  const out: AppRecord[] = []
  const audits = await rows(sql`select action, target, detail from leaders_meeting_audit where instance_id = ${instanceId} and via = ${VIA} order by id`)
  for (const a of audits) {
    const d = json<Record<string, unknown>>(a.detail) ?? {}
    const id = Number(String(a.target ?? "").split(":")[1])
    if (String(a.target).startsWith("action:")) out.push({ kind: "action", id, label: String(d.title ?? `Action #${id}`), href: "/governance", change: String(a.action) })
    if (String(a.target).startsWith("raid:")) out.push({ kind: "raid", id, label: String(d.title ?? `RAID #${id}`), href: `/raid/${id}`, change: String(a.action) })
    if (String(a.target).startsWith("decision:")) out.push({ kind: "decision", id, label: String(d.text ?? `Decision #${id}`), href: null, change: String(a.action) })
  }
  return out
}

async function audit(instanceId: number | null, actor: string, action: string, target: string | null, detail: Record<string, unknown>, via: string | null = null, q: { execute: typeof db.execute } = db) {
  await q.execute(sql`insert into leaders_meeting_audit (instance_id, actor, action, via, target, detail)
    values (${instanceId}, ${actor}, ${action}, ${via}, ${target}, ${JSON.stringify(detail)}::jsonb)`)
}

// ---------- Agenda inputs (read-only) ----------

async function userEmails(): Promise<Map<string, { email: string; name: string }>> {
  const rs = await rows(sql`select id, email, name from "user"`)
  return new Map(rs.map((r) => [String(r.id), { email: String(r.email).toLowerCase(), name: String(r.name ?? "") }]))
}

export async function loadAgendaInput(meetingDate: string, nowMs: number) {
  const [raidLoad, actionRows, users, events, breachRows, taxRows, hrRows, siteRows] = await Promise.all([
    loadRaid(nowMs),
    rows(sql`select a.id, a.title, a.owner, a.owner_user_id, a.due_date, a.status, a.escalated, a.entry_type, a.is_risk, a.priority, a.function_area, s.name as site_name
      from actions a left join sites s on s.id = a.site_id where a.status <> 'Closed' and a.duplicate_of_id is null`),
    userEmails(),
    loadEvents("leaders-meeting"),
    rows(sql`select count(*)::int as n from breaches`),
    rows(sql`select week_end, status from taxassist_payroll_runs order by id desc limit 1`),
    rows(sql`select count(*)::int as n from actions where status <> 'Closed' and function_area = 'HR' and (title ilike '%NMW%' or title ilike '%pay%' or title ilike '%wage%')`),
    rows(sql`select id, name from sites`),
  ])
  const siteName = new Map(siteRows.map((r) => [Number(r.id), String(r.name)]))
  const raid: RaidInput[] =
    raidLoad.mode === "live"
      ? raidLoad.items.filter(isLive).map((i) => ({
          id: i.id,
          type: i.type,
          title: i.title,
          ownerName: i.ownerName,
          ownerEmail: i.ownerEmail,
          dueDate: i.dueDate ?? null,
          state: i.state,
          severity: i.severity,
          escalated: escalationFor(i, nowMs).level > 0,
          area: i.area,
          siteName: i.siteId == null ? null : siteName.get(i.siteId) ?? null,
        }))
      : []
  const actions: ActionInput[] = actionRows.map((r) => {
    const u = users.get(String(r.owner_user_id ?? ""))
    return { id: Number(r.id), title: String(r.title), ownerName: u?.name || String(r.owner), ownerEmail: u?.email ?? null, dueDate: ymd(r.due_date), status: String(r.status),
      escalated: r.escalated === true,
      entryType: r.entry_type == null ? undefined : String(r.entry_type),
      isRisk: r.is_risk === true,
      priority: r.priority == null ? null : String(r.priority),
      area: r.function_area == null ? null : String(r.function_area),
      siteName: r.site_name == null ? null : String(r.site_name),
    }
  })
  const decisions: DecisionInput[] = viewAll(SEED_DECISIONS, events, new Date(nowMs)).flatMap((d) => (d.decideBy ? [{ ...d, decideBy: d.decideBy }] : [])).map((d) => ({
    id: d.id,
    title: d.title,
    ownerName: d.ownerEmails.map((e) => LEADERS.find((p) => p.email === e.toLowerCase())?.name ?? e).join(" / "),
    ownerEmail: d.ownerEmails[0]?.toLowerCase() ?? null,
    decideBy: d.decideBy,
    status: d.status,
  }))
  const tax = taxRows[0]
  const invoices = (await terminationInvoiceSchemaReady().catch(() => false)) ? await loadInvoices().catch(() => []) : []
  const standing: StandingInput[] = [
    { key: "pay-nmw", title: "Pay and NMW exceptions", summary: `${Number(hrRows[0]?.n ?? 0)} open HR pay/NMW actions (detail on /admin/compliance/nmw)`, owner: HR_LEAD },
    { key: "breaches", title: "Breaches", summary: `${Number(breachRows[0]?.n ?? 0)} recorded`, owner: HR_LEAD },
    { key: "taxassist", title: "TaxAssist payroll", summary: tax ? `Latest run w/e ${ymd(tax.week_end)}: ${String(tax.status).replace(/_/g, " ")}` : "No run drafted yet", owner: COSMIN },
    ...invoiceStandingItems(invoices).map((s) => ({ key: s.key, title: s.title, summary: s.summary, owner: s.escalated ? COSMIN : HR_LEAD })),
  ]
  return { meetingDate, generatedAt: new Date(nowMs).toISOString(), raid, actions, decisions, standing }
}

// ---------- Lifecycle job (cron) ----------

export type JobResult = { blocked?: string; created: string[]; refreshed: number[]; unchanged: number[]; frozen: number[] }

export async function ensureInstance(meetingDate: string, actor: string): Promise<number | null> {
  const res = await db.execute(sql`
    insert into leaders_meeting_instances (series_id, meeting_date, starts_at, created_by)
    select s.id, ${meetingDate}::date, ${instanceStart(meetingDate)}::timestamptz, ${actor}
    from leaders_meeting_series s where s.key = ${SERIES.key}
    on conflict (series_id, meeting_date) do nothing
    returning id`)
  const r = (res as unknown as { rows: Row[] }).rows?.[0]
  if (!r) return null
  await audit(Number(r.id), actor, "instance-created", null, { meetingDate, startsAt: instanceStart(meetingDate) })
  return Number(r.id)
}

/** Regenerates while scheduled and before start; bumps the version only when content changed. */
export async function refreshAgenda(i: Instance, actor: string, nowMs: number): Promise<"refreshed" | "unchanged" | "locked"> {
  if (!agendaRefreshable(i, nowMs)) return "locked"
  const next = buildAgenda(await loadAgendaInput(i.meetingDate, nowMs))
  if (!agendaChanged(i.agenda, next)) return "unchanged"
  await db.execute(sql`update leaders_meeting_instances
    set agenda = ${JSON.stringify(next)}::jsonb, agenda_checksum = ${next.checksum}, agenda_version = agenda_version + 1, agenda_generated_at = ${next.generatedAt}::timestamptz
    where id = ${i.id} and snapshot is null`)
  await audit(i.id, actor, "agenda-refreshed", null, { version: i.agendaVersion + 1, checksum: next.checksum, items: next.items.length })
  return "refreshed"
}

/** At start the last agenda version is frozen as the snapshot (never regenerated after start). */
export async function freezeIfDue(i: Instance, actor: string, nowMs: number): Promise<boolean> {
  if (!snapshotDue(i, nowMs)) return false
  await db.execute(sql`update leaders_meeting_instances set snapshot = agenda, snapshot_at = now() where id = ${i.id} and snapshot is null`)
  await audit(i.id, actor, "agenda-frozen", null, { version: i.agendaVersion, checksum: i.agenda?.checksum })
  return true
}

export async function runLeadersMeetingJob(nowMs = Date.now(), actor = "cron leaders-meeting"): Promise<JobResult> {
  const out: JobResult = { created: [], refreshed: [], unchanged: [], frozen: [] }
  const block = await leadersMeetingWriteBlock()
  if (block) return { ...out, blocked: block }
  const next = nextMeetingDate(nowMs)
  if (await ensureInstance(next, actor)) out.created.push(next)
  const open = (await rows(sql`select * from leaders_meeting_instances where status = 'scheduled' and snapshot is null order by meeting_date`)).map(toInstance)
  for (const i of open) {
    if (await freezeIfDue(i, actor, nowMs)) {
      out.frozen.push(i.id)
      continue
    }
    const r = await refreshAgenda(i, actor, nowMs)
    if (r === "refreshed") out.refreshed.push(i.id)
    if (r === "unchanged") out.unchanged.push(i.id)
  }
  return out
}

// ---------- Drive document links ----------

export async function setDocLink(instanceId: number, kind: DocKind, url: string, actor: string, via: string, nowMs = Date.now()): Promise<{ ok: true } | { ok: false; error: string }> {
  const block = await leadersMeetingWriteBlock()
  if (block) return { ok: false, error: block }
  const i = await loadInstance(instanceId)
  if (!i) return { ok: false, error: "Meeting not found." }
  const bad = docLinkError(i, kind, nowMs)
  if (bad) return { ok: false, error: bad }
  const prev = kind === "agenda" ? i.agendaDocUrl : i.minutesDocUrl
  if (prev === url) return { ok: true }
  if (kind === "agenda") await db.execute(sql`update leaders_meeting_instances set agenda_doc_url = ${url} where id = ${instanceId}`)
  else await db.execute(sql`update leaders_meeting_instances set minutes_doc_url = ${url} where id = ${instanceId}`)
  await audit(instanceId, actor, `${kind}-doc-linked`, null, { url, previous: prev }, via)
  return { ok: true }
}

// ---------- Minutes intake ----------

export type SubmitResult = { ok: true; minutesId: number; duplicate: boolean; changes: number } | { ok: false; status: 400 | 404 | 409 | 503; error: string }

async function userIdByEmail(email: string): Promise<{ id: string; name: string } | null> {
  const [r] = await rows(sql`select id, name from "user" where lower(email) = ${email.toLowerCase()} limit 1`)
  return r ? { id: String(r.id), name: String(r.name ?? email) } : null
}

export async function submitMinutes(m: Minutes, source: MinutesSource, nowMs = Date.now()): Promise<SubmitResult> {
  const block = await leadersMeetingWriteBlock()
  if (block) return { ok: false, status: 503, error: block }
  const [dupe] = await rows(sql`select id, instance_id from leaders_meeting_minutes where submission_id = ${m.submissionId}`)
  if (dupe) {
    if (Number(dupe.instance_id) !== m.instanceId) return { ok: false, status: 409, error: "submissionId was already used for a different meeting." }
    return { ok: true, minutesId: Number(dupe.id), duplicate: true, changes: 0 }
  }
  const i = await loadInstance(m.instanceId)
  if (!i) return { ok: false, status: 404, error: "Meeting not found." }
  if (nowMs < Date.parse(i.startsAt)) return { ok: false, status: 400, error: "Minutes can only be submitted once the meeting has started." }
  const [raidIds, actionIds] = await Promise.all([rows(sql`select id from raid_items`), rows(sql`select id from actions`)])
  const plan = planMinutes(m, { instance: i, raidIds: new Set(raidIds.map((r) => Number(r.id))), actionIds: new Set(actionIds.map((r) => Number(r.id))) })
  if (!plan.ok) return { ok: false, status: 400, error: plan.error }

  const owners = new Map<string, { id: string; name: string } | null>()
  for (const c of plan.value)
    if ((c.kind === "action-create" || c.kind === "action-update") && !owners.has(c.ownerEmail)) owners.set(c.ownerEmail, await userIdByEmail(c.ownerEmail))
  for (const [email, u] of owners) if (!u) return { ok: false, status: 400, error: `No app user for action owner ${email}.` }

  const actor = `${source} (Muse)`
  const minutesId = await db.transaction(async (tx) => {
    const ins = await tx.execute(sql`insert into leaders_meeting_minutes (instance_id, submission_id, source, minutes_doc_url, payload, changes)
      values (${i.id}, ${m.submissionId}, ${source}, ${m.minutesDocUrl}, ${JSON.stringify(m)}::jsonb, ${JSON.stringify(plan.value)}::jsonb) returning id`)
    const mid = Number((ins as unknown as { rows: Row[] }).rows[0].id)
    for (const c of plan.value) {
      if (c.kind === "attendance") {
        const att = LEADERS.map((p) => ({ email: p.email, name: p.name, present: c.present.includes(p.email) }))
        await tx.execute(sql`update leaders_meeting_instances set attendance = ${JSON.stringify(att)}::jsonb, minutes_doc_url = ${m.minutesDocUrl},
          status = case when status = 'scheduled' then 'held' else status end, held_at = coalesce(held_at, now()) where id = ${i.id}`)
        await audit(i.id, actor, "attendance-recorded", null, { present: c.present, absent: c.absent, minutesDocUrl: m.minutesDocUrl }, VIA, tx)
      }
      if (c.kind === "decision") {
        const d = await tx.execute(sql`insert into leaders_meeting_decisions (instance_id, minutes_id, agenda_item_id, text) values (${i.id}, ${mid}, ${c.agendaItemId}, ${c.text}) returning id`)
        await audit(i.id, actor, "decision-recorded", `decision:${(d as unknown as { rows: Row[] }).rows[0].id}`, { text: c.text, agendaItemId: c.agendaItemId }, VIA, tx)
      }
      if (c.kind === "action-create") {
        const u = owners.get(c.ownerEmail)!
        const a = await tx.execute(sql`insert into actions (title, description, function_area, owner, owner_user_id, priority, status, rag, due_date, entry_type, source_note)
          values (${c.title}, ${`Agreed at the ${SERIES.title.toLowerCase()} on ${i.meetingDate}. Minutes: ${m.minutesDocUrl}`}, 'Leadership', ${u.name}, ${u.id}, 'Medium', 'Open', 'amber', ${c.dueDate}::date, 'Action',
            ${`leaders-meeting:${i.id}:${m.submissionId}`}) returning id`)
        await audit(i.id, actor, "action-created", `action:${(a as unknown as { rows: Row[] }).rows[0].id}`, { title: c.title, owner: c.ownerEmail, dueDate: c.dueDate, agendaItemId: c.agendaItemId }, VIA, tx)
      }
      if (c.kind === "action-update") {
        const u = owners.get(c.ownerEmail)!
        await tx.execute(sql`update actions set title = ${c.title}, owner = ${u.name}, owner_user_id = ${u.id}, due_date = ${c.dueDate}::date, updated_at = now() where id = ${c.actionId}`)
        await audit(i.id, actor, "action-updated", `action:${c.actionId}`, { title: c.title, owner: c.ownerEmail, dueDate: c.dueDate, agendaItemId: c.agendaItemId }, VIA, tx)
      }
      if (c.kind === "action-close") {
        await tx.execute(sql`update actions set status = 'Closed', updated_at = now() where id = ${c.actionId}`)
        await audit(i.id, actor, "action-closed", `action:${c.actionId}`, { note: c.note, agendaItemId: c.agendaItemId }, VIA, tx)
      }
      if (c.kind === "raid-update" || c.kind === "raid-escalate") {
        const kind = c.kind === "raid-escalate" ? "escalation" : "edit"
        const detail = c.kind === "raid-escalate" ? { via: VIA, routeTo: c.routeTo, meeting: i.id } : { via: VIA, meeting: i.id }
        await tx.execute(sql`insert into raid_events (item_id, actor, kind, reason, detail) values (${c.itemId}, ${actor}, ${kind}, ${c.note}, ${JSON.stringify(detail)}::jsonb)`)
        await tx.execute(sql`update raid_items set updated_at = now() where id = ${c.itemId}`)
        await audit(i.id, actor, c.kind === "raid-escalate" ? "raid-escalated" : "raid-updated", `raid:${c.itemId}`, { note: c.note, ...(c.kind === "raid-escalate" ? { routeTo: c.routeTo } : {}) }, VIA, tx)
      }
      if (c.kind === "raid-close") {
        const [cur] = (await tx.execute(sql`select state from raid_items where id = ${c.itemId}`) as unknown as { rows: Row[] }).rows
        const closure = { note: c.note, evidence: c.evidence, via: VIA, closedAt: new Date(nowMs).toISOString(), closedBy: actor }
        await tx.execute(sql`update raid_items set state = 'closed', closure = ${JSON.stringify(closure)}::jsonb, updated_at = now() where id = ${c.itemId}`)
        await tx.execute(sql`insert into raid_events (item_id, actor, kind, from_state, to_state, reason, detail)
          values (${c.itemId}, ${actor}, 'closed', ${String(cur?.state ?? "open")}, 'closed', ${c.note}, ${JSON.stringify({ via: VIA, evidence: c.evidence, meeting: i.id })}::jsonb)`)
        await audit(i.id, actor, "raid-closed", `raid:${c.itemId}`, { note: c.note, evidence: c.evidence }, VIA, tx)
      }
      if (c.kind === "discussed") await audit(i.id, actor, "item-discussed", c.agendaItemId, { note: c.note }, VIA, tx)
    }
    return mid
  })
  return { ok: true, minutesId, duplicate: false, changes: plan.value.length }
}

export const todayUk = (nowMs = Date.now()) => londonDate(nowMs)
