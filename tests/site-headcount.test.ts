import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  countsTowardHeadcount,
  headcountFor,
  siteHeadcounts,
  type HeadcountPerson,
} from "../lib/site-headcount-shared"

const TODAY = "2027-01-01"
const person = (p: Partial<HeadcountPerson>): HeadcountPerson => ({
  siteId: 2,
  active: true,
  leavingDate: null,
  lifecycleState: "active",
  ...p,
})

test("Cavendish today: Rossco counts, Leland (inactive + suspended) does not → 1", () => {
  const people = [
    person({}), // Rossco
    person({ active: false, lifecycleState: "suspended" }), // Leland
  ]
  assert.equal(headcountFor(siteHeadcounts(people, TODAY), 2), 1)
})

test("adding an active person record at Cavendish makes it 2 with no manual step", () => {
  const people = [
    person({}),
    person({ active: false, lifecycleState: "suspended" }),
    person({ lifecycleState: null }), // new record, no lifecycle row yet
  ]
  assert.equal(headcountFor(siteHeadcounts(people, TODAY), 2), 2)
})

test("suspended lifecycle excludes even when the active flag is still true", () => {
  assert.equal(countsTowardHeadcount(person({ lifecycleState: "suspended" }), TODAY), false)
})

test("a leaving date on or before today excludes; a future one does not", () => {
  assert.equal(countsTowardHeadcount(person({ leavingDate: "2027-01-01" }), TODAY), false)
  assert.equal(countsTowardHeadcount(person({ leavingDate: "2027-02-01" }), TODAY), true)
})

test("moving a person between sites moves the count", () => {
  const counts = siteHeadcounts([person({ siteId: 1 }), person({ siteId: 3 })], TODAY)
  assert.equal(headcountFor(counts, 1), 1)
  assert.equal(headcountFor(counts, 2), 0)
  assert.equal(headcountFor(counts, 3), 1)
})

test("confirmation flows take no manual headcount", () => {
  const gov = readFileSync("app/actions/governance.ts", "utf8")
  assert.doesNotMatch(gov, /formData\.get\("headcountConfirmed"\)/)
  assert.doesNotMatch(gov, /formData\.get\("headcount"\)/)
  assert.doesNotMatch(gov, /siteUpdate\.headcount/)
  assert.match(gov, /headcountConfirmed = await getSiteHeadcount\(siteId\)/)
  const ovr = readFileSync("app/actions/confirm-with-exceptions.ts", "utf8")
  assert.match(ovr, /headcountConfirmed: await getSiteHeadcount\(siteId\)/)
  for (const f of [
    "components/confirm-site-dialog.tsx",
    "components/edit-site-info-dialog.tsx",
    "components/add-site-dialog.tsx",
  ]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /name="headcount(Confirmed)?"/, f)
  }
})
