import { Building2, GraduationCap, Wrench, type LucideIcon } from "lucide-react";
import type { CertificateCategory } from "../types";

/** Display metadata for where an uploaded certificate is filed. */
export const CERTIFICATE_CATEGORY_META: Record<
  CertificateCategory,
  {
    label: string;
    noun: string;
    hint: string;
    icon: LucideIcon;
    accent: string;
    soft: string;
  }
> = {
  company: {
    label: "Company",
    noun: "Company certificate",
    hint: "ISO, SSIP, insurance, licences",
    icon: Building2,
    accent: "text-primary",
    soft: "bg-primary/10",
  },
  training: {
    label: "Training",
    noun: "Training certificate",
    hint: "People's training and competence",
    icon: GraduationCap,
    accent: "text-info",
    soft: "bg-info/10",
  },
  equipment: {
    label: "Equipment",
    noun: "Equipment certificate",
    hint: "Inspection and calibration",
    icon: Wrench,
    accent: "text-warning",
    soft: "bg-warning/10",
  },
};
