import "server-only"
import { cache } from "react"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import type { Attestation, ConfirmRole } from "@/lib/confirmation-rules-shared"
import type { AbsenceReason } from "@/lib/holiday-deduction-shared"

type Rows = Record<string, unknown>[]
const rowsOf = (res: unknown): Rows =>
  (res as { rows?: Rows }).rows ?? (res as Rows)

/** scripts/stage-12-confirmations.sql creates these; until then every new write refuses. */
export const confirmationSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const r = rowsOf(
      await db.execute(sql`select
        to_regclass('public.confirmation_attestations') is not null as a,
        to_regclass('public.role_confirmations') is not null as b`),
    )[0]
    return r?.a === true && r?.b === true
  } catch (e) {
    console.error("[confirmations] schema readiness check failed", e)
    return false
  }
})

/**
 * scripts/stage-16-takings-week.sql: weekly_takings.rent_edited_at/_by (so a
 * barber's RTB edit survives the daily rollup) and the 'takings-barber'
 * attestation scope. Until applied, RTB edits and barber attestations refuse.
 */
export const takingsWeekSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const r = rowsOf(
      await db.execute(sql`select
        exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'weekly_takings' and column_name = 'rent_edited_at') as a,
        exists (select 1 from pg_constraint
          where conname = 'confirmation_attestations_scope_check'
            and pg_get_constraintdef(oid) like '%takings-barber%') as b`),
    )[0]
    return r?.a === true && r?.b === true
  } catch (e) {
    console.error("[confirmations] takings-week schema check failed", e)
    return false
  }
})

export const TAKINGS_WEEK_MIGRATION_PENDING =
  "Weekly RTB edits and barber attestation need a database update that hasn't been applied yet. Nothing was saved."

export const CONFIRM_PREVIEW_LOCK =
  "This is a preview build, which shares the live database, so confirmations are locked here. Nothing was saved."
export const CONFIRM_MIGRATION_PENDING =
  "Confirmations need the Stage 12 database update (attestation records), which hasn't been applied yet. Nothing was saved."

/** Why a confirmation/attestation write must be refused now, or null. */
export async function confirmationWriteBlock(): Promise<string | null> {
  if (process.env.VERCEL_ENV === "preview") return CONFIRM_PREVIEW_LOCK
  if (!(await confirmationSchemaReady())) return CONFIRM_MIGRATION_PENDING
  return null
}

export async function latestAttestation(recordKey: string): Promise<Attestation | null> {
  if (!(await confirmationSchemaReady())) return null
  const r = rowsOf(
    await db.execute(sql`select * from confirmation_attestations
      where record_key = ${recordKey} order by attested_at desc, id desc limit 1`),
  )[0]
  if (!r) return null
  return {
    scope: r.scope as Attestation["scope"],
    recordKey: String(r.record_key),
    period: String(r.period),
    version: String(r.version),
    text: String(r.text),
    attestedByUserId: String(r.attested_by_user_id),
    attestedByName: String(r.attested_by_name),
    attestedAt: new Date(r.attested_at as string).toISOString(),
    values: (r.values_json ?? {}) as Attestation["values"],
    valuesFingerprint: String(r.values_fingerprint),
    invalidatedAt: r.invalidated_at ? new Date(r.invalidated_at as string).toISOString() : null,
  }
}

/** Append-only: a new attestation row each time; earlier ones are invalidated, never edited away. */
export async function recordAttestation(a: Attestation): Promise<void> {
  await db.execute(sql`update confirmation_attestations set invalidated_at = now()
    where record_key = ${a.recordKey} and invalidated_at is null`)
  await db.execute(sql`insert into confirmation_attestations
    (scope, record_key, period, version, text, attested_by_user_id, attested_by_name, attested_at, values_json, values_fingerprint)
    values (${a.scope}, ${a.recordKey}, ${a.period}, ${a.version}, ${a.text}, ${a.attestedByUserId},
      ${a.attestedByName}, ${a.attestedAt}, ${JSON.stringify(a.values)}::jsonb, ${a.valuesFingerprint})`)
}

function rowToAttestation(r: Record<string, unknown>): Attestation {
  return {
    scope: r.scope as Attestation["scope"],
    recordKey: String(r.record_key),
    period: String(r.period),
    version: String(r.version),
    text: String(r.text),
    attestedByUserId: String(r.attested_by_user_id),
    attestedByName: String(r.attested_by_name),
    attestedAt: new Date(r.attested_at as string).toISOString(),
    values: (r.values_json ?? {}) as Attestation["values"],
    valuesFingerprint: String(r.values_fingerprint),
    invalidatedAt: r.invalidated_at ? new Date(r.invalidated_at as string).toISOString() : null,
  }
}

