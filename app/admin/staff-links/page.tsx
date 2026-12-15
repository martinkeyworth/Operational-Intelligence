import { requireAdmin } from "@/lib/access"
import { getAllStaffLinks } from "@/lib/staff-links"
import { StaffLinksEditor } from "@/components/staff-links-editor"

export const metadata = { title: "Staff links · Admin · LTZ" }
export const dynamic = "force-dynamic"

export default async function StaffLinksAdminPage() {
  await requireAdmin()
  const links = await getAllStaffLinks()
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 md:px-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold text-balance">Staff links</h1>
        <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
          External tools shown in the &quot;Staff tools&quot; section of the front screen and in search.
          Each person only sees links at or below their access level. Changes apply immediately.
        </p>
      </header>
      <StaffLinksEditor links={links} />
    </div>
  )
}
