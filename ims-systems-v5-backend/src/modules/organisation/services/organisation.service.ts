/**
 * Organisation application service.
 * Spec: docs/module-specifications/organisation.md
 * Onboard: docs/module-specifications/organisation-onboarding.md
 *
 * Create does not require an existing organisation context.
 * Creator becomes Super Admin and consumes one super-user licence slot.
 * Go Live activates customer status, licence pools, and system dates.
 */

import { durableLogoSrc } from "../lib/logo-url";
import {
  DEV_STUB_ORGANIZATION_ID,
  type Authorizer,
  type SecurityIdentity,
} from "../../../security";
import type { MembershipProjection } from "../../../security/openfga/membership-projection";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationAppError,
} from "../../../shared";
import type { OrganisationBillingPort } from "../../payments/ports";
import {
  NoOpOrganisationGoLiveSideEffectsAdapter,
  type OrganisationComposeMailEmailPort,
  type OrganisationGoLiveSideEffectsPort,
  type OrganisationUsersLookupPort,
} from "../ports";
import type { OrganisationMembershipRepository } from "../repositories/organisation-membership.repository";
import type { OrganisationRepository } from "../repositories/organisation.repository";
import {
  DEFAULT_IMS_EMAIL_BRANDING,
  escapeHtml,
  nl2br,
  renderEmail,
  resolveOrganisationEmailBranding,
  type EmailBranding,
} from "../../../infrastructure/email/templates";
import {
  ORGANISATION_RESOURCE,
  type ComposeOrganisationMailInput,
  type ComposeOrganisationMailResult,
  type CreateOrganisationInput,
  type CreateOrganisationResult,
  type EmailBrandingPreviewResult,
  type GoLiveOrganisationInput,
  type GoLiveOrganisationResult,
  type MyOrganisation,
  type Organisation,
  type OrganisationProfile,
  type PreviewOrganisationEmailBrandingInput,
  type RequestOrganisationLicenceInput,
  type UpdateDocumentReviewRemindersInput,
  UpdateIncidentResolutionTargetsInput,
  type UpdateOrganisationEmailBrandingInput,
  type UpdateOrganisationLogoInput,
  type UpdateOrganisationProfileInput,
  isMembershipAccessExpired,
} from "../types";

function requireIdentity(identity: SecurityIdentity | null | undefined): {
  identity: SecurityIdentity;
  subjectId: string;
} {
  if (!identity?.subjectId) throw new UnauthorizedError();
  return { identity, subjectId: identity.subjectId };
}

function nextReference(): string {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `ORG-${stamp}-${rand}`;
}

export type OrganisationServiceDeps = {
  organisations: OrganisationRepository;
  memberships: OrganisationMembershipRepository;
  authorizer: Authorizer;
  membershipProjection?: MembershipProjection;
  goLiveSideEffects?: OrganisationGoLiveSideEffectsPort;
  /** Stripe billing when STRIPE_ENABLED; omit for no-op local/dev. */
  billing?: OrganisationBillingPort;
  /** When false (auth0-openfga), never auto-create the stub demo tenant. */
  allowStubOrganisationAutoProvision?: boolean;
  /** Optional — Compose Mail to org members. */
  composeMailEmail?: OrganisationComposeMailEmailPort;
  usersLookup?: OrganisationUsersLookupPort;
  /**
   * Optional: signs a fresh logo URL for Compose Mail (L32). Without it the
   * stored logoSrc is used, minus any expiring signed URL.
   */
  resolveEmailBranding?: (organizationId: string) => Promise<EmailBranding>;
};

export type OrganisationService = ReturnType<typeof createOrganisationService>;

