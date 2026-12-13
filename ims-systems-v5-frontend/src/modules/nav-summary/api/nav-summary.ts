import { apiRequest } from "@/shared/lib/http";
import type { NavSummary } from "../types";

export function getNavSummary(modules?: readonly string[]): Promise<NavSummary> {
  const query = modules ? `?modules=${modules.map(encodeURIComponent).join(",")}` : "";
  return apiRequest<NavSummary>(`/nav-summary${query}`);
}
