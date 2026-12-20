import "server-only"
import { COO_EMAIL, isCeoEmail, type AccessUser } from "@/lib/access-types"
import { pool } from "@/lib/db"
import { loadMuseInputs } from "@/lib/muse/inputs"
import { MIN_SECRET_LENGTH, type IntakeRole } from "@/lib/muse/intake-shared"
import { MemoryIntakeStore } from "@/lib/muse/intake-memory-shared"
import { PgIntakeStore, museIntakeSchemaReady, type PgDb } from "@/lib/muse/intake-pg"
import type { IntakeStore } from "@/lib/muse/intake-store-shared"
import type { IntakeData, IntakeDeps, Viewer } from "@/lib/muse/intake-handler-shared"

export type IntakeAvailability =
  | { enabled: true; mode: "preview-memory" | "postgres" }
  | { enabled: false; reason: "not-configured" | "schema-missing" }

function intakeSecret(): string | null {
  const s = process.env.MUSE_INTAKE_SECRET
  return s && s.length >= MIN_SECRET_LENGTH ? s : null
}

const isProduction = () => process.env.VERCEL_ENV === "production"

const g = globalThis as unknown as { __museIntakeStore?: MemoryIntakeStore; __musePgStore?: PgIntakeStore; __museSchemaReady?: boolean }

/** Only a positive result is cached, so applying the migration takes effect without a redeploy. */
async function schemaReady(): Promise<boolean> {
  if (g.__museSchemaReady) return true
  try {
    g.__museSchemaReady = await museIntakeSchemaReady(pool as unknown as PgDb)
  } catch {
    g.__museSchemaReady = false
  }
  return g.__museSchemaReady
}

/**
 * Production: Postgres (scripts/muse-intake.sql), enabled only once the secret is
 * set and every intake table exists. Preview and local dev share the production
 * database, so they use the in-memory store and never write to it.
 */
export async function intakeAvailability(): Promise<IntakeAvailability> {
  if (!intakeSecret()) return { enabled: false, reason: "not-configured" }
  if (!isProduction()) return { enabled: true, mode: "preview-memory" }
  return (await schemaReady()) ? { enabled: true, mode: "postgres" } : { enabled: false, reason: "schema-missing" }
}

export async function intakeStore(): Promise<IntakeStore | null> {
  const a = await intakeAvailability()
  if (!a.enabled) return null
  if (a.mode === "postgres") return (g.__musePgStore ??= new PgIntakeStore(pool as unknown as PgDb))
  return (g.__museIntakeStore ??= new MemoryIntakeStore())
}

export async function loadIntakeData(nowMs = Date.now()): Promise<IntakeData> {
  const inputs = await loadMuseInputs(nowMs)
  return {
    pack: inputs.pack,
    owners: inputs.owners,
    open: inputs.openItems,
    raidRefs: inputs.raidFocus.map((r) => r.ref),
    todayISO: new Date(nowMs).toISOString().slice(0, 10),
  }
}

export async function intakeDeps(): Promise<IntakeDeps> {
  const store = await intakeStore()
  return { secret: store ? intakeSecret() : null, store, load: () => loadIntakeData() }
}

export function roleFor(user: Pick<AccessUser, "email">): IntakeRole {
  if (isCeoEmail(user.email)) return "ceo"
  if (user.email.toLowerCase() === COO_EMAIL) return "coo"
  return "leadership"
}

export const viewerFor = (user: AccessUser): Viewer => ({ userId: user.id, name: user.name, role: roleFor(user) })
