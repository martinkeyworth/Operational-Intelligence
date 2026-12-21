import { redirect } from "next/navigation"

export default async function LegacyTeamMemberPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(/^\d+$/.test(id) ? `/people/${id}` : "/people")
}
