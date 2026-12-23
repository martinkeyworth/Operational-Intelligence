/**
 * Decision action for COO + HR: how historical individual pay confirmations
 * are recorded (Martin ruling, 23 Dec 2026). Martin is responsible for the
 * IT, not the data; Cosmin (COO) and Luke (HR) are the data owners.
 *
 * The live position is NOT changed by this script: no confirmations are
 * created, the no-backdating rule stays in force. It only records the
 * decision the data owners must take.
 *
 * Dry run by default (rolls back); pass --apply to commit. Idempotent by
 * title. Writes one actions row + one hr_audit_log row. Sends nothing.
 *
 *   set -a; . ./.env.development.local; set +a
 *   npx tsx scripts/historical-confirmations-decision.ts [--apply]
 */
import pg from "pg"

const APPLY = process.argv.includes("--apply")

export const DECISION = {
  key: "historical-individual-confirmations-decision",
  title: "Decide how historical individual confirmations are recorded (data owners: COO + HR)",
  functionArea: "HR",
  priority: "High",
  entryType: "Action",
  dueDate: "2027-01-01",
  owners: ["cosmin", "luke"] as const,
  source: "Martin ruling 23 Dec 2026: responsible for the IT, not the data — COO + HR are the data owners",
  description: [
    "Martin ruled on 23 Dec 2026 that he is responsible for the IT, not the data. The COO (Cosmin) and HR (Luke) are the data owners for this decision, so it is referred to them. The app will not decide it for them.",
    "",
    "The decision: how should individual pay confirmations be recorded for historical weeks, including people who have left?",
    "",
    "Option A (live position): leave it as built. Each person confirms in the app themselves, dated the day they confirm. Leavers stay 'individual confirmation not obtained'. Audit implication: no confirmation is ever shown as made on a date it was not made. Historical weeks for leavers stay unconfirmed in the extract.",
    "",
    "Option B: plain 'Confirmed', dated the Sunday after that week's pay, a week in arrears (the Sunday after the arrears pay week). Audit implication: the PR #57 no-backdating rule would have to be suspended for the historical population, and confirmation dates would be created in the past that are not the dates the confirmations were made. If you choose this, the suspension, its scope and its reinstatement must be recorded in the audit log.",
    "",
    "Option C: 'Confirmed outside the app — logged by Martin, 23 Dec 2026'. Audit implication: the log date is accurate (today, never backdated) and the entry is clearly labelled as external/off-app. It is never shown as an in-app confirmation made by the person themselves. The extract would show it as a third, separate state.",
    "",
    "Until this is decided, the live position (Option A) stays exactly as built. No backdated confirmations, no suspension of the no-backdating rule, no 'confirmed outside the app' labelling.",
    "",
    "Owners: Cosmin (COO) + Luke (HR). Escalation goes to Cosmin (COO) only. Due 1 Jan 2027, alongside the apprentice/employed list completion action.",
  ].join("\n"),
  checklist: [
    "Cosmin + Luke review Options A, B and C and their audit implications",
    "Record the chosen option and the reason on this action",
    "If B or C is chosen: brief the build with the exact scope before any change is made",
  ],
}

async function main() {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL })
  await c.connect()
  try {
    await c.query("begin")
    const users = await c.query<{ id: string; name: string; email: string }>(
      `select id, name, email from "user" where lower(split_part(email,'@',2)) = 'lessthanzerobarbers.com' and lower(split_part(email,'@',1)) = any($1)`,
      [[...DECISION.owners, "martin"]],
    )
    const who = (k: string) => {
      const u = users.rows.find((r) => r.email.toLowerCase().startsWith(`${k}@`))
      if (!u) throw new Error(`user ${k} missing`)
      return u
    }
    const [owner, ...co] = DECISION.owners.map(who)

    const existing = (await c.query<{ id: number }>(`select id from actions where title = $1 order by id limit 1`, [DECISION.title])).rows[0]
    if (existing) {
      console.log(`action #${existing.id} already exists — nothing to do`)
      await c.query("rollback")
      return
    }
    const r = await c.query<{ id: number }>(
      `insert into actions (title, description, function_area, owner, owner_user_id, co_owner_user_ids, priority, status, rag,
         due_date, entry_type, checklist, source_note, created_by_user_id)
       values ($1,$2,$3,$4,$5,$6,$7,'Open','amber',$8,$9,$10::jsonb,$11,$12) returning id`,
      [DECISION.title, DECISION.description, DECISION.functionArea, owner.name, owner.id, co.map((u) => u.id), DECISION.priority,
        DECISION.dueDate, DECISION.entryType, JSON.stringify(DECISION.checklist.map((label) => ({ label, done: false }))),
        DECISION.source, who("martin").id],
    )
    const id = r.rows[0].id
    await c.query(
      `insert into hr_audit_log (barber_id, entity, entity_id, action, summary, detail, actor_user_id, actor_name)
       values (null,'action',$1,'logged-external-instruction',$2,$3::jsonb,null,$4)`,
      [String(id), `Logged instruction as action: ${DECISION.title}`,
        JSON.stringify({ source: DECISION.source, key: DECISION.key, owners: [owner.name, ...co.map((u) => u.name)], escalation: "Cosmin (COO) only", dataOwners: "COO + HR", livePositionUnchanged: true }),
        DECISION.source],
    )
    console.log(`${APPLY ? "created" : "dry run would create"} action #${id}: owner ${owner.name} + ${co.map((u) => u.name).join(", ")}, due ${DECISION.dueDate}`)
    await c.query(APPLY ? "commit" : "rollback")
  } catch (e) {
    await c.query("rollback").catch(() => {})
    throw e
  } finally {
    await c.end()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
