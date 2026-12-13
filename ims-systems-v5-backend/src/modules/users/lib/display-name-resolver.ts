/**
 * Name of the signed-in user, for history lines such as "Recorded by …"
 * (L17, release 4 Dec 2026: emails were shown where a person's name belongs).
 *
 * Resolved once per request by the security context and cached for a few
 * minutes, so writers can stay synchronous.
 */
import mongoose from "mongoose";
import { createUserRepository } from "../repositories/user.repository";

export type DisplayNameResolver = (subjectId: string) => Promise<string | null>;

export function createDisplayNameResolver(
  options: {
    ttlMs?: number;
    now?: () => number;
    lookup?: (subjectId: string) => Promise<string | null>;
  } = {}
): DisplayNameResolver {
  const ttlMs = options.ttlMs ?? 5 * 60_000;
  const now = options.now ?? Date.now;
  const lookup =
    options.lookup ??
    (async (subjectId: string) => {
      // Never queue behind a missing connection (stub apps, start-up).
      if (mongoose.connection.readyState !== 1) return null;
      const user = await createUserRepository().findById(subjectId);
      const name = user
        ? (user.name || `${user.firstName ?? ""} ${user.lastName ?? ""}`).trim()
        : "";
      return name || null;
    });
  const cache = new Map<string, { at: number; name: string | null }>();

  return async (subjectId: string) => {
    if (!/^[a-fA-F0-9]{24}$/.test(subjectId)) return null;
    const hit = cache.get(subjectId);
    if (hit && now() - hit.at < ttlMs) return hit.name;
    let name: string | null = null;
    try {
      name = await lookup(subjectId);
    } catch {
      name = null;
    }
    if (cache.size > 5_000) cache.clear();
    cache.set(subjectId, { at: now(), name });
    return name;
  };
}
