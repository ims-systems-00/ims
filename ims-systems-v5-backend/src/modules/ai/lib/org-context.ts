/**
 * Small organisation context block for ALICE's system prompt: who the
 * organisation is, which standards it works to, and the state of its
 * document library as this user can see it. Computed by code, ~150
 * tokens, cached per (org, user) for 10 minutes.
 */

import type { SecurityIdentity } from "../../../security";
import { getControlStatusModel } from "../../compliance/repositories/control-status.model";
import { getOrganisationModel } from "../../organisation/repositories/organisation.model";
import { sectorPromptLines } from "../guidance";
import type { AliceKnowledge } from "../knowledge";
import type { AliceRegisters } from "../registers/service";

const TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; text: string }>();

function sizeBand(n: number | null | undefined): string | null {
  if (!n || n < 1) return null;
  if (n < 10) return "micro (under 10 people)";
  if (n < 50) return "small (10–49 people)";
  if (n < 250) return "medium (50–249 people)";
  return "large (250+ people)";
}

export async function buildOrgContextBlock(input: {
  organizationId: string;
  identity: SecurityIdentity;
  knowledge: AliceKnowledge | null;
  /** Risk + incident query layer: adds sector guidance and a register snapshot. */
  registers?: AliceRegisters | null;
}): Promise<string> {
  const key = `${input.organizationId}:${input.identity.subjectId}${input.registers ? ":r" : ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.text;

  const lines: string[] = [];
  const org = (await getOrganisationModel()
    .findById(input.organizationId, {
      name: 1,
      industry: 1,
      sizeOfOrganisation: 1,
      "address.city": 1,
      "country.name": 1,
    })
    .lean()
    .catch(() => null)) as {
    name?: string;
    industry?: string;
    sizeOfOrganisation?: number;
    address?: { city?: string };
    country?: { name?: string };
  } | null;
  if (org?.name) {
    lines.push(
      `Organisation: ${org.name}` +
        [org.industry ? `; industry: ${org.industry}` : "", sizeBand(org.sizeOfOrganisation) ? `; size: ${sizeBand(org.sizeOfOrganisation)}` : "", org.address?.city || org.country?.name ? `; location: ${[org.address?.city, org.country?.name].filter(Boolean).join(", ")}` : ""].join("")
    );
  }

  const standards = (await getControlStatusModel()
    .distinct("name", { organizationId: input.organizationId, deletedAt: null, selected: "Selected" })
    .catch(() => [])) as string[];
  if (standards.length) lines.push(`Standards in use: ${standards.slice(0, 8).join(", ")}`);

  if (input.knowledge) {
    const [overview, health] = await Promise.all([
      input.knowledge.facts.analytics(input.identity, input.organizationId, "overview").catch(() => null),
      input.knowledge.facts.analytics(input.identity, input.organizationId, "review_health").catch(() => null),
    ]);
    if (
      overview?.status === "ok" &&
      "byStatus" in overview &&
      overview.byStatus &&
      overview.publishedByPurpose &&
      overview.aliceCanRead
    ) {
      const published = overview.byStatus.Published ?? 0;
      const byPurpose = Object.entries(overview.publishedByPurpose)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${v} ${k}`)
        .join(", ");
      const counts = overview.aliceCanRead.counts;
      const unreadable =
        (counts.scan_unreadable ?? 0) + (counts.unsupported ?? 0) + (counts.too_large ?? 0) + (counts.failed ?? 0);
      lines.push(
        `Document library (visible to this user): ${published} published${byPurpose ? ` (${byPurpose})` : ""}; ` +
          `${overview.byStatus.Pending ?? 0} awaiting approval` +
          (health?.status === "ok" && "overdueCount" in health ? `; ${health.overdueCount} overdue for review` : "") +
          `; ALICE can read ${counts.indexed ?? 0} files` +
          (unreadable ? `, cannot read ${unreadable} (scans or unsupported formats)` : "") +
          (counts.pending ? `, ${counts.pending} still being read` : "")
      );
    }
  }

  if (input.registers) {
    lines.push(...sectorPromptLines(org?.industry));
    const [risks, highRisks, incidents, p1p2] = await Promise.all([
      input.registers.queryRisks(input.identity, input.organizationId, { status: ["Open", "Escalated", "Accepted"], limit: 1 }).catch(() => null),
      input.registers.queryRisks(input.identity, input.organizationId, { status: ["Open", "Escalated"], scoreBand: "high", limit: 1 }).catch(() => null),
      input.registers.queryIncidents(input.identity, input.organizationId, { status: ["Open", "Escalated"], limit: 1 }).catch(() => null),
      input.registers.queryIncidents(input.identity, input.organizationId, { status: ["Open", "Escalated"], priority: ["P1", "P2"], limit: 1 }).catch(() => null),
    ]);
    const n = (r: { status: string; payload: Record<string, unknown> } | null) =>
      r && (r.status === "ok" || r.status === "zero_results") ? Number(r.payload.total ?? 0) : null;
    const parts = [
      n(risks) != null ? `${n(risks)} open risks (${n(highRisks) ?? 0} high, not mitigated)` : null,
      n(incidents) != null ? `${n(incidents)} unresolved incidents (${n(p1p2) ?? 0} P1/P2)` : null,
    ].filter(Boolean);
    if (parts.length) lines.push(`Registers (visible to this user): ${parts.join("; ")}`);
  }

  const text = lines.length ? `ORGANISATION CONTEXT (from the system, not the user):\n- ${lines.join("\n- ")}` : "";
  cache.set(key, { at: Date.now(), text });
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return text;
}
