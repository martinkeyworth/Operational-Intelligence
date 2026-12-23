import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  BANNED_WORDING,
  ESCALATE_TO,
  docLinkError,
  driveUrlError,
  instanceStart,
  parseDocLink,
} from "../lib/leaders-meeting/meeting-shared"

test("agenda and minutes links must be https Google Drive/Docs", () => {
  assert.equal(driveUrlError("https://docs.google.com/document/d/abc/edit"), null)
  assert.equal(driveUrlError("https://drive.google.com/file/d/abc/view"), null)
  assert.match(driveUrlError("http://docs.google.com/x")!, /https/)
  assert.match(driveUrlError("https://example.com/x")!, /Google Drive/)
  assert.match(driveUrlError("")!, /required/)
})

test("parseDocLink accepts only agenda/minutes kinds", () => {
  assert.equal(parseDocLink({ instanceId: 1, kind: "agenda", url: "https://docs.google.com/d" }).ok, true)
  assert.equal(parseDocLink({ instanceId: 1, kind: "actions", url: "https://docs.google.com/d" }).ok, false)
})

test("minutes document can only be linked once the meeting has started", () => {
  const i = { status: "scheduled" as const, startsAt: instanceStart("2026-12-29") }
  const before = Date.parse("2026-12-29T08:00:00Z")
  const after = Date.parse("2026-12-29T09:00:00Z")
  assert.match(docLinkError(i, "minutes", before)!, /started/)
  assert.equal(docLinkError(i, "minutes", after), null)
  assert.equal(docLinkError(i, "agenda", before), null)
  assert.match(docLinkError({ ...i, status: "cancelled" }, "agenda", before)!, /cancelled/)
})

test("first meeting starts 08:30 UK on Tue 29 Dec 2026", () => {
  assert.equal(instanceStart("2026-12-29"), "2026-12-29T08:30:00.000Z")
})

test("escalations go to Cosmin only", () => {
  assert.equal(ESCALATE_TO.email, "cosmin@lessthanzerobarbers.com")
})

test("meeting UI separates Drive documents from in-app records, with no RAG/Critical wording and no app email", () => {
  const files = [
    "components/leaders-meeting/meeting-view.tsx",
    "app/leaders-meeting/page.tsx",
    "app/leaders-meeting/[id]/page.tsx",
  ].map((f) => readFileSync(f, "utf8"))
  const detail = files[2]
  assert.match(detail, /Documents in Google Drive/)
  assert.match(detail, /In-app records from the minutes/)
  for (const src of files) {
    const text = src.replace(/className="[^"]*"/g, "")
    assert.doesNotMatch(text.replace(/BANNED_WORDING/g, ""), /\b(RAG|Critical)\b/)
  }
  const store = readFileSync("lib/leaders-meeting/store.ts", "utf8")
  assert.doesNotMatch(store, /sendEmail|resend/i)
  assert.ok(BANNED_WORDING.test("Critical"))
})
