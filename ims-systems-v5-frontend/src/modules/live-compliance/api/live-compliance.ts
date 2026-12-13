import { apiRequest } from "@/shared/lib/http";
import type {
  ActionCentreResponse,
  AdviceList,
  LiveActivity,
  LiveHealthResponse,
  LiveModule,
  LiveStandard,
  ModuleHealthResponse,
  TopIssuesResponse,
  VerifyFixResponse,
} from "../types";

const BASE = "/live-compliance";

export function getLiveHealth(standard?: LiveStandard): Promise<LiveHealthResponse> {
  const qs = standard ? `?standard=${encodeURIComponent(standard)}` : "";
  return apiRequest<LiveHealthResponse>(`${BASE}/health${qs}`);
}

export function getModuleHealth(module: LiveModule): Promise<ModuleHealthResponse> {
  return apiRequest<ModuleHealthResponse>(`${BASE}/modules/${module}`);
}

export function listAdvice(params: { module?: LiveModule; limit?: number } = {}): Promise<AdviceList> {
  const search = new URLSearchParams();
  if (params.module) search.set("module", params.module);
  if (params.limit) search.set("limit", String(params.limit));
  const qs = search.toString();
  return apiRequest<AdviceList>(`${BASE}/advice${qs ? `?${qs}` : ""}`);
}

export function getActionCentre(scope: "mine" | "all" = "mine"): Promise<ActionCentreResponse> {
  return apiRequest<ActionCentreResponse>(`${BASE}/action-centre?scope=${scope}`);
}

/** L30: a snooze always has a reason and an end date (YYYY-MM-DD, max 90 days). */
export function snoozeAdvice(
  id: string,
  input: { reason: string; until: string }
): Promise<{ adviceId: string; snoozedUntil: string; reason: string }> {
  return apiRequest(`${BASE}/advice/${encodeURIComponent(id)}/snooze`, {
    method: "POST",
    body: input,
  });
}

export function unsnoozeAdvice(id: string): Promise<{ adviceId: string }> {
  return apiRequest(`${BASE}/advice/${encodeURIComponent(id)}/snooze`, { method: "DELETE" });
}

export type SnoozedAdvice = {
  adviceId: string;
  module: string;
  clause: string;
  severity: string;
  title: string;
  snoozedUntil: string;
  snoozedBy: string | null;
  snoozedAt: string | null;
  reason: string | null;
};

export function listSnoozedAdvice(): Promise<{ items: SnoozedAdvice[] }> {
  return apiRequest(`${BASE}/advice/snoozed`);
}

export function runAdviceAction(id: string): Promise<{ message: string }> {
  return apiRequest(`${BASE}/advice/${encodeURIComponent(id)}/action`, { method: "POST" });
}

export function listLiveActivity(limit = 6): Promise<LiveActivity[]> {
  return apiRequest<LiveActivity[]>(`${BASE}/activity?limit=${limit}`);
}

/** Action Centre v2: the top issues, ranked, explained and with a guided fix. */
export function getTopIssues(): Promise<TopIssuesResponse> {
  return apiRequest<TopIssuesResponse>(`${BASE}/action-centre/top`);
}

/** Action Centre v2: re-evaluate now and report what a fix really changed. */
export function verifyAdviceFix(id: string, clause?: string | null): Promise<VerifyFixResponse> {
  return apiRequest<VerifyFixResponse>(`${BASE}/advice/${encodeURIComponent(id)}/verify`, {
    method: "POST",
    body: { clause: clause || null },
  });
}
