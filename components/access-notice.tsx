import Link from "next/link"
import { ShieldAlert } from "lucide-react"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { buttonVariants } from "@/components/ui/button"
import type { AccessUser } from "@/lib/access-types"

/**
 * Shown in place of a silent redirect when a page has nothing the signed-in
 * person is allowed to see, so they know why rather than landing somewhere
 * unrelated (e.g. their own Team Area / My development).
 */
export function AccessNotice({
  user,
  meta,
  title,
  reason,
  backHref = "/my-work",
  backLabel = "Back to My actions",
}: {
  user: AccessUser
  meta: string
  title: string
  reason: string
  backHref?: string
  backLabel?: string
}) {
  return (
    <AppShell user={user}>
      <PageHeader meta={meta} title={title} />
      <div role="status" className="flex flex-col gap-4 rounded-lg border border-border bg-card p-6 text-card-foreground">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <p className="text-pretty leading-relaxed">{reason}</p>
        </div>
        <Link href={backHref} className={buttonVariants({ variant: "outline", className: "w-full sm:w-auto sm:self-start" })}>
          {backLabel}
        </Link>
      </div>
    </AppShell>
  )
}

export const HOURS_HR_ONLY_REASON =
  "Apprentice hours and wages are handled by HR only (Martin, Cosmin and Luke), because they decide what each apprentice is paid. As a manager you can still view and change your apprentices' rota under My actions › Apprentice rota."

export const NO_APPRENTICES_REASON =
  "You don't have access to any apprentices here. This page lists only apprentices whose manager is you (HR can see everyone), and you aren't recorded as the manager of an active apprentice. If you should be, ask HR to set you as their manager and tick \"Apprentice\" on their record in Admin › Team."
