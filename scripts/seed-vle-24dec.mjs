// Seeds Martin's 24 Dec 2026 VLE check through the signed production intake
// (/api/people/vle-reviews/intake), exactly as Martin's Muse would submit it, so
// it is validated and audit-logged by the app itself. Dry run by default.
//
//   node scripts/seed-vle-24dec.mjs            # dry run: prints payload + roster
//   node scripts/seed-vle-24dec.mjs --apply    # submits
//
// Scope (Martin, 24 Dec): only confirmed apprentices on the app record — Jake Wright
// (awaiting signup) and Aiden Hodgson (Review 6 due). Aiden is only included when
// his record is a current apprentice (it is inactive today) — the endpoint refuses
// non-current apprentices, so pass --include-aiden only after HR has confirmed him.
// Never seeds Alex Manewell, Lewis Reah, Joao Gustavo Castro Vieira or Logan Stead.
// Sends no email. Idempotent: the same submissionId is never recorded twice.

import { createHmac } from "node:crypto"

const BASE = process.env.VLE_INTAKE_BASE ?? "https://v0-operational-intelligence-platfor-three.vercel.app"
const SECRET = process.env.RAID_INTAKE_SECRET_MARTIN_MUSE
const APPLY = process.argv.includes("--apply")
const AIDEN = process.argv.includes("--include-aiden")
if (!SECRET) throw new Error("RAID_INTAKE_SECRET_MARTIN_MUSE not set")

const entries = [{ barberId: 17, month: "2026-12", reviewNumber: null, reviewStatus: "not-signed-up", vleStatus: "Not passed signup" }]
if (AIDEN) entries.push({ barberId: 9, month: "2026-12", reviewNumber: 6, reviewStatus: "pending", vleStatus: "Pending" })

async function post(body) {
  const raw = JSON.stringify(body)
  const ts = String(Math.floor(Date.now() / 1000))
  const sig = `sha256=${createHmac("sha256", SECRET).update(`${ts}.${raw}`).digest("hex")}`
  const res = await fetch(`${BASE}/api/people/vle-reviews/intake`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-raid-source": "martin-muse", "x-raid-timestamp": ts, "x-raid-signature": sig },
    body: raw,
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}

const submission = {
  source: "martin-muse",
  mode: "submit",
  submissionId: AIDEN ? "vle-check-2026-12-24-aiden" : "vle-check-2026-12-24",
  checkDate: "2026-12-24",
  sourceNote: "VLE check by Martin's Muse, 24 Dec 2026",
  entries,
}

console.log(APPLY ? "APPLY" : "DRY RUN", JSON.stringify(submission))
if (APPLY) console.log("submit", JSON.stringify(await post(submission)))
console.log("roster", JSON.stringify(await post({ source: "martin-muse", mode: "roster" })))
