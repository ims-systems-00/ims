/**
 * V5 transactional email template catalog.
 * Modules call renderEmail(...) then EmailSystem.send*.
 */

import {
  renderAccessRevoked,
  renderEmailVerification,
  renderInvitation,
  renderRegisterInterestConfirmation,
  renderTxnEmailInvitation,
  renderWelcome,
} from "./catalog/access";
import {
  renderBugReportConfirmation,
  renderBugReportSupport,
  type BugReportConfirmationData,
  type BugReportSupportData,
} from "./catalog/bug-report";
import {
  renderContactDemoConfirmation,
  renderContactDemoSupport,
  renderContactGetStartedSupport,
  type ContactLeadData,
} from "./catalog/contact-ims";
import {
  renderDocumentAuthorisationRequested,
  renderDocumentReviewReminder,
  renderDocumentReviewReminderDigest,
  renderDocumentShared,
  renderDocumentSignatureRequested,
  renderDocumentSignedCopy,
} from "./catalog/documents";
import {
  renderLicenceRequestCancelled,
  renderLicenceRequestGranted,
  renderLicenceRequestReceived,
  renderLicenceRequestSupport,
  type LicenceRequestEmailData,
} from "./catalog/licence";
import {
  renderAslDocsChase,
  renderAslEvalDue,
  renderAslEvalDueInternal,
  type AslDocsChaseEmailData,
  type AslEvalDueInternalEmailData,
  type AslEvalDueEmailData,
} from "./catalog/asl";
import {
  renderComplianceAlert,
  renderComplianceDigest,
  type ComplianceAlertEmailData,
  type ComplianceDigestEmailData,
} from "./catalog/compliance";
import {
  renderTrainingExpired,
  renderTrainingExpiring,
  renderTrainingSessionInvite,
  renderTrainingSessionReminder,
  type TrainingExpiredEmailData,
  type TrainingExpiringEmailData,
  type TrainingSessionInviteEmailData,
  type TrainingSessionReminderEmailData,
} from "./catalog/training";
import {
  renderTenderSubmission,
  type TenderSubmissionEmailData,
} from "./catalog/tender";
import {
  renderAccountBlocked,
  renderAccountPastDue,
  renderAccountReactivated,
  renderAuditReport,
  renderCampaignWrap,
  renderGoLiveInvoiceInternal,
  renderGoLiveOnboardSuccess,
  renderInvoice,
  renderNotification,
  renderPartnershipApplicationReceived,
  renderPartnershipCodeReady,
} from "./catalog/misc";
import {
  DEFAULT_IMS_EMAIL_BRANDING,
  popEmailBranding,
  pushEmailBranding,
  type EmailBranding,
} from "./branding";
import type { EmailTemplateId, RenderedEmail } from "./types";

export type {
  EmailTemplateId,
  RenderedEmail,
  EmailLayoutInput,
  EmailLayoutMode,
  EmailMetaRow,
  EmailCta,
  EmailStatusChip,
} from "./types";
export { renderEmailLayout } from "./layout";
export { escapeHtml, nl2br } from "./primitives";
export {
  DEFAULT_IMS_BRAND_COLORS,
  DEFAULT_IMS_EMAIL_BRANDING,
  normalizeBrandColors,
  normalizeOrganisationEmailBranding,
  resolveOrganisationEmailBranding,
  getActiveEmailBranding,
  type EmailBrandColors,
  type EmailBranding,
  type OrganisationEmailBrandingSettings,
} from "./branding";

export type RenderEmailOptions = {
  /** When omitted, iMS OS default branding is used. */
  branding?: EmailBranding;
};

export type EmailTemplateDataMap = {
  "bug-report-support": BugReportSupportData;
  "bug-report-confirmation": BugReportConfirmationData;
  "contact-demo-support": ContactLeadData;
  "contact-demo-confirmation": { name: string; bookedDate: string };
  "contact-get-started-support": ContactLeadData;
  "register-interest-confirmation": Record<string, never>;
  invitation: {
    inviterName: string;
    organisationName: string;
    role: string;
    acceptUrl: string;
    expiresAt: Date;
    accessExpiresAt?: Date | null;
  };
  welcome: { name: string; includeServiceCharter?: boolean };
  "access-revoked": { name: string };
  "email-verification": { name: string };
  "licence-request-support": LicenceRequestEmailData;
  "licence-request-received": LicenceRequestEmailData;
  "licence-request-granted": LicenceRequestEmailData;
  "licence-request-cancelled": LicenceRequestEmailData;
  "partnership-application-received": { organisationName: string };
  "partnership-code-ready": {
    organisationName: string;
    partnerCode: string;
    htmlExtra?: string;
  };
  invoice: {
    recipientName: string;
    reference: string;
    customerName: string;
    totalLabel: string;
    dueDateLabel: string;
  };
  "document-shared": {
    documentName: string;
    message?: string;
    viewUrl?: string;
  };
  "document-authorisation-requested": {
    documentName: string;
    reference?: string;
    retrospective?: boolean;
    viewUrl?: string;
  };
  "document-signature-requested": {
    documentName: string;
    message?: string;
    signUrl?: string;
    expiresAt?: Date;
  };
  "document-signed-copy": { documentName: string; viewUrl: string };
  "document-review-reminder": {
    title: string;
    entityLabel: string;
    entityName: string;
    reviewDateLabel: string;
    body: string;
    viewUrl?: string;
  };
  "document-review-reminder-digest": {
    items: Array<{
      entityLabel: string;
      entityName: string;
      reviewDateLabel: string;
      body: string;
    }>;
    viewUrl?: string;
  };
  "audit-report": {
    recipientName: string;
    reference: string;
    title: string;
    summaryHtml: string;
  };
  notification: {
    title: string;
    body: string;
    actionUrl?: string;
    actionLabel?: string;
  };
  "campaign-wrap": { subject: string; bodyHtml: string };
  "go-live-onboard-success": {
    paymentType: string;
    superUser: number;
    users: number;
    groups: number;
    complianceTools: string[];
  };
  "go-live-invoice-internal": {
    organizationId: string;
    actorId: string;
    actorEmail?: string;
    superUser: number;
    users: number;
    groups: number;
    complianceTools: string[];
  };
  "account-past-due": {
    organisationName: string;
    amountLabel?: string;
    dueDateLabel?: string;
    payUrl?: string;
  };
  "account-blocked": { organisationName: string; reason?: string };
  "account-reactivated": { organisationName: string };
  "txn-email-invitation": {
    organisationName: string;
    acceptUrl: string;
    expiresAt?: Date;
  };
  "asl-docs-chase": AslDocsChaseEmailData;
  "asl-eval-due": AslEvalDueEmailData;
  "asl-eval-due-internal": AslEvalDueInternalEmailData;
  "training-session-invite": TrainingSessionInviteEmailData;
  "training-session-reminder": TrainingSessionReminderEmailData;
  "training-expiring": TrainingExpiringEmailData;
  "training-expired": TrainingExpiredEmailData;
  "compliance-alert": ComplianceAlertEmailData;
  "compliance-digest": ComplianceDigestEmailData;
  "tender-submission": TenderSubmissionEmailData;
};

