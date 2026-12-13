export const ORGANISATION_RESOURCE = "organisation";

export const ORGANISATION_STATUSES = ["Running", "Paused"] as const;
export type OrganisationStatus = (typeof ORGANISATION_STATUSES)[number];

/**
 * Organisation membership / invitation roles.
 * Primary set matches V4 `ROLES` (without the unused legacy `Auditor` label).
 * `Basic` / `Auditor` remain for existing V5 memberships until migrated.
 */
export const ORGANISATION_ROLES = [
  "Super Admin",
  "Head of Service",
  "Basic User",
  "Internal Auditor",
  "External Auditor",
  "External User",
  "Basic",
  "Auditor",
] as const;
export type OrganisationRole = (typeof ORGANISATION_ROLES)[number];

/** Roles offered when inviting a user (V4 invite dropdown; excludes Auditor). */
export const INVITABLE_ORGANISATION_ROLES = [
  "Super Admin",
  "Head of Service",
  "Basic User",
  "Internal Auditor",
  "External Auditor",
  "External User",
] as const;
export type InvitableOrganisationRole =
  (typeof INVITABLE_ORGANISATION_ROLES)[number];

export type OrganisationCountry = {
  name: string;
  code: string;
  currency: string;
  phoneCode: number;
};

export type OrganisationAddress = {
  line1: string;
  line2: string;
  city: string;
  county: string;
  postCode: string;
  country: string;
};

/** Advance offsets before document review date (on-day is always sent). */
export const DOCUMENT_REVIEW_REMINDER_OFFSETS = [
  "3_months",
  "2_months",
  "1_month",
  "3_weeks",
  "2_weeks",
  "1_week",
  "5_days",
  "1_day",
] as const;

export type DocumentReviewReminderOffset =
  (typeof DOCUMENT_REVIEW_REMINDER_OFFSETS)[number];

export type OrganisationLicenceCounter = {
  allocated: number;
  used: number;
};

export type OrganisationLicences = {
  superUser: { allocated: number; used: number };
  users: { allocated: number; used: number };
  groups: { allocated: number; used: number };
  /** Toolkit display names selected at Go Live (compliance provision uses these). */
  complianceTools: string[];
  additionalModules: string[];
  carbocalc: boolean;
  imsforms: boolean;
  projectims: boolean;
};

export const ORGANISATION_PAYMENT_TYPES = ["Card", "Monthly invoice"] as const;
export type OrganisationPaymentType =
  (typeof ORGANISATION_PAYMENT_TYPES)[number];

export const ORGANISATION_PAYMENT_STATUSES = [
  "Trial",
  "Subscribed",
  "Unsubscribed",
] as const;
export type OrganisationPaymentStatus =
  (typeof ORGANISATION_PAYMENT_STATUSES)[number];

export type OrganisationPaymentSystem = {
  type: OrganisationPaymentType | null;
  status: OrganisationPaymentStatus;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
};

export type OrganisationSystemDate = {
  start: Date | null;
  end: Date | null;
  /** True until Go Live (or until an admin explicitly sets dates). */
  unset: boolean;
};

export type Organisation = {
  id: string;
  reference: string;
  name: string;
  industry: string;
  sizeOfOrganisation: number;
  officeEmail: string;
  /** Reply-to for CRM email campaigns; optional. */
  campaignEmail?: string;
  contactNumber: string;
  companyNumber: string;
  vatNumber: string;
  bankName: string;
  sortCode: string;
  accountNumber: string;
  /** Optional mileage rate; null when unset. */
  costPerMile: number | null;
  address: OrganisationAddress;
  country: OrganisationCountry;
  isCustomer: boolean;
  isPartner: boolean;
  status: OrganisationStatus;
  licences: OrganisationLicences;
  paymentSystem: OrganisationPaymentSystem;
  systemDate: OrganisationSystemDate;
  documentReviewReminderOffsets: DocumentReviewReminderOffset[];
  incidentResolutionTargets: IncidentResolutionTargets;
  referralSource: string | null;
  logoSrc: string | null;
  /** File Handler location for the logo, so clients can mint fresh view URLs. */
  logoStorage: OrganisationLogoStorage | null;
  /**
   * When enabled, org-scoped transactional emails use org logo + theme colors.
   * When disabled, emails use iMS OS defaults.
   */
  emailBranding: OrganisationEmailBranding;
  /**
   * Auth0 Organization id (`org_…`). Optional until linked (auth rollout M2+).
   * Canonical tenant key remains `id` (IMS ObjectId / organizationId).
   */
  auth0OrganizationId: string | null;
  createdBy: string;
  createdOn: Date;
  createdAt: Date;
  updatedAt: Date;
};

