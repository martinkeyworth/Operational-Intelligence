import { test } from "node:test"
import assert from "node:assert/strict"
import { roleLabelsFor } from "../lib/role-guide"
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
  const cosmin = roleLabelsFor(person("Cosmin", "cosmin@lessthanzerobarbers.com"))
  assert.ok(!cosmin.some((l) => /HR Lead|Marketing Lead|Training Lead|RTB Lead|L&D Manager/.test(l)), cosmin.join("|"))
  assert.ok(cosmin.some((l) => /Capacity/.test(l)))
  const martin = roleLabelsFor(person("Martin", "martin@lessthanzerobarbers.com"))
  assert.ok(!martin.some((l) => / Lead$|L&D Manager/.test(l)), martin.join("|"))
  const rossco = roleLabelsFor(person("Rossco", "heyuprossco@gmail.com", { leadAreas: ["Subletting"], isHrLead: false, isTrainingLead: false }))
  assert.ok(!rossco.some((l) => /Subletting|Marketing/.test(l)), rossco.join("|"))
  const mario = roleLabelsFor(person("Mario", "mario@lessthanzerobarbers.com"))
  assert.ok(mario.some((l) => /Marketing/.test(l)) && mario.some((l) => /RTB/.test(l)))
  assert.ok(!mario.some((l) => /HR|Training|Capacity/.test(l)), mario.join("|"))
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