export function createOrganisationService(deps: OrganisationServiceDeps) {
  const { organisations, memberships, authorizer } = deps;
  const membershipProjection = deps.membershipProjection;
  const goLiveSideEffects =
    deps.goLiveSideEffects ?? new NoOpOrganisationGoLiveSideEffectsAdapter();
  const billing = deps.billing;
  const composeMailEmail = deps.composeMailEmail;
  const usersLookup = deps.usersLookup;
  const allowStubOrganisationAutoProvision =
    deps.allowStubOrganisationAutoProvision === true;

  function requireBilling(): OrganisationBillingPort {
    if (!billing) {
      throw new ValidationAppError("Stripe billing is not configured");
    }
    return billing;
  }

  async function assertAllowed(
    identity: SecurityIdentity,
    action: "read" | "create" | "manage",
    organizationId?: string
  ): Promise<void> {
    const allowed = await authorizer.allow({
      identity,
      action,
      resourceType: ORGANISATION_RESOURCE,
      organizationId: organizationId ?? identity.organizationId,
    });
    if (!allowed) {
      throw new ForbiddenError(
        "User does not have permission to access organisations"
      );
    }
  }

  async function assertMember(
    userId: string,
    organizationId: string
  ): Promise<void> {
    const membership = await memberships.findByUserAndOrg(
      userId,
      organizationId
    );
    if (!membership) {
      throw new ForbiddenError("You are not a member of this organisation");
    }
    if (membership.accessStatus === "Blocked") {
      throw new ForbiddenError(
        "Your access to this organisation has been blocked"
      );
    }
    if (isMembershipAccessExpired(membership.accessExpiresAt)) {
      throw new ForbiddenError(
        "Your access period for this organisation has ended"
      );
    }
  }

  async function assertSuperAdmin(
    userId: string,
    organizationId: string
  ): Promise<void> {
    const membership = await memberships.findByUserAndOrg(
      userId,
      organizationId
    );
    if (!membership || membership.role !== "Super Admin") {
      throw new ForbiddenError(
        "Only a Super Admin can perform this organisation action"
      );
    }
  }

  return {
    async create(
      identity: SecurityIdentity | null | undefined,
      input: CreateOrganisationInput
    ): Promise<CreateOrganisationResult> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      await assertAllowed(authed, "create");

      const createdOn = new Date();
      const organisation = await organisations.create({
        reference: nextReference(),
        data: input,
        createdBy: subjectId,
        createdOn,
      });

      const membership = await memberships.create({
        organizationId: organisation.id,
        userId: subjectId,
        role: "Super Admin",
        jobTitle: "",
        createdOn,
      });

      if (membershipProjection) {
        await membershipProjection.onMembershipCreated({
          userId: subjectId,
          organizationId: organisation.id,
          role: "Super Admin",
        });
      }

      // N-09: provision the org's file bucket up-front (best-effort).
      try {
        await goLiveSideEffects.ensureFileStorage?.({
          organizationId: organisation.id,
        });
      } catch {
        // Adapters log; never fail org creation on storage provisioning.
      }
      // N-09: link the Auth0 Organization (best-effort, when configured).
      try {
        await goLiveSideEffects.ensureAuth0Organisation?.({
          organizationId: organisation.id,
        });
      } catch {
        // Adapters log; never fail org creation on Auth0 provisioning.
      }

      await organisations.incrementSuperUserUsed(organisation.id, 1);
      const refreshed = await organisations.findById(organisation.id);

      return {
        organisation: refreshed ?? organisation,
        membership,
      };
    },

    async goLive(
      identity: SecurityIdentity | null | undefined,
      organizationId: string,
      input: GoLiveOrganisationInput
    ): Promise<GoLiveOrganisationResult> {
      const { identity: authed, subjectId } = requireIdentity(identity);

      if (!authed.organizationId || authed.organizationId !== organizationId) {
        throw new ForbiddenError(
          "You don't have permission to go live for this organisation."
        );
      }

      await assertAllowed(authed, "manage", organizationId);
      await assertSuperAdmin(subjectId, organizationId);

      const existing = await organisations.findById(organizationId);
      if (!existing) {
        throw new NotFoundError("Organisation not found");
      }
      if (existing.isCustomer) {
        // Resumable Card Go Live: a previous attempt may have activated the
        // org (applyGoLive commits first) and then failed at Stripe Checkout
        // (e.g. bad price ids). Let the Super Admin retry Checkout instead
        // of dead-ending on "already has an iMS setup".
        const canResumeCardCheckout =
          input.paymentType === "Card" &&
          !existing.paymentSystem.stripeSubscriptionId &&
          (existing.paymentSystem.status === "Trial" ||
            existing.paymentSystem.type === "Card");
        if (canResumeCardCheckout) {
          if (existing.paymentSystem.type !== "Card") {
            await organisations.updatePaymentSystem(organizationId, {
              type: "Card",
            });
          }
          const paymentSession =
            await goLiveSideEffects.createCardCheckoutSession({
              organizationId,
              actorId: subjectId,
            });
          const organisation =
            (await organisations.findById(organizationId)) ?? existing;
          return { organisation, paymentSession };
        }
        throw new ConflictError(
          "This organisation already has an iMS setup. If card payment is still pending, use Organisation → Licenses → Card payment."
        );
      }
      if (input.superUser < existing.licences.superUser.used) {
        throw new ValidationAppError(
          "Super Admin licence allocation cannot be below seats already used."
        );
      }

      const systemStart = new Date();
      const systemEnd = new Date(systemStart.getTime() + 86400000 * 365);
      const paymentStatus =
        input.paymentType === "Monthly invoice" ? "Subscribed" : "Trial";

      const activated = await organisations.applyGoLive({
        id: organizationId,
        data: input,
        paymentStatus,
        systemStart,
        systemEnd,
      });
      if (!activated) {
        throw new ConflictError(
          "This organisation already has an iMS setup. If card payment is still pending, use Organisation → Licenses → Card payment."
        );
      }

      // N-09: ensure the org's file bucket exists (idempotent, best-effort).
      try {
        await goLiveSideEffects.ensureFileStorage?.({ organizationId });
      } catch {
        // Adapters log; never fail Go Live on storage provisioning.
      }
      // N-09: ensure the Auth0 Organization link (idempotent, best-effort).
      try {
        await goLiveSideEffects.ensureAuth0Organisation?.({ organizationId });
      } catch {
        // Adapters log; never fail Go Live on Auth0 provisioning.
      }

      const toolkitNames = input.complianceTools ?? [];
      try {
        await goLiveSideEffects.provisionComplianceToolkits({
          organizationId,
          actorId: subjectId,
          identity: authed,
          toolkitNames,
        });
      } catch {
        // Best-effort: org is already customer; toolkits can be provisioned later.
      }

      let paymentSession: { url: string } | null = null;
      if (input.paymentType === "Card") {
        // When Stripe is wired, surface Checkout failures (do not swallow).
        // NoOp adapter returns null without throwing.
        paymentSession = await goLiveSideEffects.createCardCheckoutSession({
          organizationId,
          actorId: subjectId,
        });
      }

      try {
        await goLiveSideEffects.notifyGoLive({
          organizationId,
          actorId: subjectId,
          actorEmail: authed.email,
          paymentType: input.paymentType,
          licences: {
            superUser: input.superUser,
            users: input.users,
            groups: input.groups,
            complianceTools: toolkitNames,
          },
        });
      } catch {
        // Best-effort notifications.
      }

      const organisation =
        (await organisations.findById(organizationId)) ?? activated;

      return { organisation, paymentSession };
    },

    async getCurrent(
      identity: SecurityIdentity | null | undefined
    ): Promise<OrganisationProfile> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      if (!authed.organizationId) {
        throw new ForbiddenError("Organisation context is required");
      }
      await assertAllowed(authed, "read", authed.organizationId);

      let organisation = await organisations.findById(authed.organizationId);

      // Dev stub tenant only: auto-provision when seed:demo has not been run yet.
      if (
        allowStubOrganisationAutoProvision &&
        !organisation &&
        authed.organizationId === DEV_STUB_ORGANIZATION_ID
      ) {
        organisation = await organisations.upsertDemoOrganisation({
          id: DEV_STUB_ORGANIZATION_ID,
          reference: "ORG-DEV-001",
          createdBy: "dev-stub-bootstrap",
          createdOn: new Date("2024-01-01T00:00:00.000Z"),
        });
        const existingMembership = await memberships.findByUserAndOrg(
          subjectId,
          organisation.id
        );
        if (!existingMembership) {
          await memberships.create({
            organizationId: organisation.id,
            userId: subjectId,
            role: "Super Admin",
            jobTitle: "Platform operator",
            createdOn: new Date("2024-01-01T00:00:00.000Z"),
          });
          if (membershipProjection) {
            await membershipProjection.onMembershipCreated({
              userId: subjectId,
              organizationId: organisation.id,
              role: "Super Admin",
            });
          }
        }
      }

      if (!organisation) {
        throw new NotFoundError("Organisation not found");
      }

      const membership = await memberships.findByUserAndOrg(
        subjectId,
        organisation.id
      );

      return { ...organisation, membership };
    },

    async getById(
      identity: SecurityIdentity | null | undefined,
      id: string
    ): Promise<OrganisationProfile> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      await assertAllowed(authed, "read", id);
      await assertMember(subjectId, id);

      const organisation = await organisations.findById(id);
      if (!organisation) {
        throw new NotFoundError("Organisation not found");
      }

      const membership = await memberships.findByUserAndOrg(subjectId, id);
      return { ...organisation, membership };
    },

    /**
     * Ensure Auth0 Organization is linked so the navbar switcher can
     * acquire an org-scoped token. Best-effort create/link via Management API.
     */
    async ensureAuth0Link(
      identity: SecurityIdentity | null | undefined,
      organizationId: string
    ): Promise<OrganisationProfile> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      await assertAllowed(authed, "manage", organizationId);
      await assertMember(subjectId, organizationId);

      const existing = await organisations.findById(organizationId);
      if (!existing) {
        throw new NotFoundError("Organisation not found");
      }
      if (existing.auth0OrganizationId?.trim()) {
        const membership = await memberships.findByUserAndOrg(
          subjectId,
          organizationId
        );
        return { ...existing, membership };
      }

      try {
        await goLiveSideEffects.ensureAuth0Organisation?.({
          organizationId,
          failSoft: false,
          auth0UserId: subjectId,
        });
      } catch (error) {
        const detail =
          error instanceof Error ? error.message : String(error);
        throw new ValidationAppError(
          `Could not link an Auth0 Organisation for this tenant. ${detail}`
        );
      }
      const linked = await organisations.findById(organizationId);
      if (!linked?.auth0OrganizationId?.trim()) {
        throw new ValidationAppError(
          "Could not link an Auth0 Organisation for this tenant. Configure AUTH0_MGMT_CLIENT_ID and AUTH0_MGMT_CLIENT_SECRET on an M2M app authorized for the Auth0 Management API, then restart the backend and retry."
        );
      }
      const membership = await memberships.findByUserAndOrg(
        subjectId,
        organizationId
      );
      return { ...linked, membership };
    },

    async listMine(
      identity: SecurityIdentity | null | undefined
    ): Promise<MyOrganisation[]> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      // AuthN-only bootstrap: Mongo memberships scope the result. Do not
      // OpenFGA-check identity.organizationId / x-org-id here — a stale
      // tenant or empty self-hosted store would 403 the post-login gate.
      await assertAllowed(authed, "read", "");

      // Oldest membership first, so "first joined" is the fallback default.
      const options = await memberships.listLoginOptionsForUser(subjectId);
      const found = await organisations.findByIds(
        options.map((option) => option.organizationId)
      );
      const byId = new Map(found.map((org) => [org.id, org]));
      const ordered = options
        .map((option) => ({ option, org: byId.get(option.organizationId) }))
        .filter(
          (row): row is { option: (typeof options)[number]; org: Organisation } =>
            row.org !== undefined &&
            (!row.org.status || row.org.status === "Running")
        );
      const defaultId =
        ordered.find((row) => row.option.isDefault)?.org.id ??
        ordered[0]?.org.id;
      return ordered.map(({ org }) => ({ ...org, isDefault: org.id === defaultId }));
    },

    /** Choose which organisation opens after login. */
    async setDefault(
      identity: SecurityIdentity | null | undefined,
      organizationId: string
    ): Promise<{ organizationId: string }> {
      const { subjectId } = requireIdentity(identity);
      await assertMember(subjectId, organizationId);
      await memberships.setDefaultForUser(subjectId, organizationId);
      return { organizationId };
    },

    /**
     * Allocation step of a licence request: apply seats/toolkits
     * immediately; upgrade Stripe subscription when present.
     * The licence-requests module owns the record (LR- ref), the
     * auto-approve status flow, and the emails around this call.
     */
    async requestLicence(
      identity: SecurityIdentity | null | undefined,
      input: RequestOrganisationLicenceInput
    ): Promise<OrganisationProfile> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      if (!authed.organizationId) {
        throw new ForbiddenError("Organisation context is required");
      }
      await assertAllowed(authed, "manage", authed.organizationId);
      await assertMember(subjectId, authed.organizationId);

      const hasSeats =
        (input.superUser ?? 0) > 0 ||
        (input.users ?? 0) > 0 ||
        (input.groups ?? 0) > 0;
      const hasTools = (input.complianceTools?.length ?? 0) > 0;
      const hasModules = (input.additionalModules?.length ?? 0) > 0;
      if (!hasSeats && !hasTools && !hasModules) {
        throw new ValidationAppError(
          "Request at least one licence seat, toolkit, or module"
        );
      }

      const existing = await organisations.findById(authed.organizationId);
      if (!existing) {
        throw new NotFoundError("Organisation not found");
      }

      const delta = {
        superUser: input.superUser ?? 0,
        users: input.users ?? 0,
        groups: input.groups ?? 0,
        complianceTools: input.complianceTools ?? [],
        additionalModules: input.additionalModules ?? [],
      };

      const updated = await organisations.applyLicenceRequest(
        authed.organizationId,
        delta
      );
      if (!updated) {
        throw new NotFoundError("Organisation not found");
      }

      const subscriptionId = existing.paymentSystem.stripeSubscriptionId;
      if (subscriptionId && billing) {
        // Billing errors are mapped to ValidationAppError inside upgradeSubscription
        // so licence request never surfaces as an opaque 500 after seats are applied.
        await billing.upgradeSubscription(subscriptionId, delta);
      }

      const membership = await memberships.findByUserAndOrg(
        subjectId,
        updated.id
      );
      return { ...updated, membership };
    },

    /**
     * SME licence Stripe Checkout (STRIPE_SME_PRICE catalog Price).
     */
    async createSmeLicenceCheckoutSession(
      identity: SecurityIdentity | null | undefined,
      organizationId: string
    ): Promise<{ url: string }> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      if (!authed.organizationId || authed.organizationId !== organizationId) {
        throw new ForbiddenError(
          "You don't have permission to purchase an SME licence for this organisation."
        );
      }
      await assertAllowed(authed, "manage", organizationId);
      await assertMember(subjectId, organizationId);

      const org = await organisations.findById(organizationId);
      if (!org) {
        throw new NotFoundError("Organisation not found");
      }
      if (!org.isCustomer) {
        throw new ValidationAppError(
          "Organisation must complete Go Live before purchasing an SME licence."
        );
      }

      const payments = requireBilling();
      const session = await payments.createSmeLicenceCheckoutSession({
        organizationId,
      });
      return { url: session.url };
    },

    /**
     * Confirm SME Checkout after Stripe redirect (allocates module without waiting for webhook).
     */
    async confirmSmeLicenceCheckoutSession(
      identity: SecurityIdentity | null | undefined,
      organizationId: string,
      sessionId?: string
    ) {
      const { identity: authed, subjectId } = requireIdentity(identity);
      if (!authed.organizationId || authed.organizationId !== organizationId) {
        throw new ForbiddenError(
          "You don't have permission to confirm an SME licence for this organisation."
        );
      }
      await assertAllowed(authed, "manage", organizationId);
      await assertMember(subjectId, organizationId);

      const org = await organisations.findById(organizationId);
      if (!org) {
        throw new NotFoundError("Organisation not found");
      }

      const payments = requireBilling();
      await payments.confirmSmeLicenceCheckoutSession({
        organizationId,
        sessionId,
      });

      const updated = await organisations.findById(organizationId);
      if (!updated) {
        throw new NotFoundError("Organisation not found");
      }
      const membership = await memberships.findByUserAndOrg(
        subjectId,
        organizationId
      );
      return { ...updated, membership };
    },

    /**
     * Post–Go Live Card checkout when the org has no Stripe subscription yet.
     */
    async createCardPaymentSession(
      identity: SecurityIdentity | null | undefined,
      organizationId: string
    ): Promise<{ url: string }> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      if (!authed.organizationId || authed.organizationId !== organizationId) {
        throw new ForbiddenError(
          "You don't have permission to pay for this organisation."
        );
      }
      await assertAllowed(authed, "manage", organizationId);
      await assertMember(subjectId, organizationId);

      const org = await organisations.findById(organizationId);
      if (!org) {
        throw new NotFoundError("Organisation not found");
      }
      if (!org.isCustomer) {
        throw new ValidationAppError(
          "Organisation must complete Go Live before card payment."
        );
      }
      if (org.paymentSystem.stripeSubscriptionId) {
        throw new ConflictError(
          "Organisation already has a Stripe subscription. Use Manage billing or contact support."
        );
      }

      await organisations.updatePaymentSystem(organizationId, { type: "Card" });

      const payments = requireBilling();
      const session = await payments.createCheckoutSessionForOrg({
        organizationId,
        licences: {
          groups: org.licences.groups.allocated,
          users: org.licences.users.allocated,
          superUser: org.licences.superUser.allocated,
          complianceTools: org.licences.complianceTools,
          additionalModules: org.licences.additionalModules,
          includeToolkitsAndModules: org.paymentSystem.status === "Trial",
        },
      });
      return { url: session.url };
    },

    /**
     * Stripe Customer Billing Portal when the org has a Stripe customer id.
     */
    async createBillingPortalSession(
      identity: SecurityIdentity | null | undefined,
      organizationId: string
    ): Promise<{ url: string }> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      if (!authed.organizationId || authed.organizationId !== organizationId) {
        throw new ForbiddenError(
          "You don't have permission to manage billing for this organisation."
        );
      }
      await assertAllowed(authed, "manage", organizationId);
      await assertMember(subjectId, organizationId);

      const org = await organisations.findById(organizationId);
      if (!org) {
        throw new NotFoundError("Organisation not found");
      }
      if (!org.isCustomer) {
        throw new ValidationAppError(
          "Organisation must complete Go Live before managing billing."
        );
      }
      if (!org.paymentSystem.stripeCustomerId) {
        throw new ValidationAppError(
          "Organisation does not have a Stripe customer id."
        );
      }

      return requireBilling().createBillingPortalSession(organizationId);
    },

    async updateProfile(
      identity: SecurityIdentity | null | undefined,
      input: UpdateOrganisationProfileInput
    ): Promise<OrganisationProfile> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      if (!authed.organizationId) {
        throw new ForbiddenError("Organisation context is required");
      }
      await assertAllowed(authed, "manage", authed.organizationId);
      await assertSuperAdmin(subjectId, authed.organizationId);

      const updated = await organisations.updateProfile(
        authed.organizationId,
        input
      );
      if (!updated) {
        throw new NotFoundError("Organisation not found");
      }

      const membership = await memberships.findByUserAndOrg(
        subjectId,
        updated.id
      );
      return { ...updated, membership };
    },

    async updateLogo(
      identity: SecurityIdentity | null | undefined,
      input: UpdateOrganisationLogoInput
    ): Promise<OrganisationProfile> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      if (!authed.organizationId) {
        throw new ForbiddenError("Organisation context is required");
      }
      await assertAllowed(authed, "manage", authed.organizationId);
      await assertMember(subjectId, authed.organizationId);

      const updated = await organisations.updateLogo(
        authed.organizationId,
        // L32: never persist an expiring signed URL; logoStorage re-signs.
        durableLogoSrc(input.logoSrc),
        input.logoStorage ?? null
      );
      if (!updated) {
        throw new NotFoundError("Organisation not found");
      }

      const membership = await memberships.findByUserAndOrg(
        subjectId,
        updated.id
      );
      return { ...updated, membership };
    },

    async updateEmailBranding(
      identity: SecurityIdentity | null | undefined,
      input: UpdateOrganisationEmailBrandingInput
    ): Promise<OrganisationProfile> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      if (!authed.organizationId) {
        throw new ForbiddenError("Organisation context is required");
      }
      await assertAllowed(authed, "manage", authed.organizationId);
      await assertMember(subjectId, authed.organizationId);

      const updated = await organisations.updateEmailBranding(
        authed.organizationId,
        {
          enabled: input.enabled,
          themeId: input.themeId ?? null,
          colors: input.colors ?? null,
        }
      );
      if (!updated) {
        throw new NotFoundError("Organisation not found");
      }

      const membership = await memberships.findByUserAndOrg(
        subjectId,
        updated.id
      );
      return { ...updated, membership };
    },

    async previewEmailBranding(
      identity: SecurityIdentity | null | undefined,
      input: PreviewOrganisationEmailBrandingInput
    ): Promise<EmailBrandingPreviewResult> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      if (!authed.organizationId) {
        throw new ForbiddenError("Organisation context is required");
      }
      await assertAllowed(authed, "manage", authed.organizationId);
      await assertMember(subjectId, authed.organizationId);
      const org = await organisations.findById(authed.organizationId);
      if (!org) {
        throw new NotFoundError("Organisation not found");
      }

      const branding = input.enabled
        ? resolveOrganisationEmailBranding({
            name: org.name,
            logoSrc: input.logoUrl?.trim() || durableLogoSrc(org.logoSrc),
            emailBranding: {
              enabled: true,
              themeId: input.themeId ?? "custom",
              colors: input.colors ?? null,
            },
          })
        : DEFAULT_IMS_EMAIL_BRANDING;

      const sampleExpires = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
      let rendered;
      if (input.templateId === "invitation") {
        rendered = renderEmail(
          "invitation",
          {
            inviterName: "Sam Admin",
            organisationName: org.name,
            role: "User",
            acceptUrl: "https://app.example.com/invitations/accept?token=preview",
            expiresAt: sampleExpires,
          },
          { branding }
        );
      } else if (input.templateId === "document-shared") {
        rendered = renderEmail(
          "document-shared",
          {
            documentName: "Information Security Policy.pdf",
            message: "Please review the updated policy.",
            viewUrl: "https://app.example.com/documents/preview",
          },
          { branding }
        );
      } else {
        rendered = renderEmail(
          "campaign-wrap",
          {
            subject: "Quarterly update from " + org.name,
            bodyHtml: `<p>Dear Customer,</p><p>This is a preview of how your campaign emails will look with the selected branding.</p><p>Kind regards,<br/>${org.name}</p>`,
          },
          { branding }
        );
      }

      return {
        templateId: input.templateId,
        subject: rendered.subject,
        html: rendered.html,
      };
    },

    async updateIncidentResolutionTargets(
      identity: SecurityIdentity | null | undefined,
      input: UpdateIncidentResolutionTargetsInput
    ): Promise<OrganisationProfile> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      if (!authed.organizationId) {
        throw new ForbiddenError("Organisation context is required");
      }
      await assertAllowed(authed, "manage", authed.organizationId);
      await assertMember(subjectId, authed.organizationId);

      const updated = await organisations.updateIncidentResolutionTargets(
        authed.organizationId,
        input.incidentResolutionTargets
      );
      if (!updated) {
        throw new NotFoundError("Organisation not found");
      }

      const membership = await memberships.findByUserAndOrg(
        subjectId,
        updated.id
      );
      return { ...updated, membership };
    },

    async updateDocumentReviewReminders(
      identity: SecurityIdentity | null | undefined,
      input: UpdateDocumentReviewRemindersInput
    ): Promise<OrganisationProfile> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      if (!authed.organizationId) {
        throw new ForbiddenError("Organisation context is required");
      }
      await assertAllowed(authed, "manage", authed.organizationId);
      await assertMember(subjectId, authed.organizationId);

      const updated = await organisations.updateDocumentReviewReminders(
        authed.organizationId,
        input.documentReviewReminderOffsets
      );
      if (!updated) {
        throw new NotFoundError("Organisation not found");
      }

      const membership = await memberships.findByUserAndOrg(
        subjectId,
        updated.id
      );
      return { ...updated, membership };
    },

    async ensureNotDuplicateMembership(
      userId: string,
      organizationId: string
    ): Promise<void> {
      const existing = await memberships.findByUserAndOrg(
        userId,
        organizationId
      );
      if (existing) {
        throw new ConflictError(
          "User is already a member of the organisation."
        );
      }
    },

    /**
     * Compose and send an email to selected organisation members.
     * Recipients must be current members; each gets an individual send.
     */
    async composeMail(
      identity: SecurityIdentity | null | undefined,
      input: ComposeOrganisationMailInput
    ): Promise<ComposeOrganisationMailResult> {
      const { identity: authed, subjectId } = requireIdentity(identity);
      if (!authed.organizationId) {
        throw new ForbiddenError("Organisation context is required");
      }
      await assertAllowed(authed, "manage", authed.organizationId);
      await assertMember(subjectId, authed.organizationId);

      if (!composeMailEmail || !usersLookup) {
        throw new ValidationAppError("Organisation email is not configured");
      }

      const uniqueRecipientIds = [
        ...new Set(input.recipientUserIds.map((id) => id.trim()).filter(Boolean)),
      ];
      if (uniqueRecipientIds.length === 0) {
        throw new ValidationAppError("Select at least one recipient");
      }

      const orgMemberships = await memberships.listByOrganization(
        authed.organizationId
      );
      const memberIds = new Set(orgMemberships.map((m) => m.userId));
      const invalid = uniqueRecipientIds.filter((id) => !memberIds.has(id));
      if (invalid.length > 0) {
        throw new ValidationAppError(
          "One or more recipients are not members of this organisation"
        );
      }

      const identities = await usersLookup.findIdentitySummariesByIds(
        uniqueRecipientIds
      );
      const recipients = identities.filter((user) => user.email.trim());
      if (recipients.length === 0) {
        throw new ValidationAppError(
          "Selected members do not have email addresses"
        );
      }

      const org = await organisations.findById(authed.organizationId);
      if (!org) {
        throw new NotFoundError("Organisation not found");
      }

      const branding = deps.resolveEmailBranding
        ? await deps.resolveEmailBranding(org.id)
        : resolveOrganisationEmailBranding({
            name: org.name,
            logoSrc: durableLogoSrc(org.logoSrc),
            emailBranding: org.emailBranding,
          });
      const bodyHtml = `<p style="margin:0;font-size:15px;line-height:1.65;color:#334155;">${nl2br(
        escapeHtml(input.body)
      )}</p>`;
      const rendered = renderEmail(
        "campaign-wrap",
        {
          subject: input.subject,
          bodyHtml,
        },
        { branding }
      );

      const attachments = (input.attachments ?? []).map((file) => ({
        filename: file.filename,
        contentBase64: file.contentBase64,
        type: file.type,
        disposition: "attachment" as const,
      }));

      const correlationId = `org-compose-mail-${authed.organizationId}-${Date.now()}`;
      let emailed = false;
      for (const recipient of recipients) {
        const result = await composeMailEmail.sendBulk({
          to: recipient.email,
          subject: input.subject,
          html: rendered.html,
          text: rendered.text,
          category: "bulk",
          organizationId: authed.organizationId,
          correlationId,
          dedupeKey: `${correlationId}:${recipient.id}`.slice(0, 128),
          ...(attachments.length > 0 ? { attachments } : {}),
        });
        if (result.mode !== "disabled") {
          emailed = true;
        }
      }

      return {
        accepted: true,
        recipientCount: recipients.length,
        emailed,
      };
    },
  };
}
