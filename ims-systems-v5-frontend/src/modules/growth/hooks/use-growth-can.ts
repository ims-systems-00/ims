import {
  permissionAllowed,
  useSecurityCapabilitiesQuery,
} from "@/modules/security/hooks/use-security-capabilities";
import { loadPublicEnv } from "@/shared/lib/env";

/** Permission check for Growth screens (same rule as the rest of the app). */
export function useGrowthCan() {
  const caps = useSecurityCapabilitiesQuery();
  const provider = loadPublicEnv().VITE_SECURITY_PROVIDER;
  return (p: string) => permissionAllowed(p, caps.data?.permissions, provider);
}
