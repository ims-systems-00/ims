import type { EvidenceTypeChoice } from "../lib/evidence";
import { DOCUMENT_EVIDENCE_GROUPS, DOCUMENT_EVIDENCE_LABELS } from "../types";

type EvidenceTypeSelectProps = {
  id: string;
  value: EvidenceTypeChoice;
  onChange: (value: EvidenceTypeChoice) => void;
  /** Offer "Not sure, let ALICE suggest" (upload). */
  allowLater?: boolean;
  disabled?: boolean;
  /** Shows "Choose…" until answered. */
  placeholder?: boolean;
};

/**
 * "What does this document prove?" Picks the Relyable evidence type, or
 * "Not evidence" for procedures, forms and records.
 */
export function EvidenceTypeSelect({
  id,
  value,
  onChange,
  allowLater = false,
  disabled = false,
  placeholder = true,
}: EvidenceTypeSelectProps) {
  return (
    <select
      id={id}
      className="ims-select"
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value as EvidenceTypeChoice)}
    >
      {placeholder ? (
        <option value="" disabled>
          Choose…
        </option>
      ) : null}
      <option value="none">{DOCUMENT_EVIDENCE_LABELS.none} (procedure, form, record…)</option>
      {allowLater ? (
        <option value="later">Not sure, let ALICE suggest</option>
      ) : null}
      {DOCUMENT_EVIDENCE_GROUPS.map((group) => (
        <optgroup key={group.label} label={group.label}>
          {group.types.map((type) => (
            <option key={type} value={type}>
              {DOCUMENT_EVIDENCE_LABELS[type]}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
