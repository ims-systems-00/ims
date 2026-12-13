import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Loader2, Mail, Pencil } from "lucide-react";
import { PageHeader } from "@/shared/layout";
import { StatusBadge } from "@/shared/components/status-badge";
import { Button } from "@/shared/components/ui/button";
import { useUsersQuery } from "@/modules/users/hooks/use-users";
import { RelyableScopeCard } from "@/modules/relyable";
import { ComposeMailSheet } from "../components/compose-mail-sheet";
import { DocumentManagementRemindersPanel } from "../components/document-management-reminders-panel";
import { AliceDocumentKnowledgePanel } from "@/modules/ai/components/alice-document-knowledge-panel";
import { EditOrganisationProfileSheet } from "../components/edit-organisation-profile-sheet";
import { EmailCustomisePanel } from "../components/email-customise-panel";
import { IncidentResolutionTargetsPanel } from "../components/incident-resolution-targets-panel";
import { OrganisationLicencesPanel } from "../components/organisation-licences-panel";
import { OrganisationProfileHeader } from "../components/organisation-profile-header";
import { OrganisationSmeLicenceCard } from "../components/organisation-sme-licence-card";
import {
  useCurrentOrganisationQuery,
  useOrganisationLogoUrl,
} from "../hooks/use-organisations";
import {
  DOCUMENT_REVIEW_REMINDER_OPTIONS,
  normalizeOrganisationLicences,
  type DocumentReviewReminderOffset,
  type OrganisationProfile,
} from "../types";
import { PageLoader } from "@/shared/components/ims-loader";

function normalizeReminderOffsets(
  value: unknown
): DocumentReviewReminderOffset[] {
  if (!Array.isArray(value)) return [];
  const allowed = new Set(
    DOCUMENT_REVIEW_REMINDER_OPTIONS.map((option) => option.value)
  );
  return value.filter(
    (item): item is DocumentReviewReminderOffset =>
      typeof item === "string" && allowed.has(item as DocumentReviewReminderOffset)
  );
}

function DetailItem({
  label,
  value,
}: {
  label: string;
  value: ReactNode;
}) {
  return (
    <div>
      <dt className="ims-detail-label">{label}</dt>
      <dd className="ims-detail-value break-words">{value ?? "—"}</dd>
    </div>
  );
}

function OrgCard({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="ims-panel overflow-hidden">
      <div className="ims-panel-header">
        <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
        {action}
      </div>
      <div className="px-4 py-4">{children}</div>
    </section>
  );
}

