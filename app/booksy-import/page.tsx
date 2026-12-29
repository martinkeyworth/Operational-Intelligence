import { redirect } from "next/navigation"
import { requireUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { BooksyImportForm } from "@/components/booksy/booksy-import-form"
import { BooksyImportHistory } from "@/components/booksy/booksy-import-history"
import { booksyImportWriteBlock, loadImportSites, loadRecentImports } from "@/lib/booksy/import"
import { BOOKSY_IMPORT_LABEL, BOOKSY_REVENUE_NOTE } from "@/lib/booksy/import-shared"

export const metadata = { title: "Booksy weekly import" }

export default async function BooksyImportPage() {
  const user = await requireUser()
  if (!(isHrUser(user) || user.canViewDashboard)) redirect("/no-access")

  const [sites, recent, block] = await Promise.all([loadImportSites(), loadRecentImports(), booksyImportWriteBlock()])

  return (
    <AppShell user={user}>
      <PageHeader
        title="Booksy weekly import"
        subtitle={`Upload one business's "Appointments by staff member" report for one week, plus its Staff Occupancy figures. Figures land ${BOOKSY_IMPORT_LABEL.toLowerCase().replace("from booksy import — ", "as ")}; the site manager still confirms the week as now.`}
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <section className="rounded-lg border border-border bg-card p-4 text-sm leading-relaxed text-muted-foreground">
          <ul className="flex list-disc flex-col gap-1 pl-5">
            <li>{BOOKSY_REVENUE_NOTE}</li>
            <li>Utilisation uses the app&apos;s existing formula, with Visit Time and Working Hours exactly as exported.</li>
            <li>Importing the same business and week again replaces the previous unconfirmed import. A confirmed or locked week is never touched.</li>
            <li>The app never signs in to Booksy and stores no Booksy credentials.</li>
          </ul>
        </section>
        {block && (
          <p role="status" className="rounded-lg border border-border bg-muted p-3 text-sm text-foreground">
            {block} You can still check a file below.
          </p>
        )}
        <BooksyImportForm sites={sites} />
        <BooksyImportHistory rows={recent} sites={sites} />
      </div>
    </AppShell>
  )
}
