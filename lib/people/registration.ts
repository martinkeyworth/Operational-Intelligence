import "server-only"
// New-person registration: reads and guarded writes. Rules live in registration-shared.ts.
import { sql, type SQL } from "drizzle-orm"
import { db } from "@/lib/db"
import { audit } from "@/lib/hr-audit"
import { londonToday } from "@/lib/pay-rates"
import { COMPANY_TEAM_EMAILS } from "@/lib/access-types"
import { appendEmploymentType } from "@/lib/people/employment-type"
import { loadPersonalDetails } from "@/lib/personal-details"
import {
  EMPTY_EXTRAS,
  canCompleteRegistration,
  employmentValueFor,
  roleFor,
  validateExtras,
  writableExtraChanges,
  REGISTRATION_TYPE_LABEL,
  type RegistrationExtras,
  type RegistrationStatus,
  type Step1Values,
} from "@/lib/people/registration-shared"

type Row = Record<string, unknown>
async function rows(q: SQL): Promise<Row[]> {
  const res = await db.execute(q)
  return (res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])
}

export const REGISTRATION_WRITE_LOCK =
  "Registration can only be saved on the live app. This preview shares the live database, so saving is switched off here."

/** Preview and local workspaces share the production database, so only production writes. */
export const registrationWriteBlock = (): string | null =>
  process.env.VERCEL_ENV === "production" ? null : REGISTRATION_WRITE_LOCK

/** The new columns exist only once scripts/person-registration.sql is applied. */
export async function registrationSchemaReady(): Promise<boolean> {
  const [r] = await rows(sql`
    select count(*)::int as n from information_schema.columns
    where table_name = 'barbers' and column_name in
      ('qualifications_held', 'right_to_work_seen', 'right_to_work_seen_on', 'training_requirement', 'registration_status')`)
  return Number(r?.n ?? 0) === 5
}

const iso = (v: unknown): string | null =>
  v == null || v === "" ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)
const str = (v: unknown): string | null => (v == null || String(v).trim() === "" ? null : String(v))

const toExtras = (r: Row | undefined): RegistrationExtras => ({
  qualificationsHeld: str(r?.qualifications_held),
  rightToWorkSeen: r?.right_to_work_seen == null ? null : Boolean(r.right_to_work_seen),
  rightToWorkSeenOn: iso(r?.right_to_work_seen_on),
  trainingRequirement: str(r?.training_requirement),
})

export type RegistrationRecord = {
  barberId: number
  name: string
  hasLogin: boolean
  active: boolean
  status: RegistrationStatus | null
  extras: RegistrationExtras
  completedAt: string | null
  completedBy: string | null
}

export async function loadRegistration(barberId: number): Promise<RegistrationRecord | null> {
  if (!(await registrationSchemaReady())) return null
  const [r] = await rows(sql`
    select id, name, user_id, active, qualifications_held, right_to_work_seen, right_to_work_seen_on::text as right_to_work_seen_on,
           training_requirement, registration_status, registration_completed_at, registration_completed_by
    from barbers where id = ${barberId}`)
  if (!r) return null
  return {
    barberId: Number(r.id),
    name: String(r.name),
    hasLogin: r.user_id != null,
    active: Boolean(r.active),
    status: r.registration_status === "incomplete" || r.registration_status === "complete" ? r.registration_status : null,
    extras: toExtras(r),
    completedAt: r.registration_completed_at == null ? null : new Date(String(r.registration_completed_at)).toISOString(),
    completedBy: str(r.registration_completed_by),
  }
}

/** Extras for registration-incomplete records only, keyed by barber id, for the HR gaps view. */
export async function loadIncompleteRegistrations(): Promise<Map<number, RegistrationExtras>> {
  const out = new Map<number, RegistrationExtras>()
  if (!(await registrationSchemaReady())) return out
  const list = await rows(sql`
    select id, qualifications_held, right_to_work_seen, right_to_work_seen_on::text as right_to_work_seen_on, training_requirement
    from barbers where registration_status = 'incomplete'`)
  for (const r of list) out.set(Number(r.id), toExtras(r))
  return out
}

/** Registration status + new-field values for EVERY record, for the HR gaps view. */
export async function loadAllRegistrationFields(): Promise<Map<number, { status: RegistrationStatus | null; extras: RegistrationExtras }>> {
  const out = new Map<number, { status: RegistrationStatus | null; extras: RegistrationExtras }>()
  if (!(await registrationSchemaReady())) return out
  const list = await rows(sql`
    select id, registration_status, qualifications_held, right_to_work_seen, right_to_work_seen_on::text as right_to_work_seen_on, training_requirement
    from barbers`)
  for (const r of list)
    out.set(Number(r.id), {
      status: r.registration_status === "incomplete" || r.registration_status === "complete" ? r.registration_status : null,
      extras: toExtras(r),
    })
  return out
}

export type Option<T> = { id: T; name: string }

/** Sites and managers offered in Step 1. Managers = anyone already managing someone, site managers, and the company team. */
export async function loadRegistrationOptions(): Promise<{ sites: Option<number>[]; managers: Option<string>[] }> {
  const emails = COMPANY_TEAM_EMAILS.map((e) => sql`${e}`)
  const [siteRows, managerRows] = await Promise.all([
    rows(sql`select id, name from sites order by id`),
    rows(sql`
      select u.id, u.name from "user" u
      where u.suspended_at is null and (
        u.id in (select manager_user_id from barbers where manager_user_id is not null)
        or u.id in (select user_id from barbers where user_id is not null and active and role ilike '%manager%')
        or lower(u.email) in (${sql.join(emails, sql`, `)}))
      order by u.name`),
  ])
  return {
    sites: siteRows.map((r) => ({ id: Number(r.id), name: String(r.name) })),
    managers: managerRows.map((r) => ({ id: String(r.id), name: String(r.name) })),
  }
}

