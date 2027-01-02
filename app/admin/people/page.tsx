import { requireAdmin, getAllUsers } from "@/lib/access"
import { PageHeader } from "@/components/ui-bits"
import { PeopleDirectory } from "@/components/people-directory"
import { SignInInvites } from "@/components/sign-in-invites"
import { firstRunSchemaReady, loadInviteCandidates } from "@/lib/auth/first-run"

export default async function PeopleAccessPage() {
  await requireAdmin()
  const [users, ready, candidates] = await Promise.all([getAllUsers(), firstRunSchemaReady(), loadInviteCandidates()])

  return (
    <>
      <PageHeader
        meta="Admin"
        title="People & Access"
        subtitle="Control who can see the dashboard and what each person is responsible for. Anyone with a lessthanzerobarbers.com email gets dashboard access by default; everyone else can only enter weekly takings."
      />
      <SignInInvites people={candidates} ready={ready} />
      <PeopleDirectory users={users} />
    </>
  )
}
