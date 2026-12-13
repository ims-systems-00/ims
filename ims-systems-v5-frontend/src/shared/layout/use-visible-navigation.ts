import { useMemo } from "react";
import {
  buildNavigationSections,
  filterNavigationSections,
  type NavSection,
  type NavigationLicenceFilter,
} from "@/shared/navigation";
import { useCurrentOrganisationQuery } from "@/modules/organisation/hooks/use-organisations";
import {
  permissionAllowed,
  useSecurityCapabilitiesQuery,
} from "@/modules/security/hooks/use-security-capabilities";
import { loadPublicEnv } from "@/shared/lib/env";

/** Navigation the signed-in user may open (licences + permissions). */
export function useVisibleNavigation(): NavSection[] {
  const provider = loadPublicEnv().VITE_SECURITY_PROVIDER;
  const permissions = useSecurityCapabilitiesQuery().data?.permissions;

  // Licence-gated nav (V4 parity): Auth0 mode shows only licensed
  // toolkits / CRM from the org profile; dev-stub keeps the full catalogue.
  const orgQuery = useCurrentOrganisationQuery(provider === "auth0-openfga");
  const licenceFilter = useMemo<NavigationLicenceFilter>(() => {
    if (provider !== "auth0-openfga") {
      return { licensedToolkits: null, crmLicensed: null };
    }
    if (!orgQuery.data) {
      return { licensedToolkits: [], crmLicensed: false };
    }
    return {
      licensedToolkits: orgQuery.data.licences.complianceTools ?? [],
      crmLicensed: (orgQuery.data.licences.additionalModules ?? []).includes("CRM"),
    };
  }, [provider, orgQuery.data]);

  // Always show Partnership. The dashboard is org-scoped: partners see
  // their referrals; non-partners get the apply CTA for this org.
  return useMemo(
    () =>
      filterNavigationSections(buildNavigationSections(licenceFilter), (permission) =>
        permissionAllowed(permission, permissions, provider)
      ),
    [permissions, provider, licenceFilter]
  );
}