/** Latest attestation per record key for keys starting with `prefix` (e.g. "takings:"). */
export async function latestAttestationsByPrefix(prefix: string): Promise<Map<string, Attestation>> {
  const out = new Map<string, Attestation>()
  if (!(await confirmationSchemaReady())) return out
  const rows = rowsOf(
    await db.execute(sql`select distinct on (record_key) * from confirmation_attestations
      where record_key like ${prefix + "%"} order by record_key, attested_at desc, id desc`),
  )
  for (const r of rows) out.set(String(r.record_key), rowToAttestation(r))
  return out
}

export async function invalidateAttestation(recordKey: string, changed: string[] = []): Promise<void> {
  if (!(await confirmationSchemaReady())) return
  await db.execute(sql`update confirmation_attestations set invalidated_at = now(),
      invalidated_fields = ${JSON.stringify(changed)}::jsonb
    where record_key = ${recordKey} and invalidated_at is null`)
}

export const absenceReasonSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const r = rowsOf(await db.execute(sql`select to_regclass('public.holiday_day_reasons') is not null as a`))[0]
    return r?.a === true
  } catch (e) {
    console.error("[confirmations] holiday_day_reasons readiness check failed", e)
    return false
  }
})

export type StoredAbsenceReason = {
  date: string
  reason: AbsenceReason
  hoursDeducted: number
  rosteredHours: number
  confirmedByName: string
  confirmedAt: string
}

/** Live (not withdrawn) confirmed reasons for a person in a leave year. Empty until the migration is applied. */
export async function absenceReasonsFor(barberId: number, year: number): Promise<StoredAbsenceReason[]> {
  if (!(await absenceReasonSchemaReady())) return []
  return rowsOf(
    await db.execute(sql`select day::text as day, reason, hours_deducted, rostered_hours, confirmed_by_name, confirmed_at
      from holiday_day_reasons where barber_id = ${barberId} and withdrawn_at is null
      and day between ${`${year}-01-01`} and ${`${year}-12-31`}`),
  ).map((r) => ({
    date: String(r.day),
    reason: r.reason as AbsenceReason,
    hoursDeducted: Number(r.hours_deducted),
    rosteredHours: Number(r.rostered_hours),
    confirmedByName: String(r.confirmed_by_name),
    confirmedAt: new Date(r.confirmed_at as string).toISOString(),
  }))
}

/** Supersedes any earlier live reason for the day (withdrawn, never deleted). */
export async function recordAbsenceReason(i: {
  barberId: number
  date: string
  reason: AbsenceReason
  rosteredHours: number
  rotaSource: string | null
  hoursDeducted: number
  ruleVersion: string
  userId: string
  userName: string
}): Promise<void> {
  await db.execute(sql`update holiday_day_reasons set withdrawn_at = now()
    where barber_id = ${i.barberId} and day = ${i.date} and withdrawn_at is null`)
  await db.execute(sql`insert into holiday_day_reasons
    (barber_id, day, reason, rostered_hours, rota_source, hours_deducted, rule_version, confirmed_by_user_id, confirmed_by_name)
    values (${i.barberId}, ${i.date}, ${i.reason}, ${i.rosteredHours}, ${i.rotaSource}, ${i.hoursDeducted},
      ${i.ruleVersion}, ${i.userId}, ${i.userName})`)
}

export async function roleConfirmationsFor(siteId: number, weekEnding: string): Promise<{ userId: string; role: ConfirmRole; attested: boolean }[]> {
  if (!(await confirmationSchemaReady())) return []
  return rowsOf(
    await db.execute(sql`select user_id, role, attested from role_confirmations
      where site_id = ${siteId} and week_ending = ${weekEnding} and withdrawn_at is null`),
  ).map((r) => ({ userId: String(r.user_id), role: r.role as ConfirmRole, attested: r.attested === true }))
}

export async function recordRoleConfirmation(i: {
  siteId: number
  weekEnding: string
  userId: string
  role: ConfirmRole
  attested: boolean
}): Promise<void> {
  await db.execute(sql`insert into role_confirmations (site_id, week_ending, user_id, role, attested)
    values (${i.siteId}, ${i.weekEnding}, ${i.userId}, ${i.role}, ${i.attested})
    on conflict (site_id, week_ending, user_id, role) where withdrawn_at is null do nothing`)
}
