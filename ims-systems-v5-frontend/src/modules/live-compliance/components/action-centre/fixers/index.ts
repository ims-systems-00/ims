/**
 * Guided fixers per fix kind. A kind without one uses the guided handoff:
 * the module opens at the record and iMS watches for the fix.
 */
import type { ComponentType } from "react";
import type { FixKind } from "../../../types";
import { AliceApproveFixer } from "./alice-inline";
import {
  AuditFindingCloseFixer,
  AuditScheduleFixer,
  ReviewRescheduleFixer,
  ReviewScheduleFixer,
} from "./audit-review-fixers";
import { CertificateRenewFixer, OfiAssignFixer } from "./certificate-ofi-fixers";
import { EvidenceAddFixer, ObjectiveCreateFixer, TaskCompleteFixer } from "./evidence-task-fixers";
import { HandoffFixer } from "./handoff-fixer";
import type { FixerProps } from "./kit";
import { DocumentReviewFixer, LegalEvidenceFixer, LegalReviewFixer } from "./legal-document-fixers";
import { IncidentInvestigateFixer, RiskReviewFixer } from "./risk-incident-fixers";
import {
  InventoryCheckFixer,
  InventoryQuarantineFixer,
  TrainingBookFixer,
  TrainingResultFixer,
} from "./training-inventory-fixers";
import { SupplierEvaluateFixer, SupplierRequestFixer, SupplierUploadFixer } from "./supplier-fixers";
import { TenderRequirementsFixer } from "./tender-fixers";

export type { FixerProps } from "./kit";

export const FIXERS: Partial<Record<FixKind, ComponentType<FixerProps>>> = {
  "risk.review": RiskReviewFixer,
  "incident.investigate": IncidentInvestigateFixer,
  "legal.review": LegalReviewFixer,
  "legal.evidence": LegalEvidenceFixer,
  "document.review": DocumentReviewFixer,
  "training.book": TrainingBookFixer,
  "training.result": TrainingResultFixer,
  "inventory.check": InventoryCheckFixer,
  "inventory.quarantine": InventoryQuarantineFixer,
  "certificate.renew": CertificateRenewFixer,
  "ofi.assign": OfiAssignFixer,
  "alice.approve": AliceApproveFixer,
  "audit.finding.close": AuditFindingCloseFixer,
  "audit.schedule": AuditScheduleFixer,
  "review.schedule": ReviewScheduleFixer,
  "review.reschedule": ReviewRescheduleFixer,
  "supplier.request": SupplierRequestFixer,
  "supplier.upload": SupplierUploadFixer,
  "supplier.evaluate": SupplierEvaluateFixer,
  "evidence.add": EvidenceAddFixer,
  "objective.create": ObjectiveCreateFixer,
  "task.complete": TaskCompleteFixer,
  "tender.requirements": TenderRequirementsFixer,
};

export function fixerFor(kind: FixKind): ComponentType<FixerProps> {
  return FIXERS[kind] ?? HandoffFixer;
}

/** True when the fix happens inside the Action Centre. */
export function isGuided(kind: FixKind): boolean {
  return Boolean(FIXERS[kind]);
}
