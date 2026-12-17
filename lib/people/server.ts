import "server-only"
import { getAccessUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import type { AccessUser } from "@/lib/access-types"
import { FIXTURE_TODAY, PERSONAS, fixtureData, parsePersona, type PersonaKey } from "./fixtures"
import { isIsoDate, type ISODate, type PeopleData, type Viewer } from "./types"

/**
 * Stage 10 runs on synthetic fixtures only. The migration
 * (scripts/stage-10-people-system.sql) is not applied, nothing here reads or
 * writes live people records, and there is no send path.
 *
 * Only a real HR login (Martin, Cosmin, Luke) can open the exemplar. Inside it,
 * HR can view as a synthetic persona to demonstrate the manager and staff
 * boundaries — every read still goes through the same server-side handlers.
 */
export const PEOPLE_SYSTEM_DATA_SOURCE = "synthetic" as const

export type PeopleContext = {
  user: AccessUser
  persona: PersonaKey
  viewer: Viewer
  data: PeopleData
  today: ISODate
  asOf: ISODate
}

export function canOpenExemplar(user: AccessUser | null): user is AccessUser {
  return !!user && isHrUser(user)
}

export function resolveContext(user: AccessUser, params: { as?: string | null; asOf?: string | null }): PeopleContext {
  const persona = parsePersona(params.as)
  const asOf = params.asOf && isIsoDate(params.asOf) ? params.asOf : FIXTURE_TODAY
  return { user, persona, viewer: PERSONAS[persona].viewer, data: fixtureData(), today: FIXTURE_TODAY, asOf }
}

/** API routes: real HR session required, then the persona decides scope. */
export async function apiContext(req: Request): Promise<{ ctx: PeopleContext } | { status: 401 | 403; error: string }> {
  const user = await getAccessUser()
  if (!user) return { status: 401, error: "Sign in first." }
  if (!canOpenExemplar(user)) return { status: 403, error: "The Stage 10 exemplar is HR only while it is in preview." }
  const url = new URL(req.url)
  return { ctx: resolveContext(user, { as: url.searchParams.get("as"), asOf: url.searchParams.get("asOf") }) }
}
