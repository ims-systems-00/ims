import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { durableLogoSrc } from "../lib/logo-url";
import { useAuthClient } from "@/security";
import { setActiveOrganisationContext } from "@/shared/lib/active-organisation";
import {
  composeOrganisationMail,
  confirmSmeLicenceCheckoutSession,
  createBillingPortalSession,
  createCardPaymentSession,
  createSmeLicenceCheckoutSession,
  createOrganisation,
  getCurrentOrganisation,
  goLiveOrganisation,
  listLicenceRequests,
  listMyOrganisations,
  setDefaultOrganisation,
  requestOrganisationLicence,
  updateDocumentReviewReminders,
  updateIncidentResolutionTargets,
  updateOrganisationEmailBranding,
  updateOrganisationLogo,
  updateOrganisationProfile,
} from "../api/organisations";
import type {
  ComposeOrganisationMailInput,
  CreateOrganisationInput,
  DocumentReviewReminderOffset,
  GoLiveOrganisationInput,
  IncidentResolutionTargets,
  Organisation,
  RequestOrganisationLicenceInput,
  UpdateOrganisationEmailBrandingInput,
  UpdateOrganisationProfileInput,
} from "../types";
import { useFileViewUrlQuery } from "@/modules/files/hooks/use-files";

export const organisationKeys = {
  all: ["organisations"] as const,
  current: () => [...organisationKeys.all, "current"] as const,
  mine: () => [...organisationKeys.all, "mine"] as const,
  licenceRequests: () => [...organisationKeys.all, "licence-requests"] as const,
};

export function useCurrentOrganisationQuery(enabled = true) {
  return useQuery({
    queryKey: organisationKeys.current(),
    queryFn: getCurrentOrganisation,
    enabled,
  });
}

/** Remember an organisation as the one to open after login. */
export function useSetDefaultOrganisationMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (organizationId: string) =>
      setDefaultOrganisation(organizationId),
    onSuccess: ({ organizationId }) => {
      queryClient.setQueryData<Organisation[]>(organisationKeys.mine(), (rows) =>
        rows?.map((org) => ({ ...org, isDefault: org.id === organizationId }))
      );
    },
  });
}

export function useMyOrganisationsQuery(enabled = true) {
  return useQuery({
    queryKey: organisationKeys.mine(),
    queryFn: listMyOrganisations,
    enabled,
    // Always re-check after login/register so a previous account's orgs
    // cannot leak into the membership gate / onboard flow.
    staleTime: 0,
    refetchOnMount: "always",
  });
}

export function useCreateOrganisationMutation() {
  const queryClient = useQueryClient();
  const authClient = useAuthClient();
  return useMutation({
    mutationFn: (body: CreateOrganisationInput) => createOrganisation(body),
    onSuccess: async (result) => {
      // Prefer switchOrganisation so Auth0 mode only persists after token success
      // when an Auth0 Organization id is already linked.
      try {
        await authClient.switchOrganisation({
          organizationId: result.organisation.id,
          auth0OrganizationId: result.organisation.auth0OrganizationId,
        });
      } catch {
        // Unlinked Auth0 org: still bind IMS id for local x-org-id (stub / pre-link).
        setActiveOrganisationContext({
          organizationId: result.organisation.id,
          auth0OrganizationId: result.organisation.auth0OrganizationId,
        });
      }
      await queryClient.invalidateQueries({ queryKey: organisationKeys.all });
    },
  });
}

export function useGoLiveOrganisationMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      organizationId: string;
      body: GoLiveOrganisationInput;
    }) => goLiveOrganisation(input.organizationId, input.body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: organisationKeys.all });
    },
    onError: async () => {
      // Go Live commits isCustomer before Stripe Checkout; refresh so a
      // failed Checkout shows the (resumable) already-live state.
      await queryClient.invalidateQueries({ queryKey: organisationKeys.all });
    },
  });
}

export function useRequestOrganisationLicenceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RequestOrganisationLicenceInput) =>
      requestOrganisationLicence(body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: organisationKeys.all });
    },
  });
}

export function useLicenceRequestsQuery(enabled = true) {
  return useQuery({
    queryKey: organisationKeys.licenceRequests(),
    queryFn: () => listLicenceRequests(1, 10),
    enabled,
  });
}

export function useCardPaymentSessionMutation() {
  return useMutation({
    mutationFn: (organizationId: string) =>
      createCardPaymentSession(organizationId),
  });
}

export function useSmeLicenceCheckoutMutation() {
  return useMutation({
    mutationFn: (organizationId: string) =>
      createSmeLicenceCheckoutSession(organizationId),
  });
}

export function useConfirmSmeLicenceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { organizationId: string; sessionId?: string }) =>
      confirmSmeLicenceCheckoutSession(input.organizationId, input.sessionId),
    onSuccess: (organisation) => {
      queryClient.setQueryData(organisationKeys.current(), organisation);
      void queryClient.invalidateQueries({
        queryKey: organisationKeys.current(),
      });
    },
  });
}

export function useBillingPortalSessionMutation() {
  return useMutation({
    mutationFn: (organizationId: string) =>
      createBillingPortalSession(organizationId),
  });
}

/**
 * Display URL for an organisation logo: a fresh File Handler view URL when
 * bucket/key are known, otherwise the stored `logoSrc` (never an expiring
 * signed one, L32). `refresh` signs a new URL, e.g. after an image error.
 */
export function useOrganisationLogo(
  organisation:
    | Pick<Organisation, "logoSrc" | "logoStorage">
    | null
    | undefined
): { url: string | null; refresh: (() => void) | undefined } {
  const storage = organisation?.logoStorage ?? null;
  const view = useFileViewUrlQuery(
    storage
      ? {
          Bucket: storage.bucket,
          Key: storage.key,
          key: storage.key,
          Name: storage.fileName ?? "logo",
        }
      : null,
    Boolean(storage)
  );
  const refetch = view.refetch;
  const refresh = useCallback(() => {
    void refetch();
  }, [refetch]);
  return {
    url: view.data?.url ?? durableLogoSrc(organisation?.logoSrc),
    refresh: storage ? refresh : undefined,
  };
}

export function useOrganisationLogoUrl(
  organisation:
    | Pick<Organisation, "logoSrc" | "logoStorage">
    | null
    | undefined
): string | null {
  return useOrganisationLogo(organisation).url;
}

export function useUpdateOrganisationProfileMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateOrganisationProfileInput) =>
      updateOrganisationProfile(body),
    onSuccess: async (organisation) => {
      queryClient.setQueryData(organisationKeys.current(), organisation);
      await queryClient.invalidateQueries({ queryKey: organisationKeys.all });
    },
  });
}

export function useUpdateOrganisationLogoMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Parameters<typeof updateOrganisationLogo>[0]) =>
      updateOrganisationLogo(body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: organisationKeys.all });
    },
  });
}

export function useUpdateOrganisationEmailBrandingMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateOrganisationEmailBrandingInput) =>
      updateOrganisationEmailBranding(body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: organisationKeys.all });
    },
  });
}

export function useUpdateIncidentResolutionTargetsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (targets: IncidentResolutionTargets) =>
      updateIncidentResolutionTargets(targets),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: organisationKeys.all });
    },
  });
}

export function useUpdateDocumentReviewRemindersMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (offsets: DocumentReviewReminderOffset[]) =>
      updateDocumentReviewReminders(offsets),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: organisationKeys.all });
    },
  });
}

export function useComposeOrganisationMailMutation() {
  return useMutation({
    mutationFn: (body: ComposeOrganisationMailInput) =>
      composeOrganisationMail(body),
  });
}
