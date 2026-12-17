// Stage 10 backfill: derive effective-dated history from existing records.
// Default is a READ ONLY dry run. `--apply` writes in one transaction with
// ON CONFLICT DO NOTHING, so re-running never duplicates or overwrites a row.
// Existing tables (barbers, payslips, confirmations, splits, audit) are only read;
// one hr_audit_log row is appended when rows are written.
//
//   pnpm exec tsx scripts/stage-10-backfill.ts            # dry run
//   pnpm exec tsx scripts/stage-10-backfill.ts --apply    # write

import pg from "pg"
import { BACKFILL_ACTOR, deriveHistory, type RawData } from "../lib/people/backfill-shared"

const apply = process.argv.includes("--apply")
const iso = (d: Date | string | null) => (d == null ? null : (typeof d === "string" ? d : d.toISOString()).slice(0, 10))
const num = (v: unknown) => (v == null ? null : Number(v))

async function main() {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL })
  await client.connect()
  await client.query(apply ? "begin" : "begin read only")
  try {
    const [b, u, p, r, s] = await Promise.all([
      client.query(`select id, name, site_id, role, active, is_apprentice, barber_pct, split_set_at, user_id, manager_user_id, start_date::text, apprentice_start_date::text, leaving_date::text, created_at from barbers order by id`),
      client.query(`select id, suspended_at from "user"`),
      client.query(`select id, barber_id, pay_date::text, rate, supersedes_id, deleted_at from apprentice_payslips`),
      client.query(`select barber_id, hourly_rate, contracted_hours, effective_from::text from barber_pay_rates`),
      client.query(`select barber_id from payslip_person_settings where no_manager_required`),
    ])
    const raw: RawData = {
      barbers: b.rows.map((x) => ({
        id: x.id, name: x.name, siteId: x.site_id, role: x.role, active: x.active, isApprentice: !!x.is_apprentice,
        barberPct: num(x.barber_pct), splitSetAt: iso(x.split_set_at), userId: x.user_id, managerUserId: x.manager_user_id,
        startDate: x.start_date, apprenticeStartDate: x.apprentice_start_date, leavingDate: x.leaving_date, createdAt: iso(x.created_at)!,
      })),
      users: u.rows.map((x) => ({ id: x.id, suspendedAt: iso(x.suspended_at) })),
      payslips: p.rows.map((x) => ({ id: x.id, barberId: x.barber_id, payDate: x.pay_date, rate: num(x.rate), supersedesId: x.supersedes_id, deletedAt: x.deleted_at })),
      payRates: r.rows.map((x) => ({ barberId: x.barber_id, hourlyRate: Number(x.hourly_rate), contractedHours: num(x.contracted_hours), effectiveFrom: x.effective_from })),
      noManagerRequired: s.rows.map((x) => x.barber_id),
    }
    const d = deriveHistory(raw)
    console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", attrs: d.attrs.length, lifecycle: d.lifecycle.length, routes: d.routes.length, gaps: d.gaps.length }))
    if (process.argv.includes("--show")) console.log(JSON.stringify(d, null, 1))
    if (!apply) return

    let attrIns = 0, lcIns = 0, routeIns = 0
    for (const a of d.attrs) {
      const res = await client.query(
        `insert into person_attribute_history (barber_id, attr, value, effective_from, date_evidenced, evidence, reason, actor_user_id)
         values ($1,$2,$3::jsonb,$4,$5,$6,$7,$8) on conflict (barber_id, attr, effective_from) do nothing`,
        [a.barberId, a.attr, JSON.stringify(a.value), a.effectiveFrom, a.dateEvidenced, a.evidence, "Stage 10 backfill from existing records", BACKFILL_ACTOR],
      )
      attrIns += res.rowCount ?? 0
    }
    for (const l of d.lifecycle) {
      const res = await client.query(
        `insert into person_lifecycle_events (barber_id, episode, from_state, state, effective_from, date_evidenced, evidence, reason, actor_user_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (barber_id, episode, state, effective_from) do nothing`,
        [l.barberId, l.episode, l.fromState, l.state, l.effectiveFrom, l.dateEvidenced, l.evidence, "Stage 10 backfill from existing records", BACKFILL_ACTOR],
      )
      lcIns += res.rowCount ?? 0
    }
    for (const rt of d.routes) {
      const res = await client.query(
        `insert into payslip_confirmation_routes (payslip_id, manager_user_id, manager_unable_reason, individual_unable_reason)
         values ($1,$2,$3,$4) on conflict (payslip_id) do nothing`,
        [rt.payslipId, rt.managerUserId, rt.managerUnableReason, rt.individualUnableReason],
      )
      routeIns += res.rowCount ?? 0
    }
    if (attrIns + lcIns + routeIns > 0) {
      await client.query(
        `insert into hr_audit_log (barber_id, entity, entity_id, action, summary, detail, actor_user_id, actor_name)
         values (null, 'people-system', 'stage-10-backfill', 'backfilled', $1, $2::jsonb, $3, 'Stage 10 backfill')`,
        [`Stage 10 history backfilled from existing records: ${attrIns} attribute rows, ${lcIns} lifecycle rows, ${routeIns} payslip routes. Approved by Martin 17 Dec 2026.`,
         JSON.stringify({ attrIns, lcIns, routeIns, gaps: d.gaps.length }), BACKFILL_ACTOR],
      )
    }
    await client.query("commit")
    console.log(JSON.stringify({ inserted: { attrIns, lcIns, routeIns } }))
  } catch (e) {
    await client.query("rollback")
    throw e
  } finally {
    if (!apply) await client.query("rollback").catch(() => {})
    await client.end()
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
