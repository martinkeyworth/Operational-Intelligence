import "server-only"
import { cache } from "react"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  isCandidateType,
  mapLegacyStage,
  type ApprovalRecord,
  type CandidateType,
  type EmploymentType,
  type HireDetails,
  type PipelineStage,
} from "@/lib/recruitment/pipeline-shared"

type Rows = Record<string, unknown>[]
const rowsOf = (res: unknown): Rows => (res as { rows?: Rows }).rows ?? (res as Rows)
const str = (v: unknown) => (v === null || v === undefined ? null : String(v))
const day = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null)

export const PIPELINE_PREVIEW_LOCK =
  "This is a preview build, which shares the live database, so pipeline changes are locked here. Nothing was saved or sent."
export const PIPELINE_MIGRATION_PENDING =
  "The barber contact pipeline needs a database update (scripts/barber-contact-pipeline.sql) that hasn't been applied yet. Nothing was saved."

export const pipelineSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const r = rowsOf(
      await db.execute(sql`select
        to_regclass('public.recruitment_outreach_approvals') is not null as a,
        to_regclass('public.recruitment_hire_details') is not null as b,
        exists (select 1 from information_schema.columns
          where table_name = 'recruitment_candidates' and column_name = 'pipeline_stage') as c`),
    )[0]
    return r?.a === true && r?.b === true && r?.c === true
  } catch (e) {
    console.error("[recruitment] schema readiness check failed", e)
    return false
  }
})

/** Every pipeline write goes through this: refuses on preview and before migration. */
export async function pipelineWriteBlock(): Promise<string | null> {
  if (process.env.VERCEL_ENV !== "production") return PIPELINE_PREVIEW_LOCK
  if (!(await pipelineSchemaReady())) return PIPELINE_MIGRATION_PENDING
  return null
}

export type PipelineCandidate = {
  id: number
  name: string
  handle: string | null
  channel: string | null
  location: string | null
  sourceCrawlDate: string | null
  workLiked: string | null
  shop: string | null
  ownerUserId: string | null
  notes: string | null
  stage: PipelineStage
  legacyStage: string
  legacyStatus: string
  mappingNote: string | null
  contactedOn: string | null
  personnelBarberId: number | null
  /** null = not set (all 7 legacy rows); mailbox routing refuses until set. */
  candidateType: CandidateType | null
}

/** Reads legacy rows read-only and maps them; uses new columns only once migrated. */
export async function loadPipeline(): Promise<{ candidates: PipelineCandidate[]; migrated: boolean }> {
  const migrated = await pipelineSchemaReady()
  const res = migrated
    ? await db.execute(sql`select id, name, stage, status, owner_user_id, notes, contacted_on,
        handle, channel, location, source_crawl_date, work_liked, shop, pipeline_stage, personnel_barber_id,
        candidate_type
        from recruitment_candidates order by id`)
    : await db.execute(sql`select id, name, stage, status, owner_user_id, notes, contacted_on
        from recruitment_candidates order by id`)
  const candidates = rowsOf(res).map((r) => {
    const legacyStage = String(r.stage)
    const legacyStatus = String(r.status)
    const mapped = migrated && r.pipeline_stage
      ? { stage: String(r.pipeline_stage) as PipelineStage, note: null }
      : mapLegacyStage(legacyStage, legacyStatus)
    return {
      id: Number(r.id),
      name: String(r.name),
      handle: str(r.handle),
      channel: str(r.channel),
      location: str(r.location),
      sourceCrawlDate: day(r.source_crawl_date),
      workLiked: str(r.work_liked),
      shop: str(r.shop),
      ownerUserId: str(r.owner_user_id),
      notes: str(r.notes) || null,
      stage: mapped.stage,
      legacyStage,
      legacyStatus,
      mappingNote: mapped.note,
      contactedOn: day(r.contacted_on),
      personnelBarberId: r.personnel_barber_id == null ? null : Number(r.personnel_barber_id),
      candidateType: isCandidateType(r.candidate_type) ? r.candidate_type : null,
    }
  })
  return { candidates, migrated }
}

export async function loadApprovals(candidateId: number): Promise<ApprovalRecord[]> {
  if (!(await pipelineSchemaReady())) return []
  const res = await db.execute(sql`select id, candidate_id, channel, handle, from_mailbox, message_text, approval_hash,
      approved_by_email, approved_at, revoked_at, sent_at
      from recruitment_outreach_approvals where candidate_id = ${candidateId} order by id desc`)
  return rowsOf(res).map((r) => ({
    id: Number(r.id),
    candidateId: Number(r.candidate_id),
    channel: String(r.channel),
    handle: String(r.handle),
    fromMailbox: String(r.from_mailbox),
    text: String(r.message_text),
    hash: String(r.approval_hash),
    approvedByEmail: String(r.approved_by_email),
    approvedAt: String(r.approved_at),
    revokedAt: str(r.revoked_at),
    sentAt: str(r.sent_at),
  }))
}

export async function loadHireDetails(candidateId: number): Promise<HireDetails | null> {
  if (!(await pipelineSchemaReady())) return null
  const r = rowsOf(await db.execute(sql`select * from recruitment_hire_details where candidate_id = ${candidateId}`))[0]
  if (!r) return null
  return {
    jobRole: str(r.job_role),
    siteId: r.site_id == null ? null : Number(r.site_id),
    managerUserId: str(r.manager_user_id),
    email: str(r.email),
    emergencyContactName: str(r.emergency_contact_name),
    emergencyContactPhone: str(r.emergency_contact_phone),
    startDate: day(r.start_date),
    employmentType: (str(r.employment_type) as EmploymentType | null) ?? null,
    barberSplitPct: r.barber_split_pct == null ? null : Number(r.barber_split_pct),
    careerPath: str(r.career_path),
  }
}