function formatAddress(address: OrganisationProfile["address"]): string {
  return [
    address.line1,
    address.line2,
    address.city,
    address.county,
    address.postCode,
    address.country,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * My organisation — session tenant profile from GET /organisations/current.
 */
export function MyOrganisationPage() {
  const orgQuery = useCurrentOrganisationQuery();
  const membersQuery = useUsersQuery({ page: 1, pageSize: 1 });
  const resolvedLogoUrl = useOrganisationLogoUrl(orgQuery.data);
  const [composeOpen, setComposeOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  if (orgQuery.isLoading) {
    return (
      <div className="mx-auto max-w-8xl space-y-5">
        <PageHeader
          title="My organisation"
          description="Tenant identity and contact details for the organisation in this session."
        />
        <PageLoader label="Loading organisation…" />
      </div>
    );
  }

  if (orgQuery.isError || !orgQuery.data) {
    return (
      <div className="mx-auto max-w-8xl space-y-5">
        <PageHeader
          title="My organisation"
          description="Tenant identity and contact details for the organisation in this session."
        />
        <p className="ims-alert ims-alert-error" role="alert">
          Unable to load the current organisation. Create a new organisation
          to get started.
        </p>
        <Button asChild>
          <Link to="/onboard/organisation">Create organisation</Link>
        </Button>
      </div>
    );
  }

  const organisation = orgQuery.data;
  const addressLine = formatAddress(organisation.address);
  const logoUrl = resolvedLogoUrl;
  const canManageLogo =
    organisation.membership?.role === "Super Admin" ||
    organisation.membership?.role === "Head of Service";
  const canEditProfile = organisation.membership?.role === "Super Admin";
  const canComposeMail =
    organisation.membership?.role === "Super Admin" ||
    organisation.membership?.role === "Head of Service";

  return (
    <div className="mx-auto max-w-8xl space-y-5">
      <PageHeader
        title="My organisation"
        description="Tenant identity and contact details for the organisation in this session."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canEditProfile ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEditOpen(true)}
              >
                <Pencil className="size-3.5" />
                Edit
              </Button>
            ) : null}
            {canComposeMail ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setComposeOpen(true)}
              >
                <Mail className="size-3.5" />
                Compose mail
              </Button>
            ) : null}
            <Button asChild variant="outline" size="sm">
              <Link to="/onboard/organisation">Create organisation</Link>
            </Button>
          </div>
        }
      />

      <EditOrganisationProfileSheet
        open={editOpen}
        onOpenChange={setEditOpen}
        organisation={organisation}
      />
      <ComposeMailSheet open={composeOpen} onOpenChange={setComposeOpen} />

      <div className="grid gap-4 lg:grid-cols-3 lg:items-stretch">
        <OrganisationProfileHeader
          organisation={organisation}
          logoUrl={logoUrl}
          canManageLogo={canManageLogo}
          className="h-full lg:col-span-2"
        />
        <OrganisationSmeLicenceCard
          organisation={organisation}
          className="h-full"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <OrgCard title="Basic information">
          <dl className="ims-detail-grid">
            <DetailItem label="Organisation name" value={organisation.name} />
            <DetailItem label="Industry" value={organisation.industry} />
            <DetailItem
              label="Size"
              value={String(organisation.sizeOfOrganisation)}
            />
            <DetailItem
              label="Company number"
              value={organisation.companyNumber || "—"}
            />
            <DetailItem
              label="VAT number"
              value={organisation.vatNumber || "—"}
            />
            <DetailItem
              label="Bank name"
              value={organisation.bankName || "—"}
            />
            <DetailItem
              label="Sort code"
              value={organisation.sortCode || "—"}
            />
            <DetailItem
              label="Account number"
              value={organisation.accountNumber || "—"}
            />
            <DetailItem
              label="Cost per mile"
              value={
                organisation.costPerMile === null ||
                organisation.costPerMile === undefined
                  ? "—"
                  : String(organisation.costPerMile)
              }
            />
            <DetailItem
              label="Status"
              value={
                <StatusBadge
                  tone={
                    organisation.status === "Running" ? "success" : "warning"
                  }
                >
                  {organisation.status}
                </StatusBadge>
              }
            />
          </dl>
        </OrgCard>

        <OrgCard title="Contact & address">
          <dl className="ims-detail-grid">
            <DetailItem
              label="Office email"
              value={organisation.officeEmail || "—"}
            />
            <DetailItem
              label="Contact number"
              value={organisation.contactNumber || "—"}
            />
            <DetailItem
              label="Building"
              value={organisation.address.line1 || "—"}
            />
            <DetailItem
              label="Street"
              value={organisation.address.line2 || "—"}
            />
            <DetailItem label="City" value={organisation.address.city || "—"} />
            <DetailItem
              label="State / province"
              value={organisation.address.county || "—"}
            />
            <DetailItem
              label="Post code"
              value={organisation.address.postCode || "—"}
            />
            <DetailItem
              label="Country"
              value={organisation.address.country || "—"}
            />
            <DetailItem label="Full address" value={addressLine || "—"} />
          </dl>
        </OrgCard>

        <OrgCard
          title="Directory"
          action={
            <span className="ims-text-meta">
              {membersQuery.isSuccess
                ? `${membersQuery.data.total} active`
                : null}
            </span>
          }
        >
          <dl className="ims-detail-grid">
            <DetailItem
              label="Active members"
              value={
                membersQuery.isLoading ? (
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" />
                    Loading…
                  </span>
                ) : membersQuery.isSuccess ? (
                  String(membersQuery.data.total)
                ) : (
                  "—"
                )
              }
            />
            <DetailItem
              label="Organisation id"
              value={
                <span className="font-mono text-[0.75rem]">
                  {organisation.id}
                </span>
              }
            />
            <DetailItem
              label="Customer"
              value={organisation.isCustomer ? "Yes" : "No"}
            />
          </dl>
        </OrgCard>

        <OrgCard title="Onboarding">
          {organisation.isCustomer ? (
            <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
              This organisation is live. Use Licenses below for card payment or
              manage billing when a Stripe subscription is active.
            </p>
          ) : (
            <div className="space-y-3">
              <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
                Activate customer status, licences, and reporting period via Go
                Live.
              </p>
              <Button asChild size="sm">
                <Link to="/onboard/go-live">Go Live</Link>
              </Button>
            </div>
          )}
        </OrgCard>
      </div>

      <div id="rating-scope" className="scroll-mt-20">
        <RelyableScopeCard canManage={canManageLogo} />
      </div>

      <OrganisationLicencesPanel
        organizationId={organisation.id}
        licences={normalizeOrganisationLicences(organisation.licences)}
        isCustomer={organisation.isCustomer}
        paymentSystem={
          organisation.paymentSystem ?? {
            type: null,
            status: "Trial",
            stripeCustomerId: null,
            stripeSubscriptionId: null,
          }
        }
      />

      <EmailCustomisePanel
        organisation={organisation}
        logoUrl={logoUrl}
        canManage={canManageLogo}
      />

      <DocumentManagementRemindersPanel
        offsets={normalizeReminderOffsets(
          organisation.documentReviewReminderOffsets
        )}
      />

      <AliceDocumentKnowledgePanel canManage={organisation.membership?.role === "Super Admin"} />

      <IncidentResolutionTargetsPanel
        targets={organisation.incidentResolutionTargets}
        canManage={organisation.membership?.role === "Super Admin"}
      />
    </div>
  );
}
