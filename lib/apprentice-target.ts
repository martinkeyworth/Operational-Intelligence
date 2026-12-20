import "server-only"
// Read-only loader for effective-dated apprentice status (target / RTB policy).
import { sql, type SQL } from "drizzle-orm"
import { db } from "@/lib/db"
import { isApprenticeRole, weekTargetStatus, type RoleEvent, type WeekTargetStatus } from "@/lib/apprentice-target-shared"

type Row = Record<string, unknown>
async function rows(q: SQL): Promise<Row[]> {
  const res = await db.execute(q)
  return (res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])
}
const iso = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))

export type RoleTimeline = { events: RoleEvent[]; liveIsApprentice: boolean }

/** Role timelines for every barber (history evidence + live flag fallback). */
export async function loadRoleTimelines(): Promise<Map<number, RoleTimeline>> {
  const [ready] = await rows(sql`select to_regclass('public.person_attribute_history') is not null as ok`)
  const [people, history] = await Promise.all([
    rows(sql`select id, role, is_apprentice from barbers`),
    ready?.ok
      ? rows(sql`
          select barber_id, value, effective_from from person_attribute_history
          where attr = 'role' and value is not null and effective_from is not null
          order by effective_from, id`)
      : Promise.resolve([] as Row[]),
  ])
  const out = new Map<number, RoleTimeline>()
  for (const p of people) {
    out.set(Number(p.id), {
      events: [],
      liveIsApprentice: p.is_apprentice === true || isApprenticeRole(p.role as string | null),
    })
  }
  for (const h of history) {
    const t = out.get(Number(h.barber_id))
    if (t) t.events.push({ effectiveFrom: iso(h.effective_from), role: String(h.value) })
  }
  return out
}

/** Target/RTB status per barber for a week. Unknown barber → full (unchanged behaviour). */
export async function targetStatusesForWeek(weekEnding: string): Promise<Map<number, WeekTargetStatus>> {
  const timelines = await loadRoleTimelines()
  const out = new Map<number, WeekTargetStatus>()
  for (const [id, t] of timelines) out.set(id, weekTargetStatus(weekEnding, t.events, t.liveIsApprentice))
  return out
}

export const FULL_STATUS: WeekTargetStatus = { kind: "full", targetDays: 7, factor: 1, startsOn: null }
