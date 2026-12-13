/**
 * Release 4 Dec 2026, R12: a 502 from the proxy read "Invalid JSON response
 * from API" in Activities, Audit trail and the catalogue, with no retry.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiRequest } from "@/shared/lib/http";
import {
  ApiClientError,
  isRetryableError,
  SERVER_UNAVAILABLE_MESSAGE,
} from "@/shared/lib/http/errors";
import { queryRetryDelay, shouldRetryQuery } from "@/shared/lib/query/client";
import { QueryErrorState } from "@/shared/components/query-error-state";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function respond(body: string, status: number, contentType = "text/html") {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(body, { status, headers: { "Content-Type": contentType } }))
  );
}

describe("R12 HTTP client", () => {
  it("an HTML 502 page reads as server unavailable and can be retried", async () => {
    respond("<html><body><h1>502 Bad Gateway</h1></body></html>", 502);
    const error = await apiRequest("/activities").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiClientError);
    expect((error as ApiClientError).message).toBe(SERVER_UNAVAILABLE_MESSAGE);
    expect((error as ApiClientError).status).toBe(502);
    expect((error as Error).message).not.toMatch(/JSON/);
    expect(isRetryableError(error)).toBe(true);
  });

  it("an empty 503 reads the same way", async () => {
    respond("", 503);
    await expect(apiRequest("/x")).rejects.toMatchObject({ message: SERVER_UNAVAILABLE_MESSAGE, status: 503 });
  });

  it("a JSON 400 keeps the server's message and is not retried", async () => {
    respond(
      JSON.stringify({ success: false, error: { code: "VALIDATION_ERROR", message: "Name is required" } }),
      400,
      "application/json"
    );
    const error = await apiRequest("/x").catch((e: unknown) => e);
    expect((error as ApiClientError).message).toBe("Name is required");
    expect(isRetryableError(error)).toBe(false);
  });

  it("a 200 that is not JSON gives a plain message", async () => {
    respond("<html>login</html>", 200);
    await expect(apiRequest("/x")).rejects.toMatchObject({ message: expect.not.stringMatching(/JSON/) });
  });
});

describe("R12 retry policy", () => {
  const gateway = new ApiClientError({ message: "x", status: 502, code: "INTERNAL_ERROR" });
  const network = new ApiClientError({ message: "x", status: 0, code: "NETWORK_ERROR" });
  const notFound = new ApiClientError({ message: "x", status: 404, code: "NOT_FOUND" });

  it("retries gateway and network errors up to 3 times, never a 4xx", () => {
    expect(shouldRetryQuery(0, gateway)).toBe(true);
    expect(shouldRetryQuery(2, network)).toBe(true);
    expect(shouldRetryQuery(3, gateway)).toBe(false);
    expect(shouldRetryQuery(0, notFound)).toBe(false);
  });

  it("backs off 1 s, 2 s, 4 s, capped at 8 s", () => {
    expect([0, 1, 2, 3, 6].map(queryRetryDelay)).toEqual([1000, 2000, 4000, 8000, 8000]);
  });
});

describe("R12 QueryErrorState", () => {
  it("shows a plain reason and Try again refetches", async () => {
    const refetch = vi.fn();
    render(
      <QueryErrorState
        what="activities"
        error={new ApiClientError({ message: SERVER_UNAVAILABLE_MESSAGE, status: 502, code: "INTERNAL_ERROR" })}
        onRetry={refetch}
      />
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Activities could not be loaded.");
    expect(screen.getByRole("alert")).toHaveTextContent(SERVER_UNAVAILABLE_MESSAGE);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("offers no retry for a 404", () => {
    render(
      <QueryErrorState
        what="the audit trail"
        error={new ApiClientError({ message: "Document not found", status: 404, code: "NOT_FOUND" })}
        onRetry={vi.fn()}
      />
    );
    expect(screen.getByRole("alert")).toHaveTextContent("The audit trail could not be loaded.");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});
