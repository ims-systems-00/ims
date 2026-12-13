import type { CertificateEvidenceType, TenderCertificateKind } from "@/modules/tender/types";

export const CERTIFICATE_AREAS = ["company", "training", "equipment"] as const;
export type CertificateArea = (typeof CERTIFICATE_AREAS)[number];

export const CERTIFICATE_AREA_META: Record<
  CertificateArea,
  { label: string; hint: string; permission: string; filePath: string }
> = {
  company: {
    label: "Company",
    hint: "ISO, SSIP, insurance, licences",
    permission: "tender:create",
    filePath: "tender",
  },
  training: {
    label: "A person",
    hint: "Training and competence",
    permission: "training:create",
    filePath: "training",
  },
  equipment: {
    label: "Equipment",
    hint: "Inspection and calibration",
    permission: "inventory:create",
    filePath: "inventory",
  },
};

export type CompanyCertificateType = CertificateEvidenceType | "other";

export const COMPANY_CERTIFICATE_TYPES: Record<
  CompanyCertificateType,
  { label: string; kind: TenderCertificateKind; standard?: string; coverType?: string }
> = {
  "cert.iso9001": { label: "ISO 9001 Quality", kind: "certificate", standard: "ISO 9001" },
  "cert.iso14001": { label: "ISO 14001 Environment", kind: "certificate", standard: "ISO 14001" },
  "cert.iso45001": { label: "ISO 45001 Health & safety", kind: "certificate", standard: "ISO 45001" },
  "cert.ssip": { label: "SSIP (CHAS, SafeContractor…)", kind: "accreditation", standard: "SSIP" },
  "cert.cyberessentials": { label: "Cyber Essentials", kind: "certificate", standard: "Cyber Essentials" },
  "cert.regulator": { label: "Regulator registration", kind: "certificate" },
  "fin.insurance.el": { label: "Employers' liability insurance", kind: "insurance", coverType: "Employers' liability" },
  "fin.insurance.pl": { label: "Public liability insurance", kind: "insurance", coverType: "Public liability" },
  "fire.risk.assessment": { label: "Fire risk assessment", kind: "certificate" },
  "food.hygiene": { label: "Food hygiene", kind: "certificate" },
  "fleet.olicence": { label: "Operator licence", kind: "certificate" },
  other: { label: "Other certificate", kind: "certificate" },
};

export type CertificateForm = {
  area: CertificateArea;
  companyType: CompanyCertificateType | "";
  name: string;
  number: string;
  issuer: string;
  issued: string;
  expires: string;
  coverAmount: string;
  personId: string;
  competencyId: string;
  assetId: string;
  checkName: string;
};

export const EMPTY_CERTIFICATE_FORM: CertificateForm = {
  area: "company",
  companyType: "",
  name: "",
  number: "",
  issuer: "",
  issued: "",
  expires: "",
  coverAmount: "",
  personId: "",
  competencyId: "",
  assetId: "",
  checkName: "",
};

export type CertificateErrors = Partial<Record<keyof CertificateForm | "file", string>>;

export function validateCertificate(
  form: CertificateForm,
  hasFile: boolean,
  today: string
): CertificateErrors {
  const errors: CertificateErrors = {};
  if (form.area === "company") {
    if (!form.companyType) errors.companyType = "Choose the certificate type";
    if (!form.name.trim()) errors.name = "Enter a name";
    if (!form.expires) errors.expires = "Enter the expiry date";
    else if (form.expires < today) errors.expires = "This certificate has expired";
    else if (form.issued && form.expires < form.issued)
      errors.expires = "Expiry must be after the issue date";
    if (
      form.companyType &&
      COMPANY_CERTIFICATE_TYPES[form.companyType].kind === "insurance" &&
      !(Number(form.coverAmount) > 0)
    )
      errors.coverAmount = "Enter the cover amount";
  }
  if (form.area === "training") {
    if (!form.personId) errors.personId = "Choose a person";
    if (!form.competencyId) errors.competencyId = "Choose a competency";
  }
  if (form.area === "equipment") {
    if (!form.assetId) errors.assetId = "Choose the equipment";
    if (!form.checkName) errors.checkName = "Choose the check";
    if (!form.issuer.trim()) errors.issuer = "Enter who carried it out";
  }
  if (!form.issued) errors.issued = "Enter the date";
  else if (form.issued > today) errors.issued = "Date cannot be in the future";
  if (!hasFile) errors.file = "Upload the certificate file";
  return errors;
}
