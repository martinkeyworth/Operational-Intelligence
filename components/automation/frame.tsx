import Link from "next/link"
import { AppShell } from "@/components/app-shell"
import { AccessNotice } from "@/components/access-notice"
import { PageHeader } from "@/components/ui-bits"
import type { AccessUser } from "@/lib/access-types"
import { STAGE9_MIGRATION_PENDING, PREVIEW_JOB_BLOCK, stage9SchemaReady } from "@/lib/automation-schema"
import { previewWriteBlock } from "@/lib/payslip-schema"
import { cn } from "@/lib/utils"

/**
 * Shared shell for every /automation screen: page guard, plus the two honest
 * banners (migration not applied yet; preview build never writes or sends).
 */
export async function AutomationFrame({
  user,
  allowed,
  title,
  subtitle,
  reason,
  children,
}: {
  user: AccessUser
  allowed: boolean
  title: string
  subtitle?: string
  reason: string
  children: React.ReactNode
}) {
  if (!allowed) return <AccessNotice user={user} meta="Automation" title={title} reason={reason} />
  const ready = await stage9SchemaReady()
  const preview = previewWriteBlock()
  return (
    <AppShell user={user}>
      <PageHeader meta={<Link href="/automation" className="hover:underline">Automation</Link>} title={title} subtitle={subtitle} />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        {(!ready || preview) && (
          <div className="flex flex-col gap-1 rounded-md border border-border bg-muted px-4 py-3 text-sm leading-relaxed text-foreground">
            {!ready && <p>{STAGE9_MIGRATION_PENDING}</p>}
            {preview && <p>{PREVIEW_JOB_BLOCK} Saving is switched off here.</p>}
          </div>
        )}
        {children}
      </div>
    </AppShell>
  )
}

export function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold text-foreground">{title}</h2>
        {description && <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  )
}

const TONES: Record<string, string> = {
  good: "border-border bg-secondary text-secondary-foreground",
  warn: "border-amber-300 bg-amber-50 text-amber-900",
  bad: "border-destructive/40 bg-destructive/10 text-destructive",
  muted: "border-border bg-muted text-muted-foreground",
}

export function Pill({ tone = "muted", children }: { tone?: keyof typeof TONES; children: React.ReactNode }) {
  return <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium", TONES[tone])}>{children}</span>
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-md border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">{children}</p>
}

export const fmtDate = (v: string | Date | null | undefined) =>
  v ? new Date(typeof v === "string" && v.length === 10 ? `${v}T12:00:00Z` : v).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" }) : "—"

export const inputCls =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
