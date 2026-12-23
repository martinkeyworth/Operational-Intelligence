// Soresby Street sublet holders from Martin's statements of 23 Dec 2026. Dry run by default.
//
// - Dan Boam: sublet holder, owes £450 raised externally via Tide, unpaid, passed to a
//   debt recovery agency (name unknown). Stored as an external debt — the app never
//   raises its own invoice for it.
// - Scarlett Swann: sublet holder, owes £450, leaves 24 Dec 2026.
// - Action for Luke (owner, enters the record) + Cosmin (co-owner), due 24 Dec 2026,
//   with a secondary line for Dan Boam's agency name and Tide invoice dates.
//
// Records are inactive in the app (no takings/rota chases) with no login, rota or pay
// rows, so they are External people. Unknown fields are left blank and listed as gaps.
// No termination, invoice or email is created. Idempotent: people by name, debts by
// (person, source), the action by title.
//
// Needs scripts/termination-invoices.sql applied first (person_debts).
// Run: set -a; . ./.env.development.local; set +a
//      node scripts/apply-soresby-sublet-records.mjs                     (dry run)
//      node scripts/apply-soresby-sublet-records.mjs --apply --hr-approval="Martin statement 23 Dec 2026" --approved-by=martin@lessthanzerobarbers.com
import pg from "pg"
import { requireHrApproval, auditRecord, requireMergedOnMain } from "./lib/script-gate.mjs"

const SCRIPT = "apply-soresby-sublet-records"
const SOURCE = "Martin statement 23 Dec 2026"
const SORESBY = 1
const ROLE = "Sublet holder"
const LUKE = "o1HqPKyjEO0BV2ZuUPk3CT732wo165JN"
const COSMIN = "BxyGXuzBEpMiUXgT8TvB6lnoF7HWpIaB"
const MARTIN = "TXDRT45q2DYJXGzHtsVwIiHuTuc3kuoS"

const PEOPLE = [
  {
    name: "Dan Boam",
    leaving: null,
    debt: {
      amountPence: 45_000,
      raisedExternally: true,
      raisedVia: "Tide",
      status: "with-debt-recovery-agency",
      hrNote: "HR to add the debt recovery agency name and the Tide invoice dates when known.",
      gaps: ["Debt recovery agency name unknown", "Tide invoice dates unknown", "Sublet terms unknown", "Sublet start date unknown"],
    },
    note: "Sublet holder at Soresby Street. £450 owed; invoices raised outside the app via Tide, not paid, passed to a debt recovery agency.",
  },
  {
    name: "Scarlett Swann",
    leaving: "2026-12-24",
    debt: {
      amountPence: 45_000,
      raisedExternally: false,
      raisedVia: null,
      status: "outstanding",
      hrNote: "Leaves 24 Dec 2026. Details being captured under the Luke/Cosmin action due 24 Dec 2026.",
      gaps: ["Sublet terms unknown", "Sublet start date unknown"],
    },
    note: "Sublet holder at Soresby Street. £450 owed. Leaves 24 Dec 2026.",
  },
]

const ACTION = {
  title: "Capture Scarlett Swann's full details before she leaves Soresby (24 Dec)",
  description:
    "Martin emailed Luke and Cosmin on 23 Dec 2026. Before Scarlett Swann leaves Soresby on 24 Dec, capture: her sublet terms and start date, her forwarding address and contact details, and the £450 outstanding acknowledged in writing if she will do it. Luke Dilly then enters and verifies these details on her app record (her name, Scarlett Swann, is already recorded) and closes this action with a note of what was captured. Escalation goes to Cosmin (COO) only.",
  checklist: [
    { done: false, label: "Sublet terms and start date captured" },
    { done: false, label: "Forwarding address and contact details captured" },
    { done: false, label: "£450 outstanding acknowledged in writing (if she will)" },
    { done: false, label: "Luke Dilly: enter and verify the details on Scarlett Swann's app record" },
    { done: false, label: "Close this action with a note of what was captured" },
    { done: false, label: "Dan Boam (secondary, no due date): HR to add the debt recovery agency name and Tide invoice dates to his record when known" },
  ],
  dueDate: "2026-12-24",
  sourceNote: "Martin email to Luke and Cosmin, 23 Dec 2026",
}

if (process.argv.includes("--apply")) requireMergedOnMain("scripts/apply-soresby-sublet-records.mjs")

