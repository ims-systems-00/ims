/**
 * Empty-state illustrations (240 × 160, iMS OS navy palette) from the
 * empty states handover. Inlined as raw SVG so the dark-theme recolouring in
 * module-empty-state.css can reach the background shapes.
 */
import audits from "@/assets/ims-os-empty-states-handover/images/audits.svg?raw";
import compliance from "@/assets/ims-os-empty-states-handover/images/compliance.svg?raw";
import dashboard from "@/assets/ims-os-empty-states-handover/images/dashboard.svg?raw";
import documents from "@/assets/ims-os-empty-states-handover/images/documents.svg?raw";
import done from "@/assets/ims-os-empty-states-handover/images/done.svg?raw";
import incidents from "@/assets/ims-os-empty-states-handover/images/incidents.svg?raw";
import inventory from "@/assets/ims-os-empty-states-handover/images/inventory.svg?raw";
import noaccess from "@/assets/ims-os-empty-states-handover/images/noaccess.svg?raw";
import noresults from "@/assets/ims-os-empty-states-handover/images/noresults.svg?raw";
import reviews from "@/assets/ims-os-empty-states-handover/images/reviews.svg?raw";
import risks from "@/assets/ims-os-empty-states-handover/images/risks.svg?raw";
import suppliers from "@/assets/ims-os-empty-states-handover/images/suppliers.svg?raw";
import tasks from "@/assets/ims-os-empty-states-handover/images/tasks.svg?raw";
import tender from "@/assets/ims-os-empty-states-handover/images/tender.svg?raw";
import training from "@/assets/ims-os-empty-states-handover/images/training.svg?raw";
import type { EmptyStateArt } from "./catalogue";

export const EMPTY_STATE_ILLUSTRATIONS: Record<EmptyStateArt, string> = {
  audits,
  compliance,
  dashboard,
  documents,
  done,
  incidents,
  inventory,
  noaccess,
  noresults,
  reviews,
  risks,
  suppliers,
  tasks,
  tender,
  training,
};
