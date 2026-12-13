import { getActiveOrganisationId } from "@/shared/lib/active-organisation";

/**
 * Remembers which big milestones an organisation has already celebrated, so
 * each fires once. Stored per browser for now (localStorage); can move to the
 * backend later without changing callers.
 */
const PREFIX = "ims.milestones.";

function storageKey(orgId: string | null): string {
  return `${PREFIX}${orgId ?? "no-org"}`;
}

function read(orgId: string | null): string[] {
  try {
    const raw = localStorage.getItem(storageKey(orgId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

export function hasMilestoneFired(
  id: string,
  orgId: string | null = getActiveOrganisationId()
): boolean {
  return read(orgId).includes(id);
}

export function markMilestoneFired(
  id: string,
  orgId: string | null = getActiveOrganisationId()
): void {
  const fired = read(orgId);
  if (fired.includes(id)) return;
  try {
    localStorage.setItem(storageKey(orgId), JSON.stringify([...fired, id]));
  } catch {
    // ignore quota / private mode
  }
}