const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL })
await client.connect()
const approval = await requireHrApproval(client, process.argv, SCRIPT)
const plan = []
try {
  await client.query("begin")
  const ready = (await client.query("select to_regclass('public.person_debts') is not null as ok")).rows[0].ok
  if (!ready) throw new Error("person_debts missing — apply scripts/termination-invoices.sql first")

  for (const p of PEOPLE) {
    const found = await client.query("select id from barbers where lower(name) = lower($1)", [p.name])
    if (found.rows.length > 1) throw new Error(`more than one record named ${p.name}`)
    let id = found.rows[0]?.id
    if (id) plan.push(`exists   ${p.name} (#${id})`)
    else {
      id = (
        await client.query(
          `insert into barbers (name, site_id, role, active, is_apprentice, leaving_date) values ($1, $2, $3, false, false, $4) returning id`,
          [p.name, SORESBY, ROLE, p.leaving],
        )
      ).rows[0].id
      plan.push(`create   ${p.name} (#${id}) Soresby, ${ROLE}, inactive, no login, left=${p.leaving ?? "-"}`)
      if (approval.apply)
        await auditRecord(client, approval, {
          barberId: id,
          entity: "barber",
          entityId: id,
          action: "created",
          summary: `Record created: ${p.name} (sublet holder, Soresby)`,
          detail: { source: SOURCE, note: p.note, leavingDate: p.leaving, login: false, rota: false, pay: false, external: true, gaps: p.debt.gaps },
        })
    }

    const d = p.debt
    const debt = await client.query("select id from person_debts where barber_id = $1 and source = $2", [id, SOURCE])
    if (debt.rows.length) plan.push(`exists   debt for ${p.name} (#${debt.rows[0].id})`)
    else {
      const debtId = (
        await client.query(
          `insert into person_debts (barber_id, amount_pence, raised_externally, raised_via, status, hr_note, gaps, source, created_by_name)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
          [id, d.amountPence, d.raisedExternally, d.raisedVia, d.status, d.hrNote, d.gaps, SOURCE, `script:${SCRIPT}`],
        )
      ).rows[0].id
      plan.push(`create   debt #${debtId} ${p.name} £${(d.amountPence / 100).toFixed(2)} ${d.status}${d.raisedExternally ? " (external, no app invoice)" : ""}`)
      if (approval.apply)
        await auditRecord(client, approval, {
          barberId: id,
          entity: "person-debt",
          entityId: debtId,
          action: "created",
          summary: `Debt recorded for ${p.name}: £${(d.amountPence / 100).toFixed(2)}`,
          detail: { source: SOURCE, ...d },
        })
    }
  }

  const existing = await client.query("select id from actions where title = $1", [ACTION.title])
  if (existing.rows.length) plan.push(`exists   action #${existing.rows[0].id}`)
  else {
    const actionId = (
      await client.query(
        `insert into actions (title, description, function_area, site_id, owner, owner_user_id, co_owner_user_ids, priority, status, due_date, entry_type, created_by_user_id, checklist, source_note)
         values ($1, $2, 'HR', $3, 'Luke Dilly', $4, $5, 'High', 'Open', $6, 'Action', $7, $8::jsonb, $9) returning id`,
        [ACTION.title, ACTION.description, SORESBY, LUKE, [COSMIN], ACTION.dueDate, MARTIN, JSON.stringify(ACTION.checklist), ACTION.sourceNote],
      )
    ).rows[0].id
    plan.push(`create   action #${actionId} owner Luke, co-owner Cosmin, due ${ACTION.dueDate}`)
    if (approval.apply)
      await auditRecord(client, approval, {
        entity: "action",
        entityId: actionId,
        action: "created",
        summary: `Action created: ${ACTION.title}`,
        detail: { source: ACTION.sourceNote, owner: "Luke Dilly", coOwners: ["Cosmin"], dueDate: ACTION.dueDate },
      })
  }

  console.log(plan.join("\n"))
  if (approval.apply) {
    await client.query("commit")
    console.log(`[${SCRIPT}] COMMITTED`)
  } else {
    await client.query("rollback")
    console.log(`[${SCRIPT}] DRY RUN — rolled back`)
  }
} catch (e) {
  await client.query("rollback")
  console.error(`[${SCRIPT}] FAILED, rolled back:`, e.message)
  process.exitCode = 1
} finally {
  await client.end()
}
