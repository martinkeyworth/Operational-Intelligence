import Link from "next/link"
import { requirePayAdmin } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { loadBreachFlags, loadRegister } from "@/lib/contracts/contract-register"
import { REGISTER_STATE_LABEL, needsAgreement, registerState } from "@/lib/contracts/contract-register-shared"

export const dynamic = "force-dynamic"
export const metadata = { title: "Contract register", robots: { index: false } }

const TYPE_LABEL: Record<string, string> = {
  apprentice: "Apprentice",
  employed: "Employed",
  "self-employed": "Self-employed",
  sublet: "Sublet",
}

export default async function ContractRegisterPage() {
  const user = await requirePayAdmin()
  const [{ ready, rows }, flags] = await Promise.all([loadRegister(), loadBreachFlags().catch(() => [])])
  const openFlags = new Map<number, number>()
  for (const f of flags) if (f.status === "open") openFlags.set(f.barberId, (openFlags.get(f.barberId) ?? 0) + 1)

  const shown = rows.filter((r) => r.contract || (r.active && needsAgreement(r.employmentType)))
  const missing = shown.filter((r) => registerState(r.contract) === "missing" || (!r.contract && needsAgreement(r.employmentType)))

  return (
    <AppShell user={user}>
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Contract register"
          subtitle="Signed agreements on file, key terms and Drive links. Updated by Muse (Drive) or HR; every change is audit-logged."
        />
        {!ready ? (
          <Card className="p-4 text-sm text-muted-foreground">The contract register isn&apos;t switched on yet.</Card>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {shown.length} people listed · {missing.length} need a contract filed · {[...openFlags.values()].reduce((a, b) => a + b, 0)} potential breach flag(s) open for HR review
            </p>
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-sm">
                <caption className="sr-only">Contract register</caption>
                <thead className="border-b border-border text-left text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">Person</th>
                    <th scope="col" className="px-4 py-2 font-medium">Status type</th>
                    <th scope="col" className="px-4 py-2 font-medium">Contract</th>
                    <th scope="col" className="px-4 py-2 font-medium">Register</th>
                    <th scope="col" className="px-4 py-2 font-medium">Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const state = r.contract ? registerState(r.contract) : "not-recorded"
                    return (
                      <tr key={r.barberId} className="border-b border-border last:border-0">
                        <td className="px-4 py-2">
                          <Link href={`/people/${r.barberId}#contract`} className="font-medium text-foreground underline-offset-4 hover:underline">
                            {r.name}
                          </Link>
                          {!r.active && <span className="ml-2 text-xs text-muted-foreground">inactive</span>}
                        </td>
                        <td className="px-4 py-2">{r.employmentType ? TYPE_LABEL[r.employmentType] : "Not evidenced"}</td>
                        <td className="px-4 py-2">
                          {r.contract?.contractType ?? "—"}
                          {r.contract?.contractDate ? ` · ${r.contract.contractDate}` : ""}
                        </td>
                        <td className={`px-4 py-2 ${state === "on-file" ? "text-foreground" : "font-medium text-destructive"}`}>
                          {REGISTER_STATE_LABEL[state]}
                        </td>
                        <td className="px-4 py-2">{openFlags.get(r.barberId) ? `${openFlags.get(r.barberId)} potential` : "—"}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </Card>
          </>
        )}
      </div>
    </AppShell>
  )
}
