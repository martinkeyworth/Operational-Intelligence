import { test } from "node:test"
import assert from "node:assert/strict"
import { effectiveLeadAreas } from "../lib/role-guide"
import { canConfirmAreaWeek, isFunctionalLead, leadEmailForSubmission, PROGRAMME_LEAD } from "../lib/lead-routing-shared"

const base = {
  baseRole: "Manager",
  isApprentice: false,
  canViewDashboard: true,
  isBarber: false,
  isTrainingLead: true,
  isHrLead: true,
  isSocialMedia: true,
  leadAreas: ["Capacity", "RTB", "Subletting", "Training", "HR", "Marketing", "Strategy"],
}
const person = (name: string, email: string, over: Partial<typeof base> = {}) => ({ ...base, name, email, ...over })

test("lead labels come only from the real-owner mapping, not stored lead_areas/flags", () => {
  const areas = (name: string, email: string, over: Partial<typeof base> = {}) =>
    [...effectiveLeadAreas(person(name, email, over) as never)].sort()
  assert.deepEqual(areas("Cosmin", "cosmin@lessthanzerobarbers.com"), ["Capacity", "Strategy", "Subletting"])
  assert.deepEqual(areas("Martin", "martin@lessthanzerobarbers.com"), [])
  assert.deepEqual(areas("Rossco", "heyuprossco@gmail.com", { leadAreas: ["Subletting"] }), [])
  assert.deepEqual(areas("Mario", "mario@lessthanzerobarbers.com"), ["Marketing", "RTB"])
  assert.deepEqual(areas("Ravi", "ravi@lessthanzerobarbers.com"), ["Training"])
  assert.deepEqual(areas("Luke", "luke@lessthanzerobarbers.com"), ["HR"])
})

test("Marketing week confirm: Mario or an owner only, never a social-input site manager", () => {
  assert.equal(canConfirmAreaWeek({ email: "mario@lessthanzerobarbers.com", isOwner: false }, "Marketing"), true)
  assert.equal(canConfirmAreaWeek({ email: "heyuprossco@gmail.com", isOwner: false }, "Marketing"), false)
  assert.equal(canConfirmAreaWeek({ email: "luke@lessthanzerobarbers.com", isOwner: false }, "Marketing"), false)
  assert.equal(canConfirmAreaWeek({ email: "cosmin@lessthanzerobarbers.com", isOwner: true }, "Marketing"), true)
})

test("Subletting functional lead is Cosmin, not the site manager", () => {
  assert.equal(isFunctionalLead("cosmin@lessthanzerobarbers.com", "Subletting"), true)
  assert.equal(isFunctionalLead("heyuprossco@gmail.com", "Subletting"), false)
})

test("unmatched items go to the programme owner (Cosmin), never to Mario", () => {
  assert.equal(PROGRAMME_LEAD.email, "cosmin@lessthanzerobarbers.com")
  const email = leadEmailForSubmission({ category: "Unknown thing", label: "zzz" } as never)
  assert.equal(email, "cosmin@lessthanzerobarbers.com")
})
