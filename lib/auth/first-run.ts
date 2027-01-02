import "server-only"
import { pool } from "@/lib/db"
import type { PasswordRequirement, RequirementReason } from "@/lib/auth/first-run-shared"

const UNDEFINED_TABLE = "42P01"
const UNDEFINED_COLUMN = "42703"

function isMissingSchema(e: unknown): boolean {
  const code = (e as { code?: string } | null)?.code
  return code === UNDEFINED_TABLE || code === UNDEFINED_COLUMN
}

/** True once scripts/first-run-sign-in.sql has been applied. */
export async function firstRunSchemaReady(): Promise<boolean> {
  const { rows } = await pool.query<{ ready: boolean }>(
    `select to_regclass('public.password_setup_requirements') is not null
        and exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'barbers' and column_name = 'email') as ready`,
  )
  return rows[0]?.ready === true
}

/** Live requirements for a login. Before the migration there are none. */
export async function requirementsFor(userId: string): Promise<PasswordRequirement[]> {
  try {
    const { rows } = await pool.query<{ reason: RequirementReason; cleared_at: Date | null }>(
      `select reason, cleared_at from password_setup_requirements where user_id = $1`,
      [userId],
    )
    return rows.map((r) => ({ reason: r.reason, clearedAt: r.cleared_at }))
  } catch (e) {
    if (isMissingSchema(e)) return []
    throw e
  }
}

export async function requirementsForEmail(email: string): Promise<PasswordRequirement[]> {
  try {
    const { rows } = await pool.query<{ reason: RequirementReason; cleared_at: Date | null }>(
      `select r.reason, r.cleared_at
         from password_setup_requirements r join "user" u on u.id = r.user_id
        where lower(u.email) = lower($1)`,
      [email],
    )
    return rows.map((r) => ({ reason: r.reason, clearedAt: r.cleared_at }))
  } catch (e) {
    if (isMissingSchema(e)) return []
    throw e
  }
}

/** Record (or replace) the live requirement for a login. */
export async function recordRequirement(input: {
  userId: string
  reason: RequirementReason
  barberId: number | null
  actor: { id: string | null; name: string }
}): Promise<void> {
  await pool.query(
    `insert into password_setup_requirements (user_id, reason, barber_id, created_by_user_id, created_by_name)
     values ($1, $2, $3, $4, $5)
     on conflict (user_id) do update
       set reason = excluded.reason,
           barber_id = coalesce(excluded.barber_id, password_setup_requirements.barber_id),
           created_by_user_id = excluded.created_by_user_id,
           created_by_name = excluded.created_by_name,
           created_at = now(),
           cleared_at = null,
           cleared_reason = null`,
    [input.userId, input.reason, input.barberId, input.actor.id, input.actor.name],
  )
}

export type InviteCandidate = {
  barberId: number
  name: string
  siteName: string | null
  recordEmail: string | null
  userId: string | null
  pendingInvite: boolean
}

/**
 * Active person records that need a sign-in: no login yet, or a login created
 * by an invite that hasn't been used. Empty before the migration.
 */
export async function loadInviteCandidates(): Promise<InviteCandidate[]> {
  try {
    const { rows } = await pool.query<{
      id: number; name: string; site_name: string | null; email: string | null; user_id: string | null; pending: boolean
    }>(
      `select b.id, b.name, s.name as site_name, b.email, b.user_id,
              (r.user_id is not null) as pending
         from barbers b
         left join sites s on s.id = b.site_id
         left join password_setup_requirements r
                on r.user_id = b.user_id and r.reason = 'invite' and r.cleared_at is null
        where b.active = true and (b.user_id is null or r.user_id is not null)
        order by b.name`,
    )
    return rows.map((r) => ({
      barberId: r.id,
      name: r.name,
      siteName: r.site_name,
      recordEmail: r.email,
      userId: r.user_id,
      pendingInvite: r.pending,
    }))
  } catch (e) {
    if (isMissingSchema(e)) return []
    throw e
  }
}

/** The person has set their own password: clear any live requirement. */
export async function clearRequirement(userId: string, clearedReason: string): Promise<void> {
  try {
    await pool.query(
      `update password_setup_requirements
          set cleared_at = now(), cleared_reason = $2
        where user_id = $1 and cleared_at is null`,
      [userId, clearedReason],
    )
  } catch (e) {
    if (!isMissingSchema(e)) throw e
  }
}
