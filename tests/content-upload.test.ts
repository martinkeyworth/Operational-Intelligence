import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  ADD_PHOTO_OF_CUT_LABEL,
  CONTENT_LOCATIONS,
  CONTENT_STATUSES,
  CONTENT_UPLOAD_HREF,
  INITIAL_CONTENT_STATUS,
  addPhotoHref,
  canViewContentQueue,
  canViewUploadFile,
  cleanNote,
  declarationCanStartContent,
  defaultLocationForSite,
  fileTypeFor,
  filterUploads,
  fmtLondonDateTime,
  isOwnedPathname,
  londonDateOf,
  originAllowed,
  ownerPrefix,
  parseQueueFilters,
  parseSourceParams,
  safeFileName,
  sourceLabel,
  statusLabel,
  takingsLineCanStartContent,
} from "../lib/content-upload-shared"
import { COMPANY_TEAM_EMAILS } from "../lib/access-types"

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8")

test("locations: exactly Soresby, Woodseats, Training (Academy)", () => {
  assert.deepEqual(
    CONTENT_LOCATIONS.map((l) => [l.key, l.siteId]),
    [
      ["soresby", 1],
      ["woodseats", 3],
      ["training", 4],
    ],
  )
})

test("default location comes from own site; Cavendish and no record get none", () => {
  assert.equal(defaultLocationForSite(1), "soresby")
  assert.equal(defaultLocationForSite(3), "woodseats")
  assert.equal(defaultLocationForSite(4), "training")
  assert.equal(defaultLocationForSite(2), null)
  assert.equal(defaultLocationForSite(null), null)
  assert.equal(defaultLocationForSite(undefined), null)
})

test("status pipeline labels, starting at Awaiting grading", () => {
  assert.deepEqual(
    CONTENT_STATUSES.map((s) => s.label),
    ["Awaiting grading", "Graded", "Standard check: Approved", "Standard check: Rejected", "Posted"],
  )
  assert.equal(INITIAL_CONTENT_STATUS, "awaiting-grading")
  assert.equal(statusLabel("standard-rejected"), "Standard check: Rejected")
})

test("SQL status/location checks match the code", () => {
  const sql = read("scripts/content-uploads.sql")
  for (const s of CONTENT_STATUSES) assert.ok(sql.includes(`'${s.key}'`), s.key)
  for (const l of CONTENT_LOCATIONS) assert.ok(sql.includes(`'${l.key}'`), l.key)
  assert.ok(!/\bdrop\b/i.test(sql.replace(/--.*$/gm, "")), "migration is additive only")
})

test("photos and videos only; SVG and other files refused", () => {
  assert.equal(fileTypeFor("image/jpeg"), "photo")
  assert.equal(fileTypeFor("image/heic"), "photo")
  assert.equal(fileTypeFor("video/quicktime"), "video")
  assert.equal(fileTypeFor("video/mp4; codecs=avc1"), "video")
  assert.equal(fileTypeFor("image/svg+xml"), null)
  assert.equal(fileTypeFor("application/pdf"), null)
  assert.equal(fileTypeFor(""), null)
  assert.equal(fileTypeFor(null), null)
})

test("note is optional, trimmed and capped", () => {
  assert.deepEqual(cleanNote(""), { ok: true, note: null })
  assert.deepEqual(cleanNote("  skin fade  "), { ok: true, note: "skin fade" })
  assert.equal(cleanNote("x".repeat(301)).ok, false)
})

test("uploaders can only write under their own prefix", () => {
  const mine = ownerPrefix("abc123")
  const theirs = ownerPrefix("def456")
  assert.ok(isOwnedPathname(mine, `${mine}IMG_0001-Xyz.HEIC`))
  assert.ok(!isOwnedPathname(mine, `${theirs}IMG_0001.HEIC`))
  assert.ok(!isOwnedPathname(mine, `${mine}../x.jpg`))
  assert.ok(!isOwnedPathname(mine, `${mine}a/b.jpg`))
  assert.ok(!isOwnedPathname(mine, `${mine}.hidden`))
  assert.ok(!isOwnedPathname(mine, 42))
  assert.ok(isOwnedPathname(mine, `${mine}${safeFileName("My cut (1).MOV")}`))
  assert.equal(safeFileName("..."), "file")
})

test("leaders' queue is the five company leaders only", () => {
  assert.equal(COMPANY_TEAM_EMAILS.length, 5)
  for (const e of COMPANY_TEAM_EMAILS) assert.ok(canViewContentQueue(e.toUpperCase()))
  assert.ok(!canViewContentQueue("someone@lessthanzerobarbers.com"))
  assert.ok(!canViewContentQueue(""))
  assert.ok(!canViewContentQueue(null))
})

test("files: leaders see all, staff only their own", () => {
  const upload = { uploaderUserId: "u-1" }
  assert.ok(canViewUploadFile({ id: "u-1", email: "barber@example.com" }, upload))
  assert.ok(!canViewUploadFile({ id: "u-2", email: "barber@example.com" }, upload))
  assert.ok(canViewUploadFile({ id: "u-9", email: COMPANY_TEAM_EMAILS[0] }, upload))
})

