import { bigint, date, integer, numeric, pgTable, serial, text, timestamp, uuid } from "drizzle-orm/pg-core"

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
  completedAddonsPence: bigint("completed_addons_pence", { mode: "number" }).notNull().default(0),
  completedCount: integer("completed_count").notNull(),
  cancelledCount: integer("cancelled_count").notNull(),
  noShowCount: integer("no_show_count").notNull(),
  otherCount: integer("other_count").notNull(),
  booksyTotalRowPence: bigint("booksy_total_row_pence", { mode: "number" }),
  booksyTotalRowAddonsPence: bigint("booksy_total_row_addons_pence", { mode: "number" }),
  visitMinutes: integer("visit_minutes"),
  workingMinutes: integer("working_minutes"),
  occupancyPercent: numeric("occupancy_percent", { precision: 6, scale: 2 }),
  carriedInCount: integer("carried_in_count").notNull().default(0),
  status: text("status").notNull().default("unconfirmed"),
  source: text("source").notNull().default("manual"),
  sourceFile: text("source_file"),
  occupancySource: text("occupancy_source").notNull(),
  importedByUserId: text("imported_by_user_id").notNull(),
  importedByName: text("imported_by_name").notNull(),
  importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
})

// Appointments dated outside their file's app week (Booksy's Mon–Sun week vs the
// app's Sun–Sat week), kept so they count in the week they belong to.
export const booksyCarriedAppointments = pgTable("booksy_carried_appointments", {
  id: serial("id").primaryKey(),
  siteId: integer("site_id").notNull(),
  weekEnding: date("week_ending").notNull(),
  appointmentDate: date("appointment_date").notNull(),
  bookingKey: text("booking_key").notNull(),
  bookingId: text("booking_id"),
  staffName: text("staff_name").notNull(),
  service: text("service"),
  status: text("status").notNull(),
  serviceValuePence: bigint("service_value_pence", { mode: "number" }).notNull(),
  addonsPence: bigint("addons_pence", { mode: "number" }).notNull(),
  fromImportId: uuid("from_import_id").notNull(),
  fromPeriodFrom: date("from_period_from").notNull(),
  fromPeriodTo: date("from_period_to").notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
})

// Audit of every delivery to the automatic Booksy intake (append-only).
export const booksyFeedDeliveries = pgTable("booksy_feed_deliveries", {
  id: serial("id").primaryKey(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  siteId: integer("site_id"),
  weekEnding: date("week_ending"),
  bodySha256: text("body_sha256").notNull(),
  result: text("result").notNull(),
  detail: text("detail"),
  importId: uuid("import_id"),
})
