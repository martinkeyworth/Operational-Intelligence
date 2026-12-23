"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { canManagePayslips } from "@/lib/access-rules"
import { CONTRACT_FIELDS } from "@/lib/contracts/contract-register-shared"
import { contractWriteBlock, dismissBreachFlag, loadContractHistory, recordContract } from "@/lib/contracts/contract-register"
import { recordReceipt, reverseReceipt } from "@/lib/contracts/arrangements"

export type ContractActionState = { ok: boolean; error?: string; message?: string } | null

export async function hrRecordContract(_: ContractActionState, fd: FormData): Promise<ContractActionState> {
  const user = await requireUser()
  if (!canManagePayslips(user)) return { ok: false, error: "Only HR can change the contract register." }
  const barberId = Number(fd.get("barberId"))
  if (!Number.isInteger(barberId) || barberId <= 0) return { ok: false, error: "Missing record." }
  const reason = String(fd.get("reason") ?? "").trim()
  if (reason.length < 3) return { ok: false, error: "Say where this came from (e.g. 'Signed copy in Drive, checked by Luke')." }

  const raw: Record<string, unknown> = {}
  for (const k of CONTRACT_FIELDS) if (k !== "fixedAmountPence") raw[k] = fd.get(k)
  raw.fixedAmount = fd.get("fixedAmount")
  const res = await recordContract(barberId, raw, {
    source: `HR (${user.name}): ${reason.slice(0, 260)}`,
    sourceKind: "hr-manual",
    actor: { id: user.id, name: user.name },
  })
  if (!res.ok) return res
  revalidatePath(`/people/${barberId}`)
  revalidatePath("/people/contracts")
  const opened = res.sweep?.created.length ?? 0
  const closed = res.sweep?.closed.length ?? 0
  return {
    ok: true,
    message: res.changed.length
      ? `Saved (${res.changed.length} field${res.changed.length === 1 ? "" : "s"}).${opened ? ` ${opened} HR action(s) raised.` : ""}${closed ? ` ${closed} HR action(s) closed.` : ""}`
      : "Nothing changed.",
  }
}

export async function hrDismissBreachFlag(_: ContractActionState, fd: FormData): Promise<ContractActionState> {
  const user = await requireUser()
  if (!canManagePayslips(user)) return { ok: false, error: "Only HR can review potential breaches." }
  const res = await dismissBreachFlag(Number(fd.get("flagId")), String(fd.get("note") ?? ""), { id: user.id, name: user.name })
  if (!res.ok) return res
  revalidatePath(`/people/${res.barberId}`)
  revalidatePath("/people/contracts")
  return { ok: true, message: "Flag dismissed and its action closed." }
}

export async function hrRecordReceipt(_: ContractActionState, fd: FormData): Promise<ContractActionState> {
  const user = await requireUser()
  if (!canManagePayslips(user)) return { ok: false, error: "Only HR can record payments received." }
  const block = contractWriteBlock()
  if (block) return { ok: false, error: block }
  const barberId = Number(fd.get("barberId"))
  if (!Number.isInteger(barberId) || barberId <= 0) return { ok: false, error: "Missing record." }
  const contract = (await loadContractHistory(barberId))[0]
  if (!contract) return { ok: false, error: "Record the contract terms before recording payments against them." }
  const res = await recordReceipt({
    barberId,
    contract,
    raw: { periodEnd: fd.get("periodEnd"), receivedOn: fd.get("receivedOn"), amount: fd.get("amount"), method: fd.get("method"), note: fd.get("note") },
    actor: { id: user.id, name: user.name },
  })
  if (!res.ok) return res
  revalidatePath(`/people/${barberId}`)
  return { ok: true, message: `Payment recorded (#${res.id}). It counts on the next weekly check.` }
}

export async function hrReverseReceipt(_: ContractActionState, fd: FormData): Promise<ContractActionState> {
  const user = await requireUser()
  if (!canManagePayslips(user)) return { ok: false, error: "Only HR can reverse a payment." }
  const block = contractWriteBlock()
  if (block) return { ok: false, error: block }
  const barberId = Number(fd.get("barberId"))
  const res = await reverseReceipt({ barberId, receiptId: Number(fd.get("receiptId")), reason: String(fd.get("reason") ?? ""), actor: { id: user.id, name: user.name } })
  if (!res.ok) return res
  revalidatePath(`/people/${barberId}`)
  return { ok: true, message: "Payment reversed. The original stays in the history." }
}
