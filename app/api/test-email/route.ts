import { NextResponse } from "next/server"
import { sendEmail, emailShell, resolvedFrom } from "@/lib/email"
import { handleTestEmail } from "@/lib/test-email-shared"

export const dynamic = "force-dynamic"
export const maxDuration = 60

/**
 * One-off test sender to confirm Resend email is wired up correctly.
 *   /api/test-email?secret=<CRON_SECRET>&to=you@example.com
 * Fails closed: 503 when CRON_SECRET is unset, 401 when it doesn't match.
 */
export async function GET(req: Request) {
  const { status, body } = await handleTestEmail(req.url, req.headers.get("authorization"), {
    secret: process.env.CRON_SECRET,
    send: (to) =>
      sendEmail({
        to,
        subject: "Less Than Zero — email test",
        html: emailShell(
          "Test email",
          `<p style="margin:0 0 12px;">If you can read this, the Less Than Zero dashboard can send email successfully.</p>
     <p style="margin:0;color:#6b7280;">You can safely ignore this message.</p>`,
        ),
        kind: "test",
        weekEnding: null,
      }),
  })
  if (status !== 200) return NextResponse.json(body, { status })
  return NextResponse.json({
    ...body,
    rawFrom: process.env.EMAIL_FROM || null,
    resolvedFrom: resolvedFrom(),
    configured: Boolean(process.env.RESEND_API_KEY),
  })
}