export type RequestOrganisationLicenceInput = {
  superUser?: number;
  users?: number;
  groups?: number;
  complianceTools?: string[];
  additionalModules?: string[];
  message?: string;
};

export type IncidentResolutionTargets = Record<
  "P1" | "P2" | "P3" | "P4",
  number | null
>;

export type UpdateIncidentResolutionTargetsInput = {
  incidentResolutionTargets: IncidentResolutionTargets;
};

export type UpdateDocumentReviewRemindersInput = {
  documentReviewReminderOffsets: DocumentReviewReminderOffset[];
};

export type OrganisationLogoStorage = {
  bucket: string;
  key: string;
  fileName?: string;
};

export type OrganisationEmailBrandColors = {
  primary: string;
  primaryDark: string;
  primaryLight: string;
  primaryExtraLight: string;
};

export type OrganisationEmailBranding = {
  enabled: boolean;
  themeId: string | null;
  colors: OrganisationEmailBrandColors | null;
};

/** Safe profile fields editable by Super Admin (no licences/billing/status). */
export type UpdateOrganisationProfileInput = {
  name: string;
  officeEmail: string;
  companyNumber?: string;
  vatNumber?: string;
  bankName?: string;
  sortCode?: string;
  accountNumber?: string;
  costPerMile?: number | null;
  address: {
    line1: string;
    line2?: string;
    city: string;
    county: string;
    postCode: string;
  };
};

export type UpdateOrganisationLogoInput = {
  logoSrc: string | null;
  logoStorage?: OrganisationLogoStorage | null;
};

export type UpdateOrganisationEmailBrandingInput = {
  enabled: boolean;
  themeId?: string | null;
  colors?: OrganisationEmailBrandColors | null;
};

export type PreviewOrganisationEmailBrandingInput = {
  templateId: "invitation" | "document-shared" | "campaign-wrap";
  enabled: boolean;
  themeId?: string | null;
  colors?: OrganisationEmailBrandColors | null;
  logoUrl?: string | null;
};

export type EmailBrandingPreviewResult = {
  templateId: PreviewOrganisationEmailBrandingInput["templateId"];
  subject: string;
  html: string;
};

export type MembershipDayHours = {
  start: string;
  end: string;
} | null;

export type MembershipWorkShift = {
  timezone: string;
  monday: MembershipDayHours;
  tuesday: MembershipDayHours;
  wednesday: MembershipDayHours;
  thursday: MembershipDayHours;
  friday: MembershipDayHours;
  saturday: MembershipDayHours;
  sunday: MembershipDayHours;
};

/** Per-organisation access — Blocked users keep login + other orgs. */
export const MEMBERSHIP_ACCESS_STATUSES = ["Active", "Blocked"] as const;
export type MembershipAccessStatus =
  (typeof MEMBERSHIP_ACCESS_STATUSES)[number];

/**
 * Roles that may be granted temporary (time-boxed) organisation access.
 * Their membership carries `accessExpiresAt`; once it passes, the member
 * is treated exactly like an org-blocked member.
 */
export const TEMPORARY_ACCESS_ROLES = [
  "External User",
  "External Auditor",
] as const;

