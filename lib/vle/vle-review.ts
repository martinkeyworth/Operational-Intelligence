import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { hrAuditLog } from "@/lib/db/schema"
import { sendEmail } from "@/lib/email"
import { londonToday } from "@/lib/pay-rates"
import {
  RAVI_EMAIL,
  VLE_AUDIT_ENTITY,
  VLE_CHASE_AUDIT_ENTITY,
  VLE_CHASE_KIND,
  VLE_CHASE_RULE,
  VLE_SOURCE_LABEL,
  VLE_SUMMARY_KIND,
  buildVleChaseEmail,
  buildVleSummaryEmail,
  entryRefusal,
  flagsFor,
  personSummary,
  planVleChases,
  shouldSendSummary,
  type ApprenticeRecord,
  type MonthFlag,
  type PersonVleSummary,
  type PriorChase,
  type ReviewStatus,
  type VleChasePlanRow,
  type VleCheck,
  type VleSubmission,
} from "./vle-review-shared"

type Row = Record<string, unknown>
const rows = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: Row[] }).rows
const day = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))

export async function vleSchemaReady(): Promise<boolean> {
  const r = await rows(sql`select count(*)::int as n from information_schema.tables where table_name = 'vle_review_checks'`)
  return Number(r[0]?.n ?? 0) === 1
}

/** Previews share the production database: they never write or send. */
export function vleWriteBlock(): string | null {
  return process.env.VERCEL_ENV === "production" ? null : "Not production — VLE flags are read-only here."
}

function toCheck(r: Row): VleCheck {
  return {
    id: Number(r.id),
    barberId: Number(r.barber_id),
    month: String(r.month),
    checkDate: day(r.check_date) as string,
    reviewNumber: r.review_number == null ? null : Number(r.review_number),
    reviewStatus: String(r.review_status) as ReviewStatus,
    vleStatus: r.vle_status == null ? null : String(r.vle_status),
    onBreak: Boolean(r.on_break),
    source: String(r.source),
    sourceNote: r.source_note == null ? null : String(r.source_note),
    submissionId: String(r.submission_id),
    submittedBy: String(r.submitted_by),
    recordedAt: new Date(String(r.recorded_at)).toISOString(),
  }
}

/** Everyone with apprentice status on the app record (current or not). */
export async function loadApprenticeRecords(): Promise<ApprenticeRecord[]> {
  const r = await rows(sql`
    select b.id, b.name, b.is_apprentice, b.active, b.leaving_date, b.apprentice_start_date, u.email
    from barbers b left join "user" u on u.id = b.user_id
    where b.is_apprentice order by b.name`)
  return r.map((x) => ({
    barberId: Number(x.id),
    name: String(x.name),
    isApprentice: Boolean(x.is_apprentice),
    active: Boolean(x.active),
    leavingDate: day(x.leaving_date),
    apprenticeStartDate: day(x.apprentice_start_date),
    loginEmail: x.email ? String(x.email) : null,
  }))
}

async function loadPerson(barberId: number): Promise<ApprenticeRecord | undefined> {
  const r = await rows(sql`
    select b.id, b.name, b.is_apprentice, b.active, b.leaving_date, b.apprentice_start_date, u.email
    from barbers b left join "user" u on u.id = b.user_id where b.id = ${barberId}`)
  const x = r[0]
  if (!x) return undefined
  return {
    barberId: Number(x.id),
    name: String(x.name),
    isApprentice: Boolean(x.is_apprentice),
    active: Boolean(x.active),
    leavingDate: day(x.leaving_date),
    apprenticeStartDate: day(x.apprentice_start_date),
    loginEmail: x.email ? String(x.email) : null,
  }
}

export async function loadChecks(barberIds?: number[]): Promise<VleCheck[]> {
  if (!(await vleSchemaReady())) return []
  if (barberIds && barberIds.length === 0) return []
  const r = barberIds
    ? await rows(sql`select * from vle_review_checks where barber_id in (${sql.join(barberIds.map((i) => sql`${i}`), sql`, `)}) order by id`)
    : await rows(sql`select * from vle_review_checks order by id`)
  return r.map(toCheck)
}

export type VleRecordView = {
  ready: boolean
  person: ApprenticeRecord
  summary: PersonVleSummary
  flags: MonthFlag[]
  checks: VleCheck[]
}

export async function loadVleRecord(barberId: number): Promise<VleRecordView | null> {
  const person = await loadPerson(barberId)
  if (!person || !person.isApprentice) return null
  const ready = await vleSchemaReady()
  const checks = ready ? await loadChecks([barberId]) : []
  const today = londonToday()
  return {
    ready,
    person,
    summary: personSummary(person, checks, today),
    flags: flagsFor(person, checks, today),
    checks: [...checks].reverse(),
  }
}

/** Roster for Muse: current apprentices only, with their flags. */
export async function vleRoster() {
  const today = londonToday()
  const people = await loadApprenticeRecords()
  const checks = await loadChecks(people.map((p) => p.barberId))
  return people
    .filter((p) => entryRefusal(p, today) === null)
    .map((p) => ({
      barberId: p.barberId,
      name: p.name,
      summary: personSummary(p, checks, today).label,
      flags: flagsFor(p, checks, today).map((f) => ({ month: f.month, state: f.state, label: f.label, expectedBy: f.expectedBy, evidence: f.evidence })),
    }))
}

export type RecordResult = { barberId: number; month: string; ok: boolean; checkId?: number; duplicate?: boolean; auditId?: number; error?: string }

