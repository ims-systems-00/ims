import {
  permissionAllowed,
  useSecurityCapabilitiesQuery,
} from "@/modules/security/hooks/use-security-capabilities";
import { loadPublicEnv } from "@/shared/lib/env";
import {
  CERTIFICATE_AREAS,
  CERTIFICATE_AREA_META,
  type CertificateArea,
} from "../lib/certificates";

/** Areas this user may save certificates to. */
export function useCertificateAreas(): CertificateArea[] {
  const permissions = useSecurityCapabilitiesQuery().data?.permissions;
  const provider = loadPublicEnv().VITE_SECURITY_PROVIDER;
  return CERTIFICATE_AREAS.filter((area) =>
    permissionAllowed(CERTIFICATE_AREA_META[area].permission, permissions, provider)
  );
}
