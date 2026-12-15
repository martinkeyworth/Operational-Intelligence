import { getAccessUser } from "@/lib/access"
import { getPayslipPdf } from "@/lib/payslips"
import { audit } from "@/lib/hr-audit"

export const dynamic = "force-dynamic"

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAccessUser()
  if (!user) return new Response("Sign in required", { status: 401 })
  const { id } = await params
  const payslipId = Number(id)
  if (!Number.isInteger(payslipId) || payslipId <= 0) return new Response("Not found", { status: 404 })

  const file = await getPayslipPdf(user, payslipId)
  // Same response for "missing" and "not yours" so ids can't be probed.
  if (!file) return new Response("Not found", { status: 404 })

  await audit({
    barberId: file.barberId,
    entity: "payslip",
    entityId: payslipId,
    action: "viewed",
    summary: `Payslip PDF opened by ${user.name}`,
    actor: { id: user.id, name: user.name },
  })

  return new Response(new Uint8Array(file.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${file.name.replace(/"/g, "")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