type TemplateRenderer<K extends EmailTemplateId> = (
  data: EmailTemplateDataMap[K]
) => RenderedEmail;

const registry: { [K in EmailTemplateId]: TemplateRenderer<K> } = {
  "bug-report-support": renderBugReportSupport,
  "bug-report-confirmation": renderBugReportConfirmation,
  "contact-demo-support": renderContactDemoSupport,
  "contact-demo-confirmation": renderContactDemoConfirmation,
  "contact-get-started-support": renderContactGetStartedSupport,
  "register-interest-confirmation": () => renderRegisterInterestConfirmation(),
  invitation: renderInvitation,
  welcome: renderWelcome,
  "access-revoked": renderAccessRevoked,
  "email-verification": renderEmailVerification,
  "licence-request-support": renderLicenceRequestSupport,
  "licence-request-received": renderLicenceRequestReceived,
  "licence-request-granted": renderLicenceRequestGranted,
  "licence-request-cancelled": renderLicenceRequestCancelled,
  "partnership-application-received": renderPartnershipApplicationReceived,
  "partnership-code-ready": renderPartnershipCodeReady,
  invoice: renderInvoice,
  "document-shared": renderDocumentShared,
  "document-authorisation-requested": renderDocumentAuthorisationRequested,
  "document-signature-requested": renderDocumentSignatureRequested,
  "document-signed-copy": renderDocumentSignedCopy,
  "document-review-reminder": renderDocumentReviewReminder,
  "document-review-reminder-digest": renderDocumentReviewReminderDigest,
  "audit-report": renderAuditReport,
  notification: renderNotification,
  "campaign-wrap": renderCampaignWrap,
  "go-live-onboard-success": renderGoLiveOnboardSuccess,
  "go-live-invoice-internal": renderGoLiveInvoiceInternal,
  "account-past-due": renderAccountPastDue,
  "account-blocked": renderAccountBlocked,
  "account-reactivated": renderAccountReactivated,
  "txn-email-invitation": renderTxnEmailInvitation,
  "asl-docs-chase": renderAslDocsChase,
  "asl-eval-due": renderAslEvalDue,
  "asl-eval-due-internal": renderAslEvalDueInternal,
  "training-session-invite": renderTrainingSessionInvite,
  "training-session-reminder": renderTrainingSessionReminder,
  "training-expiring": renderTrainingExpiring,
  "training-expired": renderTrainingExpired,
  "compliance-alert": renderComplianceAlert,
  "compliance-digest": renderComplianceDigest,
  "tender-submission": renderTenderSubmission,
};

export function renderEmail<K extends EmailTemplateId>(
  id: K,
  data: EmailTemplateDataMap[K],
  options?: RenderEmailOptions
): RenderedEmail {
  const branding = options?.branding ?? DEFAULT_IMS_EMAIL_BRANDING;
  pushEmailBranding(branding);
  try {
    const renderer = registry[id] as TemplateRenderer<K>;
    return renderer(data);
  } finally {
    popEmailBranding();
  }
}

/**
 * Resolve org branding then render. Use for any org-scoped transactional mail
 * so Customise email settings (logo + colours) actually apply.
 */
export async function renderEmailForOrganisation<K extends EmailTemplateId>(
  id: K,
  data: EmailTemplateDataMap[K],
  input: {
    organizationId?: string | null;
    resolveBranding?: (organizationId: string) => Promise<EmailBranding>;
  }
): Promise<RenderedEmail> {
  let branding = DEFAULT_IMS_EMAIL_BRANDING;
  if (input.organizationId && input.resolveBranding) {
    try {
      branding = await input.resolveBranding(input.organizationId);
    } catch {
      branding = DEFAULT_IMS_EMAIL_BRANDING;
    }
  }
  return renderEmail(id, data, { branding });
}

export function listEmailTemplateIds(): EmailTemplateId[] {
  return Object.keys(registry) as EmailTemplateId[];
}
