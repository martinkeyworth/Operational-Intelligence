// Request handlers shared by the /api/people-system routes and the pages.
// Every read goes through viewLevel(), so hiding a link is never the only
// protection: a direct request for someone outside scope gets 403.

import { buildPersonView, viewLevel, visiblePeople, type PersonView } from "./access-shared"
import { buildInstruction, taxAssistCsv, type PayrollInstruction } from "./payroll-shared"
import { isIsoDate, type ISODate, type PeopleData, type Viewer } from "./types"

export type ApiResult<T> = { status: 200; body: T } | { status: 400 | 401 | 403 | 404; body: { error: string } }

export function handlePersonGet(data: PeopleData, viewer: Viewer | null, personId: string, asOf: string, today: ISODate): ApiResult<PersonView> {
  if (!viewer) return { status: 401, body: { error: "Sign in first." } }
  if (viewer.accountSuspended) return { status: 403, body: { error: "This login is suspended." } }
  if (!isIsoDate(asOf)) return { status: 400, body: { error: "asOf must be YYYY-MM-DD." } }
  if (!data.people.some((p) => p.id === personId)) return { status: 404, body: { error: "Not found." } }
  const level = viewLevel(data, viewer, personId, today)
  if (!level) return { status: 403, body: { error: "You can't see this person's record." } }
  return { status: 200, body: buildPersonView(data, personId, level, asOf) }
}

export function handlePeopleList(data: PeopleData, viewer: Viewer | null, asOf: string, today: ISODate): ApiResult<PersonView[]> {
  if (!viewer) return { status: 401, body: { error: "Sign in first." } }
  if (viewer.accountSuspended) return { status: 403, body: { error: "This login is suspended." } }
  if (!isIsoDate(asOf)) return { status: 400, body: { error: "asOf must be YYYY-MM-DD." } }
  return { status: 200, body: visiblePeople(data, viewer, today).map((r) => buildPersonView(data, r.personId, r.level, asOf)) }
}

export function handleExportGet(
  data: PeopleData,
  viewer: Viewer | null,
  periodStart: string,
  periodEnd: string,
  label: string,
): ApiResult<{ instruction: PayrollInstruction; csv: string }> {
  if (!viewer) return { status: 401, body: { error: "Sign in first." } }
  if (!viewer.isHr || viewer.accountSuspended) return { status: 403, body: { error: "Payroll exports are HR only." } }
  if (!isIsoDate(periodStart) || !isIsoDate(periodEnd) || periodEnd < periodStart) return { status: 400, body: { error: "Invalid period." } }
  const instruction = buildInstruction(data, periodStart, periodEnd, label)
  return { status: 200, body: { instruction, csv: taxAssistCsv(instruction) } }
}
