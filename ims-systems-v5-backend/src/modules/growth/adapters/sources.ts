import { FeedBackoffError, type NoticePage, type NoticeSource } from "../ports";
import type { NoticeSourceId } from "../types";

const TIMEOUT_MS = 60_000;
const stamp = (d: Date) => d.toISOString().slice(0, 19);

type Spec = {
  id: NoticeSourceId;
  base: string;
  query: (from: Date, to: Date) => Record<string, string>;
};

const SPECS: Spec[] = [
  {
    id: "find-a-tender",
    base: "https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages",
    // No `stages`: that filter silently drops every Procurement Act notice.
    query: (from, to) => ({ updatedFrom: stamp(from), updatedTo: stamp(to) }),
  },
  {
    id: "contracts-finder",
    base: "https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search",
    query: (from, to) => ({
      publishedFrom: stamp(from),
      publishedTo: stamp(to),
    }),
  },
];

function retryAfter(res: Response): number {
  const header = Number(res.headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) return header * 1000;
  // Contracts Finder signals rate limiting with 403: wait 5 minutes.
  return res.status === 403 ? 5 * 60_000 : 15 * 60_000;
}

export function createNoticeSources(
  fetchFn: typeof fetch = (...args) => fetch(...args)
): NoticeSource[] {
  return SPECS.map((spec) => ({
    id: spec.id,
    async fetchPage({ from, to, next }): Promise<NoticePage> {
      const url = new URL(spec.base);
      url.search = new URLSearchParams({
        limit: "100",
        ...spec.query(from, to),
      }).toString();
      // Only the cursor is taken from the response, never the address.
      if (next) url.searchParams.set("cursor", next);
      let res: Response;
      try {
        res = await fetchFn(url, {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (e) {
        throw new FeedBackoffError(`Request failed: ${String(e)}`, 15 * 60_000);
      }
      if (!res.ok) {
        throw new FeedBackoffError(
          `Request failed (${res.status})`,
          retryAfter(res)
        );
      }
      let body: { releases?: unknown; links?: { next?: unknown } };
      try {
        body = (await res.json()) as typeof body;
      } catch {
        throw new FeedBackoffError("Response was not JSON", 15 * 60_000);
      }
      if (!Array.isArray(body.releases)) {
        throw new FeedBackoffError("Response had no releases", 15 * 60_000);
      }
      let cursor: string | null = null;
      if (typeof body.links?.next === "string") {
        try {
          cursor = new URL(body.links.next).searchParams.get("cursor");
        } catch {
          throw new FeedBackoffError("Next page link is invalid", 15 * 60_000);
        }
      }
      return { releases: body.releases, next: cursor };
    },
  }));
}
