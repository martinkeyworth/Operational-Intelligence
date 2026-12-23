import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { audit } from "@/lib/hr-audit"
import { londonToday } from "@/lib/pay-rates"
import {
  HR_SOURCE,
  PERSONAL_FIELDS,
  SELF_SOURCE,
  auditDetail,
  completionState,
  fieldLabel,
  missingPersonalDetails,
  validatePersonalDetails,
  writableChanges,
  type CompletionState,
  type PersonalDetails,
  type PersonalKey,
} from "@/lib/personal-details-shared"

type Row = Record<string, unknown>
const rowsOf = (res: unknown) => ((res as { rows?: Row[] }).rows ?? (res as Row[])) as Row[]

const COLUMN: Record<PersonalKey, string> = {
  emergencyContactName: "emergency_contact_name",
  emergencyContactRelationship: "emergency_contact_relationship",
  emergencyContactPhone: "emergency_contact_phone",
  homeAddress: "home_address",
  niNumber: "ni_number",
  dateOfBirth: "date_of_birth",
}

/** The two new columns exist only once scripts/personal-details.sql is applied. */
export async function personalSchemaReady(): Promise<boolean> {
  const r = rowsOf(
    await db.execute(sql`
      select count(*)::int as n from information_schema.columns
      where table_name = 'barbers' and column_name in ('ni_number', 'emergency_contact_relationship')`),
  )
  return Number(r[0]?.n ?? 0) === 2
}

const toDetails = (r: Row | undefined): PersonalDetails => {
  const out = {} as PersonalDetails
  for (const f of PERSONAL_FIELDS) {
    const v = r?.[COLUMN[f.key]]
    out[f.key] = v == null || v === "" ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, f.key === "dateOfBirth" ? 10 : undefined)
  }
  return out
}

const selectCols = (ready: boolean) =>
  ready
    ? sql`emergency_contact_name, emergency_contact_relationship, emergency_contact_phone, home_address, ni_number, date_of_birth::text as date_of_birth`
    : sql`emergency_contact_name, null as emergency_contact_relationship, emergency_contact_phone, home_address, null as ni_number, date_of_birth::text as date_of_birth`

export async function loadPersonalDetails(barberId: number): Promise<{ details: PersonalDetails; ready: boolean } | null> {
  const ready = await personalSchemaReady()
  const r = rowsOf(await db.execute(sql`select ${selectCols(ready)} from barbers where id = ${barberId}`))[0]
  if (!r) return null
  return { details: toDetails(r), ready }
}

export type PersonalDirectoryRow = {
  barberId: number
  name: string
  active: boolean
  hasLogin: boolean
  missing: PersonalKey[]
  state: CompletionState
}

/** Completion state for everyone, for the HR panel on /people. */
export async function loadPersonalCompletion(): Promise<{ rows: PersonalDirectoryRow[]; ready: boolean }> {
  const ready = await personalSchemaReady()
  const rows = rowsOf(
    await db.execute(sql`select id, name, active, user_id, ${selectCols(ready)} from barbers order by active desc, name`),
  )
  return {
    ready,
    rows: rows.map((r) => {
      const details = toDetails(r)
      const p = { hasLogin: r.user_id != null, active: Boolean(r.active), details }
      return {
        barberId: Number(r.id),
        name: String(r.name),
        active: p.active,
        hasLogin: p.hasLogin,
        missing: missingPersonalDetails(details),
        state: completionState(p),
      }
    }),
  }
}

export type SaveResult = { ok: true; changed: number } | { ok: false; error: string }

/**
 * Write personal details. HR may set/correct any field; the person may only fill
 * their own gaps. Every change is audit-logged (NI value never in the log).
 * Preview deployments share the production database, so they never write.
 */
export async function savePersonalDetails(
  barberId: number,
  input: Partial<Record<PersonalKey, string>>,
  source: typeof SELF_SOURCE | typeof HR_SOURCE,
  actor: { id: string; name: string },
): Promise<SaveResult> {
  if (process.env.VERCEL_ENV === "preview") return { ok: false, error: "Preview deployments can't save personal details." }
  if (!(await personalSchemaReady())) return { ok: false, error: "Personal details aren't switched on yet." }
  const v = validatePersonalDetails(input, londonToday())
  if (!v.ok) return v
  const current = await loadPersonalDetails(barberId)
  if (!current) return { ok: false, error: "We couldn't find that record." }
  const changes = writableChanges(current.details, v.values, source)
  if (!changes.length) return { ok: true, changed: 0 }

  const sets = changes.map((c) =>
    c.key === "dateOfBirth" ? sql`${sql.raw(COLUMN[c.key])} = ${c.to}::date` : sql`${sql.raw(COLUMN[c.key])} = ${c.to}`,
  )
  await db.execute(sql`update barbers set ${sql.join(sets, sql`, `)}, details_updated_at = now() where id = ${barberId}`)

  await audit({
    barberId,
    entity: "personal_details",
    entityId: barberId,
    action: source,
    summary: `${source === SELF_SOURCE ? "Self-supplied" : "HR entered"}: ${changes.map((c) => fieldLabel(c.key).toLowerCase()).join(", ")}`,
    detail: { source, ...auditDetail(changes) },
    actor,
  })
  return { ok: true, changed: changes.length }
}
