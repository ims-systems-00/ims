export type ApiErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INTERNAL_ERROR"
  | "NETWORK_ERROR"
  | "UNKNOWN_ERROR";

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | string;
  readonly details?: unknown;
  readonly correlationId?: string;

  constructor(options: {
    message: string;
    status: number;
    code: ApiErrorCode | string;
    details?: unknown;
    correlationId?: string;
  }) {
    super(options.message);
    this.name = "ApiClientError";
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
    this.correlationId = options.correlationId;
  }
}

export function mapStatusToCode(status: number): ApiErrorCode {
  if (status === 400) return "VALIDATION_ERROR";
  if (status === 401) return "UNAUTHORIZED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "CONFLICT";
  if (status >= 500) return "INTERNAL_ERROR";
  return "UNKNOWN_ERROR";
}

export function isApiClientError(error: unknown): error is ApiClientError {
  return error instanceof ApiClientError;
}

/** Shown when a proxy or gateway answers instead of the API (R12). */
export const SERVER_UNAVAILABLE_MESSAGE =
  "The server is temporarily unavailable. Try again in a moment.";

/**
 * Plain message for a failed response whose body is not the API's JSON error
 * (an HTML 502 page from the proxy, an empty 503). Never "Invalid JSON".
 */
export function plainStatusMessage(status: number): string {
  if (status === 502 || status === 503 || status === 504) return SERVER_UNAVAILABLE_MESSAGE;
  if (status === 429) return "Too many requests. Try again in a moment.";
  if (status >= 500) return `Something went wrong on the server (error ${status}). Try again in a moment.`;
  return `Request failed (error ${status}).`;
}

/**
 * True when trying the same request again may work: no connection, a timeout,
 * rate limiting or a server/gateway error. 4xx answers will not change (R12).
 */
export function isRetryableError(error: unknown): boolean {
  if (!(error instanceof ApiClientError)) return false;
  return error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500;
}
