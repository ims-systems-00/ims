/**
 * One-off for L29 (release 4 Dec 2026: 736 published documents, 0 counted as
 * evidence). Classifies published, unclassified documents with the same rules
 * the app now applies on publish:
 *   - a match on the document's own name counts at once (set by "system");
 *   - a folder-only match is queued as a suggestion for an admin to confirm
 *     (Documents → Evidence), using the existing bulk confirm.
 *
 * Dry run by default; pass --apply to write. Safe to re-run: documents that
 * already have a type or a suggestion are skipped.
 *
 * Usage (from ims-systems-v5-backend):
 *   pnpm backfill:document-evidence
 *   ORG_ID=<id> pnpm backfill:document-evidence --apply
 */
import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";
import { loadConfig } from "../src/config";
import { classifyByRules } from "../src/modules/document-management/lib/evidence-classify";
import { createDocumentTreeStore } from "../src/modules/document-management/repositories/document-tree.repository";
import { createDocumentRepositoryStore } from "../src/modules/document-management/repositories/document-repository.repository";
import { MAX_FOLDER_DEPTH } from "../src/modules/document-management/types";
import { getOrganisationModel } from "../src/modules/organisation/repositories/organisation.model";

loadDotenv();

const AUTO_EVIDENCE_CONFIDENCE = 0.7;
const MAX_PER_ORG = 20_000;

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const config = loadConfig();
  await mongoose.connect(config.MONGODB_URI);
  const trees = createDocumentTreeStore();
  const repositories = createDocumentRepositoryStore();

  const only = process.env.ORG_ID?.trim();
  const orgIds = only ? [only] : (await getOrganisationModel().distinct("_id")).map(String);
  const totals = { scanned: 0, counted: 0, suggested: 0 };

  for (const organizationId of orgIds) {
    const nodes = await trees.listEvidenceCandidates(organizationId, MAX_PER_ORG);
    if (!nodes.length) continue;
    const [folders, repos] = await Promise.all([
      trees.listFolderIndex(organizationId),
      repositories.listAllActive(organizationId),
    ]);
    const repoNames = new Map(repos.map((r) => [r.id, r.name]));
    const pathOf = (parentNodeId: string | null) => {
      const parts: string[] = [];
      let cursor = parentNodeId;
      for (let depth = 0; cursor && depth < MAX_FOLDER_DEPTH; depth += 1) {
        const folder = folders.get(cursor);
        if (!folder) break;
        parts.unshift(folder.name);
        cursor = folder.parentNodeId;
      }
      return parts.join(" / ");
    };

    let counted = 0;
    const suggestions: Parameters<typeof trees.setEvidenceSuggestions>[1] = [];
    for (const node of nodes) {
      totals.scanned += 1;
      const rule = classifyByRules({
        id: node.id,
        name: node.name,
        path: pathOf(node.parentNodeId ?? null),
        repositoryName: repoNames.get(node.repositoryId) ?? "",
        purpose: node.documentData?.purpose ?? "Document",
      });
      if (!rule || rule.type === "none") continue;
      if (rule.confidence >= AUTO_EVIDENCE_CONFIDENCE) {
        counted += 1;
        if (apply) {
          await trees.updateOne(organizationId, node.id, {
            "documentData.evidenceType": rule.type,
            "documentData.evidenceSetBy": "system",
            "documentData.evidenceSetAt": new Date(),
            "documentData.evidenceSuggestion": null,
          });
        }
      } else {
        suggestions.push({
          id: node.id,
          suggestion: {
            type: rule.type,
            confidence: rule.confidence,
            reason: rule.reason,
            source: "rules",
            suggestedAt: new Date(),
          },
        });
      }
    }
    if (apply && suggestions.length) await trees.setEvidenceSuggestions(organizationId, suggestions);
    totals.counted += counted;
    totals.suggested += suggestions.length;
    console.log(`${organizationId}: ${nodes.length} unclassified, ${counted} counted, ${suggestions.length} for review`);
  }

  console.log(
    `${totals.scanned} documents scanned, ${totals.counted} ${apply ? "now count" : "would count"} as evidence, ` +
      `${totals.suggested} ${apply ? "queued" : "would be queued"} for confirmation.` +
      (apply ? "" : " Dry run: pass --apply to write.")
  );
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
