import type { SecurityIdentity } from "../../../security";
import { ForbiddenError, NotFoundError, UnauthorizedError } from "../../../shared";
import { summarise } from "../lib/summary-rules";
import type { NavFactsProviders } from "../ports";
import {
  NAV_SUMMARY_IDS,
  type NavSummary,
  type NavSummaryId,
  type NavSummaryItem,
} from "../types";

export const NAV_SUMMARY_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 10_000;

export type NavSummaryServiceDeps = {
  providers: NavFactsProviders;
  logger?: { warn(obj: unknown, msg?: string): void };
  now?: () => Date;
};

export type NavSummaryService = ReturnType<typeof createNavSummaryService>;

export function createNavSummaryService(deps: NavSummaryServiceDeps) {
  const now = deps.now ?? (() => new Date());
  // Null = nothing to show (forbidden). Per user: facts follow list scopes.
  const cache = new Map<string, { expires: number; item: NavSummaryItem | null }>();
  /** Bumped on every org change, so in-flight reads cannot cache stale data. */
  const versions = new Map<string, number>();

  async function build<K extends NavSummaryId>(
    identity: SecurityIdentity,
    id: K
  ): Promise<NavSummaryItem> {
    return summarise(id, await deps.providers[id](identity), now());
  }

  function store(key: string, item: NavSummaryItem | null): void {
    const at = now().getTime();
    if (cache.size >= MAX_CACHE_ENTRIES) {
      for (const [k, entry] of cache) if (entry.expires <= at) cache.delete(k);
      if (cache.size >= MAX_CACHE_ENTRIES) cache.clear();
    }
    cache.set(key, { expires: at + NAV_SUMMARY_TTL_MS, item });
  }

  async function read(
    identity: SecurityIdentity,
    organizationId: string,
    id: NavSummaryId
  ): Promise<NavSummaryItem | null> {
    const version = versions.get(organizationId) ?? 0;
    const key = JSON.stringify([organizationId, version, identity.subjectId, id]);
    const hit = cache.get(key);
    if (hit && hit.expires > now().getTime()) return hit.item;
    try {
      const item = await build(identity, id);
      store(key, item);
      return item;
    } catch (err) {
      if (err instanceof ForbiddenError || err instanceof NotFoundError) {
        store(key, null);
        return null;
      }
      // Not cached: the next read retries.
      deps.logger?.warn({ err, organizationId, module: id }, "nav-summary module failed");
      return null;
    }
  }

  return {
    async getSummary(
      identity: SecurityIdentity | null | undefined,
      modules: readonly NavSummaryId[] = NAV_SUMMARY_IDS
    ): Promise<NavSummary> {
      if (!identity?.subjectId) throw new UnauthorizedError();
      const { organizationId } = identity;
      if (!organizationId) throw new ForbiddenError("Organisation context is required");
      const items = await Promise.all(
        modules.map((id) => read(identity, organizationId, id))
      );
      return {
        items: items.filter((item) => item !== null),
        generatedAt: now().toISOString(),
      };
    },

    /** Forget everything cached for an organisation. */
    invalidate(organizationId: string): void {
      versions.set(organizationId, (versions.get(organizationId) ?? 0) + 1);
    },
  };
}
