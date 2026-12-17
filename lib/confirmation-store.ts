import "server-only"
import { cache } from "react"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import type { Attestation, ConfirmRole } from "@/lib/confirmation-rules-shared"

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

export async function invalidateAttestation(recordKey: string): Promise<void> {
  if (!(await confirmationSchemaReady())) return
  await db.execute(sql`update confirmation_attestations set invalidated_at = now()
    where record_key = ${recordKey} and invalidated_at is null`)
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
