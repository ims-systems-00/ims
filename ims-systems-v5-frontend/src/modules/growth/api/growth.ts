import { apiRequest } from "@/shared/lib/http";
import type {
  GrowthOpportunity,
  GrowthOverview,
  GrowthProfile,
  GrowthSettingsResponse,
  PassReason,
} from "../types";

export const getGrowthOverview = () =>
  apiRequest<GrowthOverview>("/growth/overview");

export const getGrowthSettings = () =>
  apiRequest<GrowthSettingsResponse>("/growth/settings");

export const updateGrowthSettings = (body: GrowthProfile) =>
  apiRequest<GrowthProfile>("/growth/settings", { method: "PUT", body });

const post = (id: string, action: string, body: object = {}) =>
  apiRequest<GrowthOpportunity>(`/growth/opportunities/${id}/${action}`, {
    method: "POST",
    body,
  });

export const passOpportunity = (id: string, reason: PassReason) =>
  post(id, "pass", { reason });
export const restoreOpportunity = (id: string) => post(id, "restore");
export const startBid = (id: string) => post(id, "start-bid");
