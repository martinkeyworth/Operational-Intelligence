import { ATTESTATION_TEXT, ATTESTATION_VERSION } from "@/lib/confirmation-rules-shared"

/** The "true and accurate" declaration. Posts `attested` + the wording version the manager saw. */
export function AttestationField({
  checked,
  onCheckedChange,
  disabled,
}: {
  checked?: boolean
  onCheckedChange?: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <>
      <input type="hidden" name="attestationVersion" value={ATTESTATION_VERSION} />
      <label className="flex items-start gap-2 rounded-md border border-border p-3 text-sm leading-relaxed">
        <input
          type="checkbox"
          name="attested"
          required
          disabled={disabled}
          checked={checked}
          onChange={onCheckedChange ? (e) => onCheckedChange(e.target.checked) : undefined}
          className="mt-1 h-4 w-4 shrink-0"
        />
        <span>{ATTESTATION_TEXT}</span>
      </label>
    </>
  )
}
