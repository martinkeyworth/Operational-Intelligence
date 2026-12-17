import "server-only"
import { cache } from "react"
import { sql } from "drizzle-orm"
import { rows } from "@/lib/feeds/schema"
import { previewWriteBlock } from "@/lib/payslip-schema"

export const RAID_TABLES = ["raid_items", "raid_actions", "raid_decisions", "raid_retests", "raid_events"] as const

export const raidSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const [r] = await rows(sql`
      select count(*)::int as n from unnest(${sql.raw(`array[${RAID_TABLES.map((t) => `'${t}'`).join(",")}]`)}) as t(name)
      where to_regclass('public.' || t.name) is not null`)
    return Number(r?.n) === RAID_TABLES.length
  } catch (e) {
    console.error("[raid] schema readiness check failed", e)
    return false
  }
})

export const RAID_MIGRATION_PENDING = "The new RAID isn't switched on yet: scripts/stage-11-raid.sql hasn't been applied. Nothing was saved."

/** Synthetic examples show whenever live RAID can't be used: preview (shared live DB) or migration pending. */
export async function raidMode(): Promise<"live" | "synthetic"> {
  if (process.env.VERCEL_ENV === "preview") return "synthetic"
  return (await raidSchemaReady()) ? "live" : "synthetic"
}

export const MEETING_TABLES = [
  "raid_meetings",
  "raid_meeting_minutes",
  "raid_meeting_outcomes",
  "raid_meeting_packs",
  "raid_minutes_submissions",
  "raid_proposals",
  "raid_loop_audit",
] as const

export const meetingSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const [r] = await rows(sql`
      select count(*)::int as n from unnest(${sql.raw(`array[${MEETING_TABLES.map((t) => `'${t}'`).join(",")}]`)}) as t(name)
      where to_regclass('public.' || t.name) is not null`)
    return Number(r?.n) === MEETING_TABLES.length
  } catch (e) {
    console.error("[raid] meeting schema readiness check failed", e)
    return false
  }
})

export const MEETING_MIGRATION_PENDING =
  "The RAID meeting workflow isn't switched on yet: scripts/stage-11-raid-meetings.sql hasn't been applied. Nothing was saved."

export async function meetingMode(): Promise<"live" | "synthetic"> {
  if ((await raidMode()) === "synthetic") return "synthetic"
  return (await meetingSchemaReady()) ? "live" : "synthetic"
}

export async function meetingWriteBlock(): Promise<string | null> {
  const block = await raidWriteBlock()
  if (block) return block
  if (!(await meetingSchemaReady())) return MEETING_MIGRATION_PENDING
  return null
}

export async function raidWriteBlock(): Promise<string | null> {
  const preview = previewWriteBlock()
  if (preview) return preview
  if (!(await raidSchemaReady())) return RAID_MIGRATION_PENDING
  return null
}
