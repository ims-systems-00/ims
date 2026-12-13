import { isApiClientError } from "@/shared/lib/http";

/**
 * What to tell the signer when signing fails: the server's own reason for
 * a refused request (not a PDF, already signed, copy not ready…), else a
 * plain "try again" for server or network trouble.
 */
export function signErrorMessage(error: unknown): string {
  if (
    isApiClientError(error) &&
    error.status >= 400 &&
    error.status < 500 &&
    error.message
  ) {
    return `Could not sign this document: ${error.message}`;
  }
  return "Could not sign this document because of a server problem. Please try again in a moment.";
}