test("takings trigger: own completed cut only", () => {
  assert.ok(takingsLineCanStartContent({ barberId: 7, kind: "cut" }, 7))
  assert.ok(!takingsLineCanStartContent({ barberId: 7, kind: "tip" }, 7))
  assert.ok(!takingsLineCanStartContent({ barberId: 7, kind: "no_show" }, 7))
  assert.ok(!takingsLineCanStartContent({ barberId: 8, kind: "cut" }, 7))
})

test("apprentice trigger: own apprentice declaration only, never the manager side", () => {
  assert.ok(declarationCanStartContent({ barberId: 17, role: "apprentice" }, 17))
  assert.ok(!declarationCanStartContent({ barberId: 17, role: "manager" }, 17))
  assert.ok(!declarationCanStartContent({ barberId: 17, role: "apprentice" }, 18))
})

test("add-photo link carries the submission id and round-trips", () => {
  assert.equal(ADD_PHOTO_OF_CUT_LABEL, "Add a photo of this cut")
  const href = addPhotoHref("takings-line", 981)
  assert.ok(href.startsWith(`${CONTENT_UPLOAD_HREF}?`))
  const q = new URL(href, "https://x").searchParams
  assert.deepEqual(parseSourceParams(q.get("source"), q.get("id")), { kind: "takings-line", id: 981 })
  assert.equal(parseSourceParams("takings-line", "0"), null)
  assert.equal(parseSourceParams("other", "5"), null)
  assert.equal(sourceLabel("takings-line", 981), "Takings entry #981")
  assert.equal(sourceLabel("apprentice-declaration", 3), "Apprentice hours declaration #3")
  assert.equal(sourceLabel(null, null), null)
})

test("UK time: BST and GMT both shown in London time", () => {
  assert.equal(fmtLondonDateTime(new Date("2026-07-01T23:30:00Z")), "2 Jul 2026, 00:30")
  assert.equal(fmtLondonDateTime(new Date("2026-12-24T19:43:00Z")), "24 Dec 2026, 19:43")
  assert.equal(londonDateOf(new Date("2026-07-01T23:30:00Z")), "2026-07-02")
})

test("queue filters ignore unknown values", () => {
  assert.deepEqual(parseQueueFilters({ location: "woodseats", status: "graded" }), { location: "woodseats", status: "graded" })
  assert.deepEqual(parseQueueFilters({ location: "cavendish", status: "critical" }), { location: null, status: null })
  const rows = [
    { location: "soresby", status: "awaiting-grading" },
    { location: "woodseats", status: "graded" },
  ]
  assert.equal(filterUploads(rows, { location: "soresby", status: null }).length, 1)
  assert.equal(filterUploads(rows, { location: null, status: null }).length, 2)
})

test("trusted origin matching, including wildcard preview hosts", () => {
  assert.ok(originAllowed("https://app.example.com", ["https://app.example.com"]))
  assert.ok(originAllowed("https://abc.v0.build", ["https://*.v0.build"]))
  assert.ok(!originAllowed("https://evil.com", ["https://*.v0.build"]))
  assert.ok(!originAllowed("https://v0.build.evil.com", ["https://*.v0.build"]))
  assert.ok(!originAllowed(null, ["https://app.example.com"]))
})

test("no RAG or 'Critical' wording in the content screens", () => {
  for (const p of [
    "app/content-upload/page.tsx",
    "app/content-upload/queue/page.tsx",
    "components/content-upload/content-uploader.tsx",
    "components/content-upload/add-photo-prompt.tsx",
    "lib/content-upload-shared.ts",
  ]) {
    const src = read(p)
    assert.ok(!/critical/i.test(src), `${p} mentions critical`)
    assert.ok(!/\brag\b|rag-(red|amber|green)/i.test(src), `${p} uses RAG`)
  }
})

test("upload writes fail safe: preview lock, storage and schema checks before any file is stored", () => {
  const lib = read("lib/content-upload.ts")
  assert.ok(lib.includes('process.env.VERCEL_ENV === "preview"'))
  assert.ok(lib.includes("BLOB_READ_WRITE_TOKEN"))
  assert.ok(lib.includes("to_regclass('public.content_uploads')"))
  const token = read("app/api/content-upload/token/route.ts")
  assert.ok(token.includes("contentWriteBlock()"))
  const action = read("app/content-upload/actions.ts")
  assert.ok(action.includes("contentWriteBlock()"))
  assert.ok(action.includes('entity: "content-upload"'), "upload is audit-logged")
  assert.ok(!/sendEmail|resend/i.test(action + token), "no emails")
})

test("front-screen card and nav link for every signed-in user", () => {
  assert.ok(read("components/personal-time-cards.tsx").includes("CONTENT_UPLOAD_HREF"))
  const nav = read("lib/nav.ts")
  assert.ok(nav.includes("{ href: CONTENT_UPLOAD_HREF, label: CONTENT_UPLOAD_LABEL"))
  assert.ok(nav.includes("canViewContentQueue(user.email)"))
})

test("files are private: stored private and served through the signed-in route", () => {
  assert.ok(read("components/content-upload/content-uploader.tsx").includes('access: "private"'))
  const file = read("app/api/content-upload/file/[id]/route.ts")
  assert.ok(file.includes("getAccessUser()"))
  assert.ok(file.includes("canViewUploadFile"))
  assert.ok(file.includes("sandbox"))
})
