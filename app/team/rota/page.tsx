import { redirect } from "next/navigation"
import { peopleRedirectFor } from "@/lib/people-tab-shared"

export default async function LegacyRotaPage({
  searchParams,
}: {
  searchParams: Promise<{ barber?: string; week?: string }>
}) {
  const { barber, week } = await searchParams
  redirect(peopleRedirectFor("/team/rota", { barber, week }) ?? "/people/rota")
}