type Actor = { id: string; name: string }
export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string }

/**
 * Step 1: create the single person record (inactive until HR activates it through the
 * existing team record) with its employment type as a dated status. Registration starts
 * "incomplete" — every Step 2 field is a gap until supplied.
 */
export async function createRegistration(v: Step1Values, actor: Actor): Promise<Result<{ barberId: number }>> {
  const lock = registrationWriteBlock()
  if (lock) return { ok: false, error: lock }
  if (!(await registrationSchemaReady())) return { ok: false, error: "Registration isn't switched on yet." }

  const [dupe] = await rows(sql`select id from barbers where lower(btrim(name)) = lower(${v.fullName}) limit 1`)
  if (dupe) return { ok: false, error: `There is already a record called ${v.fullName} (#${dupe.id}). Open that record instead of registering again.` }

  const apprentice = v.employmentType === "apprentice"
  const [created] = await rows(sql`
    insert into barbers (name, site_id, role, manager_user_id, start_date, is_apprentice, apprentice_start_date, active, registration_status)
    values (${v.fullName}, ${v.siteId}, ${roleFor(v.employmentType)}, ${v.managerUserId}, ${v.startDate}::date,
            ${apprentice}, ${apprentice ? v.startDate : null}::date, false, 'incomplete')
    returning id`)
  const barberId = Number(created.id)

  await audit({
    barberId,
    entity: "person_registration",
    entityId: barberId,
    action: "registration-started",
    summary: `Registration started for ${v.fullName}: ${REGISTRATION_TYPE_LABEL[v.employmentType]}, start ${v.startDate}`,
    detail: { ...v, step: 1, startDateMeaning: apprentice ? "apprentice sign-up start date (ATS/VLE)" : "start date" },
    actor,
  })

  const emp = await appendEmploymentType(
    {
      barberId,
      value: employmentValueFor(v.employmentType),
      effectiveFrom: v.startDate,
      reason: "New person registration",
      evidence: `Registered by ${actor.name}${apprentice ? " as an apprentice" : ""}`,
    },
    null,
    actor,
  )
  if (!emp.ok) return { ok: false, error: `Record #${barberId} was created, but the employment type wasn't saved: ${emp.error}` }
  return { ok: true, barberId }
}

/** Step 2 extras. HR may set/correct; the person may only fill their own blank qualifications. Audited. */
export async function saveRegistrationExtras(
  barberId: number,
  input: { qualificationsHeld?: string; rightToWorkSeen?: string; rightToWorkSeenOn?: string; trainingRequirement?: string },
  source: "self-supplied" | "hr-entered",
  actor: Actor,
): Promise<Result<{ changed: number }>> {
  const lock = registrationWriteBlock()
  if (lock) return { ok: false, error: lock }
  const current = await loadRegistration(barberId)
  if (!current) return { ok: false, error: "Registration isn't switched on yet." }
  const v = validateExtras(input, londonToday(), current.extras)
  if (!v.ok) return v
  const changes = writableExtraChanges(current.extras, v.values, source)
  if (!changes.length) return { ok: true, changed: 0 }

  const col: Record<keyof RegistrationExtras, string> = {
    qualificationsHeld: "qualifications_held",
    rightToWorkSeen: "right_to_work_seen",
    rightToWorkSeenOn: "right_to_work_seen_on",
    trainingRequirement: "training_requirement",
  }
  const sets = changes.map((c) =>
    c.field === "rightToWorkSeenOn" ? sql`${sql.raw(col[c.field])} = ${c.to}::date` : sql`${sql.raw(col[c.field])} = ${c.to}`,
  )
  await db.execute(sql`update barbers set ${sql.join(sets, sql`, `)}, details_updated_at = now() where id = ${barberId}`)
  await audit({
    barberId,
    entity: "person_registration",
    entityId: barberId,
    action: source,
    summary: `${source === "self-supplied" ? "Self-supplied" : "HR entered"}: ${changes.map((c) => c.field).join(", ")}`,
    detail: { source, ...Object.fromEntries(changes.map((c) => [c.field, { from: c.from, to: c.to }])) },
    actor,
  })
  return { ok: true, changed: changes.length }
}

/** Mark complete. Refused while any required Step 2 field is missing. */
export async function completeRegistration(barberId: number, actor: Actor): Promise<Result> {
  const lock = registrationWriteBlock()
  if (lock) return { ok: false, error: lock }
  const [reg, personal] = await Promise.all([loadRegistration(barberId), loadPersonalDetails(barberId)])
  if (!reg || !personal?.ready) return { ok: false, error: "Registration isn't switched on yet." }
  if (reg.status === "complete") return { ok: true }
  const check = canCompleteRegistration(personal.details, reg.extras ?? EMPTY_EXTRAS)
  if (!check.ok) return { ok: false, error: check.error }

  await db.execute(sql`
    update barbers set registration_status = 'complete', registration_completed_at = now(), registration_completed_by = ${actor.name}
    where id = ${barberId} and (registration_status is null or registration_status = 'incomplete')`)
  await audit({
    barberId,
    entity: "person_registration",
    entityId: barberId,
    action: "registration-completed",
    summary: `Registration completed for ${reg.name}`,
    detail: { step: 2 },
    actor,
  })
  return { ok: true }
}
