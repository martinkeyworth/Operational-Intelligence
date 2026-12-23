import { getAccessUser } from "@/lib/access"
import { canManagePayslips } from "@/lib/access-rules"
import { audit } from "@/lib/hr-audit"
import { invoicePdf, terminationInvoiceSchemaReady } from "@/lib/termination-invoices"

export const dynamic = "force-dynamic"

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const download = new URL(req.url).searchParams.get("download") === "1"
  const user = await getAccessUser()
  if (!user) return new Response("Sign in required", { status: 401 })
  // HR only (Martin, Cosmin, Luke) — same rule as managing payslips. Same 404 for "missing" and "not allowed".
  if (!canManagePayslips(user)) return new Response("Not found", { status: 404 })
  const { id } = await params
  const invoiceId = Number(id)
  if (!Number.isInteger(invoiceId) || invoiceId <= 0) return new Response("Not found", { status: 404 })
  if (!(await terminationInvoiceSchemaReady())) return new Response("Not found", { status: 404 })

  const file = await invoicePdf(invoiceId)
  if (!file) return new Response("Not found", { status: 404 })

  await audit({
    barberId: file.barberId,
    entity: "termination-invoice",
    entityId: invoiceId,
    action: download ? "downloaded" : "viewed",
    summary: `Invoice ${file.number} PDF ${download ? "downloaded" : "opened"} by ${user.name}`,
    actor: { id: user.id, name: user.name },
  })

  return new Response(new Uint8Array(file.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${file.fileName.replace(/[^\w.\- ]/g, "")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
