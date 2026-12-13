import { loadPublicEnv } from "../env";
import { getActiveOrganisationId } from "../active-organisation";
import { ApiClientError, mapStatusToCode, plainStatusMessage } from "./errors";
import { apiErrorSchema, apiSuccessSchema } from "./types";
import { idempotencyKeyFor } from "./idempotency";
import type { AuthClient } from "@/security/auth-client";
import { getActiveAuthClient } from "@/security/runtime";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type ApiRequestOptions = {
  method?: HttpMethod;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /**
   * Optional auth client override. Defaults to the active SecurityProvider client.
   */
  authClient?: AuthClient;
};

function createCorrelationId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `fe-${Date.now()}`;
}

/**
 * Platform HTTP client for the V5 backend.
 * Modules should call this via module `api/` functions — not raw fetch in UI.
 *
 * Paths are relative to VITE_API_BASE_URL (which includes `/api/v1`).
 */
export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const env = loadPublicEnv();
  const method = options.method ?? "GET";
  const correlationId = createCorrelationId();
  const url = `${env.VITE_API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;

  const headers: Record<string, string> = {
    Accept: "application/json",
    "x-correlation-id": correlationId,
    ...options.headers,
  };

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const activeOrgId = getActiveOrganisationId();
  if (activeOrgId && !headers["x-org-id"]) {
    headers["x-org-id"] = activeOrgId;
  }

  // The same write repeated within 30 s carries the same key, so the server
  // runs it once (L7).
  if ((method === "POST" || method === "PUT" || method === "PATCH") && !headers["Idempotency-Key"]) {
    headers["Idempotency-Key"] = idempotencyKeyFor({
      method,
      path,
      body: options.body,
      orgId: headers["x-org-id"] ?? null,
    });
  }

  const authClient = options.authClient ?? getActiveAuthClient();
  if (authClient && !headers.Authorization && !headers.authorization) {
    const token = await authClient.getAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch (error) {
    throw new ApiClientError({
      message: "Network request failed",
      status: 0,
      code: "NETWORK_ERROR",
      details: error instanceof Error ? error.message : undefined,
      correlationId,
    });
  }

  const responseCorrelationId =
    response.headers.get("x-correlation-id") ?? correlationId;

  let text = "";
  try {
    text = await response.text();
  } catch {
    text = "";
  }
  let payload: unknown = null;
  let parsedJson = false;
  if (text.length > 0) {
    try {
      payload = JSON.parse(text) as unknown;
      parsedJson = true;
    } catch {
      parsedJson = false;
    }
  }

  // Check the status before trusting the body: a proxy answering 502 sends
  // an HTML page, which must read as "server unavailable", not "Invalid JSON"
  // (R12).
  if (!response.ok) {
    const parsedError = parsedJson ? apiErrorSchema.safeParse(payload) : null;
    if (parsedError?.success) {
      throw new ApiClientError({
        message: parsedError.data.error.message,
        status: response.status,
        code: parsedError.data.error.code,
        details: parsedError.data.error.details,
        correlationId:
          parsedError.data.correlationId ?? responseCorrelationId,
      });
    }

    throw new ApiClientError({
      message: plainStatusMessage(response.status),
      status: response.status,
      code: mapStatusToCode(response.status),
      correlationId: responseCorrelationId,
    });
  }

  if (text.length > 0 && !parsedJson) {
    throw new ApiClientError({
      message: "The server sent a response the app could not read. Try again in a moment.",
      status: response.status,
      code: "UNKNOWN_ERROR",
      correlationId: responseCorrelationId,
    });
  }

  const parsedSuccess = apiSuccessSchema.safeParse(payload);
  if (!parsedSuccess.success) {
    throw new ApiClientError({
      message: "Unexpected API success payload shape",
      status: response.status,
      code: "UNKNOWN_ERROR",
      details: parsedSuccess.error.issues,
      correlationId: responseCorrelationId,
    });
  }

  return parsedSuccess.data.data as T;
}

/**
 * Authenticated binary/CSV download helper.
 * Same auth + org headers as {@link apiRequest}, but returns a Blob instead of
 * parsing the JSON success envelope (report endpoints stream raw CSV/zip).
 */
export async function apiBlobRequest(
  path: string,
  options: ApiRequestOptions & {
    accept?: string;
  } = {}
): Promise<Blob> {
  const env = loadPublicEnv();
  const method = options.method ?? "GET";
  const correlationId = createCorrelationId();
  const url = `${env.VITE_API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;

  const headers: Record<string, string> = {
    Accept: options.accept ?? "*/*",
    "x-correlation-id": correlationId,
    ...options.headers,
  };

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const activeOrgId = getActiveOrganisationId();
  if (activeOrgId && !headers["x-org-id"]) {
    headers["x-org-id"] = activeOrgId;
  }

  const authClient = options.authClient ?? getActiveAuthClient();
  if (authClient && !headers.Authorization && !headers.authorization) {
    const token = await authClient.getAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch (error) {
    throw new ApiClientError({
      message: "Network request failed",
      status: 0,
      code: "NETWORK_ERROR",
      details: error instanceof Error ? error.message : undefined,
      correlationId,
    });
  }

  if (!response.ok) {
    const responseCorrelationId =
      response.headers.get("x-correlation-id") ?? correlationId;
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      try {
        const payload: unknown = await response.json();
        const parsedError = apiErrorSchema.safeParse(payload);
        if (parsedError.success) {
          throw new ApiClientError({
            message: parsedError.data.error.message,
            status: response.status,
            code: parsedError.data.error.code,
            details: parsedError.data.error.details,
            correlationId:
              parsedError.data.correlationId ?? responseCorrelationId,
          });
        }
      } catch (error) {
        if (error instanceof ApiClientError) throw error;
      }
    }
    throw new ApiClientError({
      message:
        response.status >= 500
          ? plainStatusMessage(response.status)
          : `Unable to download file (error ${response.status})`,
      status: response.status,
      code: mapStatusToCode(response.status),
      correlationId: responseCorrelationId,
    });
  }

  return response.blob();
}

/** Absolute URL for an API path (paths are relative to VITE_API_BASE_URL). */
export function apiUrl(path: string): string {
  const env = loadPublicEnv();
  return `${env.VITE_API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * Auth + org headers for clients that fetch on their own (e.g. pdf.js range
 * requests), matching what {@link apiRequest} sends.
 */
export async function apiAuthHeaders(
  authClient: AuthClient | null | undefined = getActiveAuthClient()
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const activeOrgId = getActiveOrganisationId();
  if (activeOrgId) headers["x-org-id"] = activeOrgId;
  if (authClient) {
    const token = await authClient.getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}
