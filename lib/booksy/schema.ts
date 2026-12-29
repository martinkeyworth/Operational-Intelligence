import { bigint, date, integer, pgTable, serial, text, timestamp, uuid } from "drizzle-orm/pg-core"

// One row per Booksy staff member per site + week, from the weekly Booksy report
// downloads (scripts/booksy-weekly-import.sql). Kept apart from weekly_takings so
// the barber-entered and manager-confirmed figures are never overwritten. Every
// row is unconfirmed: the import never confirms anything.
export const booksyWeeklyImports = pgTable("booksy_weekly_imports", {
  id: serial("id").primaryKey(),
  importId: uuid("import_id").notNull(),
  siteId: integer("site_id").notNull(),
  weekEnding: date("week_ending").notNull(),
  periodFrom: date("period_from").notNull(),
  periodTo: date("period_to").notNull(),
  businessName: text("business_name"),
  staffName: text("staff_name").notNull(),
  barberId: integer("barber_id"),
  completedServiceValuePence: bigint("completed_service_value_pence", { mode: "number" }).notNull(),
  completedCount: integer("completed_count").notNull(),
  cancelledCount: integer("cancelled_count").notNull(),
  noShowCount: integer("no_show_count").notNull(),
  otherCount: integer("other_count").notNull(),
  booksyTotalRowPence: bigint("booksy_total_row_pence", { mode: "number" }),
  visitMinutes: integer("visit_minutes"),
  workingMinutes: integer("working_minutes"),
  status: text("status").notNull().default("unconfirmed"),
  sourceFile: text("source_file"),
  occupancySource: text("occupancy_source").notNull(),
  importedByUserId: text("imported_by_user_id").notNull(),
  importedByName: text("imported_by_name").notNull(),
  importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
})
