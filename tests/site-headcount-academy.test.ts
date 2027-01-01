import { test } from "node:test"
import assert from "node:assert/strict"
import {
  academyAttachment,
  academySiteId,
  headcountFor,
  siteHeadcounts,
  type HeadcountPerson,
} from "../lib/site-headcount-shared"

const TODAY = "2027-01-01"
const SORESBY = 1
const CAVENDISH = 2
const WOODSEATS = 3
const ACADEMY = 4
const SITES = [
  { id: SORESBY, siteType: "barbershop" },
  { id: CAVENDISH, siteType: "barbershop" },
  { id: WOODSEATS, siteType: "barbershop" },
  { id: ACADEMY, siteType: "training" },
]
const p = (x: Partial<HeadcountPerson>): HeadcountPerson => ({
  siteId: SORESBY,
  active: true,
  leavingDate: null,
  lifecycleState: "active",
  isApprentice: false,
  ...x,
})

test("the Academy is the training site", () => {
  assert.equal(academySiteId(SITES), ACADEMY)
  assert.equal(academySiteId(SITES.filter((s) => s.siteType !== "training")), null)
})

test("live shape: Soresby 7, Cavendish 1, Woodseats 3, Academy 2 (Martin + Jake)", () => {
  const people: HeadcountPerson[] = [
    ...Array.from({ length: 6 }, () => p({})),
    p({ isApprentice: true }), // Jake: Soresby + Academy
    p({ siteId: CAVENDISH }), // Rossco
    p({ siteId: CAVENDISH, active: false, isApprentice: true, lifecycleState: "suspended" }), // Leland
    ...Array.from({ length: 3 }, () => p({ siteId: WOODSEATS })),
    p({ siteId: ACADEMY }), // Martin
    p({ active: false, isApprentice: true, lifecycleState: "alumni" }), // former apprentice
    p({ active: false, isApprentice: true, leavingDate: "2022-06-19" }),
  ]
  const c = siteHeadcounts(people, TODAY, academySiteId(SITES))
  assert.equal(headcountFor(c, SORESBY), 7)
  assert.equal(headcountFor(c, CAVENDISH), 1)
  assert.equal(headcountFor(c, WOODSEATS), 3)
  assert.equal(headcountFor(c, ACADEMY), 2)
})

test("the Academy attachment is additional: the working site still counts the apprentice", () => {
  const jake = p({ isApprentice: true })
  const c = siteHeadcounts([jake], TODAY, ACADEMY)
  assert.equal(headcountFor(c, SORESBY), 1)
  assert.equal(headcountFor(c, ACADEMY), 1)
  assert.equal(academyAttachment(jake, ACADEMY, TODAY), ACADEMY)
})

test("inactive or suspended apprentice (Leland) counts nowhere", () => {
  const leland = p({ siteId: CAVENDISH, active: false, isApprentice: true, lifecycleState: "suspended" })
  assert.equal(academyAttachment(leland, ACADEMY, TODAY), null)
  const c = siteHeadcounts([leland], TODAY, ACADEMY)
  assert.equal(headcountFor(c, CAVENDISH), 0)
  assert.equal(headcountFor(c, ACADEMY), 0)
  const activeButSuspended = p({ isApprentice: true, lifecycleState: "suspended" })
  assert.equal(academyAttachment(activeButSuspended, ACADEMY, TODAY), null)
})

test("attachment drops on its own when the apprentice flag clears or they leave", () => {
  assert.equal(academyAttachment(p({ isApprentice: false }), ACADEMY, TODAY), null)
  assert.equal(academyAttachment(p({ isApprentice: true, leavingDate: "2027-01-01" }), ACADEMY, TODAY), null)
  assert.equal(academyAttachment(p({ isApprentice: true, leavingDate: "2027-02-01" }), ACADEMY, TODAY), ACADEMY)
})

test("an apprentice whose working site is the Academy is counted once", () => {
  const c = siteHeadcounts([p({ siteId: ACADEMY, isApprentice: true })], TODAY, ACADEMY)
  assert.equal(headcountFor(c, ACADEMY), 1)
})

test("no Academy site → no attachment, counts unchanged", () => {
  const c = siteHeadcounts([p({ isApprentice: true })], TODAY, null)
  assert.equal(headcountFor(c, SORESBY), 1)
  assert.equal(c.size, 1)
})