/** Records a Muse VLE submission. Each entry is checked against the app record; nothing creates apprentice status. */
export async function recordVleSubmission(sub: VleSubmission, submittedBy: string): Promise<RecordResult[]> {
  const today = londonToday()
  const results: RecordResult[] = []
  for (const e of sub.entries) {
    const person = await loadPerson(e.barberId)
    const refusal = entryRefusal(person, today)
    if (refusal) {
      results.push({ barberId: e.barberId, month: e.month, ok: false, error: refusal })
      continue
    }
    const inserted = await rows(sql`
      insert into vle_review_checks
        (barber_id, month, check_date, review_number, review_status, vle_status, on_break, source, source_note, submission_id, submitted_by)
      values (${e.barberId}, ${e.month}, ${sub.checkDate}, ${e.reviewNumber}, ${e.reviewStatus}, ${e.vleStatus}, ${e.onBreak},
        ${VLE_SOURCE_LABEL}, ${sub.sourceNote}, ${sub.submissionId}, ${submittedBy})
      on conflict (barber_id, submission_id) do nothing
      returning *`)
    if (!inserted[0]) {
      const existing = await rows(sql`select id from vle_review_checks where barber_id = ${e.barberId} and submission_id = ${sub.submissionId}`)
      results.push({ barberId: e.barberId, month: e.month, ok: true, duplicate: true, checkId: Number(existing[0]?.id) })
      continue
    }
    const check = toCheck(inserted[0])
    const flag = flagsFor(person as ApprenticeRecord, await loadChecks([e.barberId]), today).find((f) => f.month === e.month)
    const [a] = await db
      .insert(hrAuditLog)
      .values({
        barberId: e.barberId,
        entity: VLE_AUDIT_ENTITY,
        entityId: String(check.id),
        action: "recorded",
        summary: `VLE review check recorded for ${e.month}: ${flag?.evidence ?? ""} → ${flag?.label ?? ""}`,
        detail: { source: VLE_SOURCE_LABEL, sourceNote: sub.sourceNote, submissionId: sub.submissionId, check, flagState: flag?.state ?? null },
        actorUserId: null,
        actorName: submittedBy,
      })
      .returning({ id: hrAuditLog.id })
    results.push({ barberId: e.barberId, month: e.month, ok: true, checkId: check.id, auditId: a.id })
  }
  return results
}

// ---------- chase ----------

async function priorChases(): Promise<{ chases: PriorChase[]; lastSummaryOn: string | null }> {
  const [c, s] = await Promise.all([
    rows(sql`select barber_id, created_at from hr_audit_log where entity = ${VLE_CHASE_AUDIT_ENTITY} and action = 'sent'`),
    rows(sql`select max(created_at) as at from email_log where kind = ${VLE_SUMMARY_KIND} and status = 'sent'`),
  ])
  return {
    chases: c.map((r) => ({ barberId: Number(r.barber_id), at: new Date(String(r.created_at)).toISOString() })),
    lastSummaryOn: s[0]?.at ? new Date(String(s[0].at)).toISOString().slice(0, 10) : null,
  }
}

export type VleChaseResult = {
  rule: string
  dryRun: boolean
  blocked: string | null
  today: string
  plan: Omit<VleChasePlanRow, "to">[]
  summary: "would-send" | "sent" | "not-needed" | "failed"
  sent: { barberId: number; auditId: number }[]
  failed: { barberId: number; error: string }[]
}

export async function runVleChase(opts: { dry?: boolean } = {}): Promise<VleChaseResult> {
  const today = londonToday()
  const blocked = !(await vleSchemaReady()) ? "VLE review migration not applied." : vleWriteBlock()
  const people = blocked && !(await vleSchemaReady()) ? [] : await loadApprenticeRecords()
  const checks = await loadChecks(people.map((p) => p.barberId))
  const prior = await priorChases()
  const plan = planVleChases({ people, checks, prior: prior.chases, today })
  const wantSummary = shouldSendSummary(plan, prior.lastSummaryOn, today)
  const dryRun = Boolean(opts.dry) || blocked !== null
  const result: VleChaseResult = {
    rule: VLE_CHASE_RULE,
    dryRun,
    blocked,
    today,
    plan: plan.map(({ to: _to, ...rest }) => rest),
    summary: wantSummary ? "would-send" : "not-needed",
    sent: [],
    failed: [],
  }
  if (dryRun) return result
  for (const row of plan) {
    if (row.decision !== "send" || !row.to) continue
    const mail = buildVleChaseEmail(row.name, row.months)
    const res = await sendEmail({ to: row.to, from: mail.from, replyTo: mail.replyTo, subject: mail.subject, html: mail.html, kind: VLE_CHASE_KIND })
    if (!res.ok) {
      result.failed.push({ barberId: row.barberId, error: res.error ?? res.skipped ?? "send failed" })
      continue
    }
    const [a] = await db
      .insert(hrAuditLog)
      .values({
        barberId: row.barberId,
        entity: VLE_CHASE_AUDIT_ENTITY,
        entityId: String(row.barberId),
        action: "sent",
        summary: `Monthly VLE review chase sent: ${row.months.join(", ")} not confirmed with the training provider`,
        detail: { rule: VLE_CHASE_RULE, months: row.months, kind: VLE_CHASE_KIND },
        actorUserId: null,
        actorName: "System (VLE review chase)",
      })
      .returning({ id: hrAuditLog.id })
    result.sent.push({ barberId: row.barberId, auditId: a.id })
  }
  if (wantSummary) {
    const mail = buildVleSummaryEmail(plan, today)
    const res = await sendEmail({ to: RAVI_EMAIL, from: mail.from, replyTo: mail.replyTo, subject: mail.subject, html: mail.html, kind: VLE_SUMMARY_KIND })
    result.summary = res.ok ? "sent" : "failed"
  }
  return result
}
