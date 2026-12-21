import "server-only"
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { user } from "@/lib/db/schema"
import { OWNER_EMAILS } from "@/lib/access-types"
import { emailShell, sendEmail } from "@/lib/email"
import { isOutboundHold } from "@/lib/outbound-hold"
import { hrChaseRecipients } from "@/lib/ceo-chase-policy-shared"

export function appUrl(path = ""): string {
  const base =
    process.env.BETTER_AUTH_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : "")
  return `${base.replace(/\/$/, "")}${path}`
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

/** HR = the owners plus anyone flagged as HR lead. */
export async function getHrEmails(): Promise<string[]> {
  const leads = await db
    .select({ email: user.email, suspendedAt: user.suspendedAt })
    .from(user)
    .where(eq(user.isHrLead, true))
  const set = new Set(OWNER_EMAILS.map((e) => e.toLowerCase()))
  for (const l of leads) if (!l.suspendedAt) set.add(l.email.toLowerCase())
  return [...set]
}

/** HR chase recipients: as getHrEmails() but never the CEO (Cosmin + Luke today). */
export async function getHrChaseEmails(): Promise<string[]> {
  const leads = await db
    .select({ email: user.email, suspendedAt: user.suspendedAt })
    .from(user)
    .where(eq(user.isHrLead, true))
  return hrChaseRecipients(
    OWNER_EMAILS,
    leads.filter((l) => !l.suspendedAt).map((l) => l.email),
  )
}

export function actionButton(href: string, label: string): string {
  return `<p style="margin:20px 0 0;"><a href="${href}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">${escapeHtml(label)}</a></p>
<p style="margin:8px 0 0;color:#6b7280;font-size:12px;">You'll be asked to sign in. The link only opens records you're allowed to see.</p>`
}

/** Send one email to each recipient. Respects the outbound hold. Returns sent count. */
export async function sendToEach(
  recipients: string[],
  msg: { subject: string; title: string; bodyHtml: string; kind: string; weekEnding?: string | null },
): Promise<number> {
  if (isOutboundHold()) return 0
  let sent = 0
  for (const to of new Set(recipients.filter(Boolean))) {
    const res = await sendEmail({
      to,
      subject: msg.subject,
      html: emailShell(msg.title, msg.bodyHtml),
      kind: msg.kind,
      weekEnding: msg.weekEnding ?? null,
    })
    if (res.ok) sent++
  }
  return sent
}
