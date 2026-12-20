import { bigserial, index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core"

/**
 * Drizzle definitions for the Stage C ledgers. They mirror
 * scripts/stage-c-ledgers.sql exactly. Defining them in code creates nothing:
 * the tables only exist once that SQL is applied (not yet applied).
 */
export const schemaMigrations = pgTable("schema_migrations", {
  id: text("id").primaryKey(),
  file: text("file").notNull(),
  checksum: text("checksum").notNull(),
  description: text("description"),
  appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
  appliedBy: text("applied_by").notNull(),
  beforeFingerprint: text("before_fingerprint"),
  afterFingerprint: text("after_fingerprint"),
  beforeCounts: jsonb("before_counts"),
  afterCounts: jsonb("after_counts"),
  notes: text("notes"),
})

export const cronRuns = pgTable(
  "cron_runs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    job: text("job").notNull(),
    route: text("route").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: text("status").notNull().default("running"),
    httpStatus: integer("http_status"),
    durationMs: integer("duration_ms"),
    errorSummary: text("error_summary"),
    deployment: text("deployment"),
  },
  (t) => [index("cron_runs_job_started_idx").on(t.job, t.startedAt), index("cron_runs_started_idx").on(t.startedAt)],
)
