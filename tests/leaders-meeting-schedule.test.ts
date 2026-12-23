import { test } from "node:test"
import assert from "node:assert/strict"
import { SERIES, fmtUk, instanceStart, isMeetingDate, nextMeetingDate } from "../lib/leaders-meeting/meeting-shared"

const at = (iso: string) => Date.parse(iso)

test("first instance is the one-off Tuesday 29 Dec 2026 08:30 UK", () => {
  assert.equal(SERIES.firstDate, "2026-12-29")
  assert.equal(nextMeetingDate(at("2026-12-23T12:00:00Z")), "2026-12-29")
  assert.equal(instanceStart("2026-12-29"), "2026-12-29T08:30:00.000Z")
  assert.equal(fmtUk(instanceStart("2026-12-29")), "Tuesday 29 December 2026, 08:30 UK time")
})

test("Monday 28 Dec 2026 is not a meeting (series hasn't started)", () => {
  assert.equal(isMeetingDate("2026-12-28"), false)
  assert.equal(nextMeetingDate(at("2026-12-28T09:00:00Z")), "2026-12-29")
})

test("after 29 Dec the next meeting is Monday 4 Jan 2027, not Tuesday 5 Jan", () => {
  assert.equal(nextMeetingDate(at("2026-12-29T08:31:00Z")), "2027-01-04")
  assert.equal(isMeetingDate("2027-01-05"), false)
  assert.equal(fmtUk(instanceStart("2027-01-04")), "Monday 4 January 2027, 08:30 UK time")
})

test("then weekly on Mondays", () => {
  assert.equal(nextMeetingDate(at("2027-01-04T08:31:00Z")), "2027-01-11")
  assert.equal(nextMeetingDate(at("2027-01-06T10:00:00Z")), "2027-01-11")
  assert.equal(isMeetingDate("2027-01-18"), true)
})

test("08:30 stays UK wall-clock across BST", () => {
  assert.equal(instanceStart("2027-04-05"), "2027-04-05T07:30:00.000Z")
  assert.equal(nextMeetingDate(at("2027-04-05T07:29:00Z")), "2027-04-05")
})