export function supportsTemporaryAccess(role: string): boolean {
  return (TEMPORARY_ACCESS_ROLES as readonly string[]).includes(role);
}

/** True when the access end date has passed (null = permanent access). */
export function isMembershipAccessExpired(
  accessExpiresAt: Date | string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!accessExpiresAt) return false;
  return new Date(accessExpiresAt).getTime() <= now.getTime();
}

/** Org access is usable: not blocked and not past its access period. */
export function isMembershipAccessActive(membership: {
  accessStatus?: string | null;
  accessExpiresAt?: Date | string | null;
}): boolean {
  return (
    membership.accessStatus !== "Blocked" &&
    !isMembershipAccessExpired(membership.accessExpiresAt)
  );
}

/** Mongo filter matching memberships whose access period has not ended. */
export function activeAccessPeriodFilter(now: Date = new Date()) {
  return {
    $or: [{ accessExpiresAt: null }, { accessExpiresAt: { $gt: now } }],
  };
}

/** `GET /organisations` row: an organisation plus the caller's default flag. */
export type MyOrganisation = Organisation & {
  /** True for exactly one row: the org opened after login. */
  isDefault: boolean;
};

export type OrganisationMembership = {
  id: string;
  organizationId: string;
  userId: string;
  role: OrganisationRole;
  /** Org-scoped access. Defaults to Active when missing on legacy rows. */
  accessStatus: MembershipAccessStatus;
  /** End of temporary access (External roles); null = permanent. */
  accessExpiresAt: Date | null;
  jobTitle: string;
  workLocationType: "On-site" | "Remote";
  salary: number;
  country: { name: string; code: string };
  leaveDaysEntitled: number;
  toilBalance: number;
  workShift: MembershipWorkShift;
  /** Compliance toolkit names granted to this member (U-07/N-10). */
  complianceToolkits: string[];
  /** User ids that approve this member's leave requests. */
  lineManagerIds: string[];
  createdOn: Date;
  createdAt: Date;
  updatedAt: Date;
};

export type UpdateMembershipEmploymentInput = {
  jobTitle?: string;
  workLocationType?: "On-site" | "Remote";
  salary?: number;
  country?: { name: string; code: string };
  leaveDaysEntitled?: number;
  lineManagerIds?: string[];
  workShift?: MembershipWorkShift;
};

export type CreateOrganisationInput = {
  name: string;
  industry: string;
  sizeOfOrganisation: number;
  officeEmail: string;
  contactNumber: string;
  companyNumber?: string;
  vatNumber?: string;
  address: {
    line1: string;
    line2?: string;
    city: string;
    county: string;
    postCode: string;
  };
  country: {
    name: string;
    code: string;
    currency: string;
    phoneCode: number;
  };
  referralSource?: string | null;
  /** Optional public logo URL from file upload (wizard step). */
  logoSrc?: string | null;
};

export type CreateOrganisationResult = {
  organisation: Organisation;
  membership: OrganisationMembership;
};

export type GoLiveOrganisationInput = {
  paymentType: OrganisationPaymentType;
  superUser: number;
  users: number;
  groups: number;
  complianceTools?: string[];
  additionalModules?: string[];
  carbocalc?: boolean;
  imsforms?: boolean;
  projectims?: boolean;
};

export type GoLiveOrganisationResult = {
  organisation: Organisation;
  paymentSession: { url: string } | null;
};

export type OrganisationProfile = Organisation & {
  membership: OrganisationMembership | null;
};

export type ComposeOrganisationMailAttachment = {
  filename: string;
  /** Raw base64 (no data-URI prefix). */
  contentBase64: string;
  type?: string;
};

export type ComposeOrganisationMailInput = {
  subject: string;
  body: string;
  recipientUserIds: string[];
  attachments?: ComposeOrganisationMailAttachment[];
};

export type ComposeOrganisationMailResult = {
  accepted: boolean;
  recipientCount: number;
  emailed: boolean;
};
