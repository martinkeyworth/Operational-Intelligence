import { requireAdmin, getAllUsers } from "@/lib/access"
import { PageHeader } from "@/components/ui-bits"
import { PeopleDirectory } from "@/components/people-directory"

export default async function PeopleAccessPage() {
  await requireAdmin()
  const users = await getAllUsers()

  return (
    <>
      <PageHeader
        meta="Admin"
        title="People & Access"
        subtitle="Control who can see the dashboard and what each person is responsible for. Anyone with a lessthanzerobarbers.com email gets dashboard access by default; everyone else can only enter weekly takings."
      />
      <PeopleDirectory users={users} />
    </>
  )
}
