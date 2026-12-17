import "server-only"
import { getAccessUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import type { AccessUser } from "@/lib/access-types"
import { londonToday } from "@/lib/pay-rates"
import { loadLivePeople, type LivePeople } from "./live"
import { isIsoDate, type ISODate, type PeopleData, type Viewer } from "./types"

/**
 * Stage 10 reads live records: barbers, users, payslips and confirmations,
 * plus the Stage 10 history tables. The viewer is always the signed-in user —
 * there is no "view as" on live data. Scope (HR / manager / self) is decided
 * server-side by viewLevel(); nothing here sends anything to TaxAssist.
 */
export const PEOPLE_SYSTEM_DATA_SOURCE = "live" as const

export type PeopleContext = {
  user: AccessUser
  viewer: Viewer
  data: PeopleData
  gaps: LivePeople["gaps"]
  migrated: boolean
  today: ISODate
  asOf: ISODate
}

export async function resolveContext(user: AccessUser, params: { asOf?: string | null }): Promise<PeopleContext> {
  const live = await loadLivePeople()
  const today = londonToday()
  const asOf = params.asOf && isIsoDate(params.asOf) ? params.asOf : today
  const viewer: Viewer = { personId: live.personForUser(user.id), isHr: isHrUser(user) }
  return { user, viewer, data: live.data, gaps: viewer.isHr ? live.gaps : [], migrated: live.migrated, today, asOf }
}

/** API routes: a real session is required; scope then comes from viewLevel(). */
export async function apiContext(req: Request): Promise<{ ctx: PeopleContext } | { status: 401 | 403; error: string }> {
  const user = await getAccessUser()
  if (!user) return { status: 401, error: "Sign in first." }
  const url = new URL(req.url)
  return { ctx: await resolveContext(user, { asOf: url.searchParams.get("asOf") }) }
}
