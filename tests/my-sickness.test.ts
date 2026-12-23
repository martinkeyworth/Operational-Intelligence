import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { MY_SICKNESS_HREF, MY_SICKNESS_LABEL, sortMySickness, sickDaysInYear } from "../lib/my-sickness-shared"

test("personal sickness route and label", () => {
  assert.equal(MY_SICKNESS_HREF, "/my-sickness")
  assert.equal(MY_SICKNESS_LABEL, "My sickness")
})

test("own records newest first, cancelled dropped, days counted per calendar year", () => {
  const rows = [
    { id: 1, startDate: "2026-03-02", endDate: "2026-03-03", days: 2, status: "Recorded", reason: null },
    { id: 2, startDate: "2026-11-10", endDate: "2026-11-10", days: 1, status: "Recorded", reason: "Flu" },
    { id: 3, startDate: "2026-06-01", endDate: "2026-06-01", days: 1, status: "Cancelled", reason: null },
    { id: 4, startDate: "2025-12-30", endDate: "2025-12-31", days: 2, status: "Recorded", reason: null },
  ]
  assert.deepEqual(sortMySickness(rows).map((r) => r.id), [2, 1, 4])
  assert.equal(sickDaysInYear(rows, 2026), 3)
  assert.equal(sickDaysInYear(rows, 2025), 2)
})

test("every front screen shows Holidays and Sickness cards for every user", () => {
  for (const file of ["app/page.tsx", "app/me/page.tsx", "app/start/page.tsx", "app/no-access/page.tsx"]) {
    const src = readFileSync(file, "utf8")
    assert.match(src, /<PersonalTimeCards/, file)
    assert.doesNotMatch(src, /hasMyHolidays\(user\) && \(\s*<PersonalTimeCards/, file)
  }
  const cards = readFileSync("components/personal-time-cards.tsx", "utf8")
  assert.match(cards, /MY_HOLIDAYS_HREF/)
  assert.match(cards, /MY_SICKNESS_HREF/)
})

test("nav and /people link to the personal sickness area, not /team#sickness", () => {
  const nav = readFileSync("lib/nav.ts", "utf8")
  assert.match(nav, /href: "\/my-sickness", label: "My sickness"/)
  assert.doesNotMatch(nav, /href: "\/team#sickness"/)
  assert.match(readFileSync("app/people/[id]/page.tsx", "utf8"), /href: "\/my-sickness", label: "My sickness"/)
})

test("personal sickness page only loads the signed-in person's own records", () => {
  const page = readFileSync("app/my-sickness/page.tsx", "utf8")
  assert.match(page, /resolveBarberForUser\(\{ id: user\.id/)
  assert.match(page, /getMySicknessRecords\(self\.barber\.id\)/)
  assert.doesNotMatch(page, /searchParams/)
  assert.match(readFileSync("app/team/actions.ts", "utf8"), /revalidatePath\("\/my-sickness"\)/)
})
