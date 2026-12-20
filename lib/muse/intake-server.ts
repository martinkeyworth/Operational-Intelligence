import "server-only"
import { COO_EMAIL, isCeoEmail, type AccessUser } from "@/lib/access-types"
import { loadMuseInputs } from "@/lib/muse/inputs"
import { MIN_SECRET_LENGTH, type IntakeRole } from "@/lib/muse/intake-shared"
import { MemoryIntakeStore } from "@/lib/muse/intake-memory-shared"
import type { IntakeData, IntakeDeps, Viewer } from "@/lib/muse/intake-handler-shared"

export type IntakeAvailability =
  | { enabled: true; mode: "preview-memory" }
  | { enabled: false; reason: "not-configured" | "production-storage-pending" }

function intakeSecret(): string | null {
  const s = process.env.MUSE_INTAKE_SECRET
  return s && s.length >= MIN_SECRET_LENGTH ? s : null
}

/**
 * Preview shares the production database, so the only adapter built is the
 * in-memory preview store. Production stays disabled until the Postgres
 * adapter + scripts/muse-intake.sql are reviewed and applied.
 */
export function intakeAvailability(): IntakeAvailability {
  if (!intakeSecret()) return { enabled: false, reason: "not-configured" }
  if (process.env.VERCEL_ENV === "production") return { enabled: false, reason: "production-storage-pending" }
  return { enabled: true, mode: "preview-memory" }
}

const globalStore = globalThis as unknown as { __museIntakeStore?: MemoryIntakeStore }

export function intakeStore(): MemoryIntakeStore | null {
  if (!intakeAvailability().enabled) return null
  globalStore.__museIntakeStore ??= new MemoryIntakeStore()
  return globalStore.__museIntakeStore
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

export function intakeDeps(): IntakeDeps {
  const enabled = intakeAvailability().enabled
  return { secret: enabled ? intakeSecret() : null, store: intakeStore(), load: () => loadIntakeData() }
}

export function roleFor(user: Pick<AccessUser, "email">): IntakeRole {
  if (isCeoEmail(user.email)) return "ceo"
  if (user.email.toLowerCase() === COO_EMAIL) return "coo"
  return "leadership"
}

export const viewerFor = (user: AccessUser): Viewer => ({ userId: user.id, name: user.name, role: roleFor(user) })
