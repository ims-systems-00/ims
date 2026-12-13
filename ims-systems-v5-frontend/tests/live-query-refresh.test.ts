import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/shared/lib/query/client";
import { LIVE_REFRESH_FOLLOW_UP_MS } from "@/shared/lib/query/live-keys";

afterEach(() => {
  vi.useRealTimers();
});

function invalidatedKeys(spy: { mock: { calls: unknown[][] } }) {
  return spy.mock.calls.map((call) => JSON.stringify((call[0] as { queryKey?: unknown })?.queryKey));
}

describe("global refresh after a save (L6 / L21)", () => {
  it("refreshes the brief, sidebar, rating, dashboard and notifications after any mutation, now and after the backend settles", async () => {
    vi.useFakeTimers();
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const mutation = client.getMutationCache().build(client, { mutationFn: async () => "ok" });
    await mutation.execute(undefined);
    // A burst of saves is coalesced into one refresh.
    const second = client.getMutationCache().build(client, { mutationFn: async () => "ok" });
    await second.execute(undefined);

    await vi.advanceTimersByTimeAsync(60);
    const first = invalidatedKeys(invalidate);
    for (const key of ["live-compliance", "nav-summary", "relyable", "dashboard", "stats", "notifications", "compliance"]) {
      expect(first).toContain(JSON.stringify([key]));
    }
    expect(first).toHaveLength(7);

    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_FOLLOW_UP_MS);
    expect(invalidatedKeys(invalidate)).toHaveLength(14);
  });

  it("skips the refresh when the mutation opts out", async () => {
    vi.useFakeTimers();
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const mutation = client.getMutationCache().build(client, {
      mutationFn: async () => "ok",
      meta: { skipGlobalRefresh: true },
    });
    await mutation.execute(undefined);
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_FOLLOW_UP_MS + 100);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("does not refresh after a failed save", async () => {
    vi.useFakeTimers();
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const mutation = client.getMutationCache().build(client, {
      mutationFn: async () => {
        throw new Error("no");
      },
    });
    await mutation.execute(undefined).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_FOLLOW_UP_MS + 100);
    expect(invalidate).not.toHaveBeenCalled();
  });
});
