/**
 * Recompute documentData.conformance (signed ÷ invited, -1 when nobody is
 * invited) from the signature rows actually stored in V5.
 *
 * Needed after a V4 import: the migration copied V4's stored percentage,
 * but signatures that could not be linked to a document or signer were not
 * imported, leaving documents at "100%" with no signatures behind them.
 */
import { getDocumentSignatureModel } from "../repositories/document-signature.model";
import { getDocumentTreeModel } from "../repositories/document-tree.model";

export type ConformanceFix = {
  id: string;
  organizationId: string;
  name: string;
  stored: number;
  actual: number;
  invited: number;
  signed: number;
};

export function conformanceFrom(invited: number, signed: number): number {
  return invited === 0 ? -1 : Math.floor((signed / invited) * 100);
}

export async function recomputeDocumentConformance(options: {
  apply: boolean;
  organizationId?: string;
}): Promise<{ checked: number; fixes: ConformanceFix[] }> {
  const Tree = getDocumentTreeModel();
  const Signature = getDocumentSignatureModel();

  const orgFilter = options.organizationId
    ? { organizationId: options.organizationId }
    : {};

  const counts = await Signature.aggregate<{
    _id: string;
    invited: number;
    signed: number;
  }>([
    { $match: { ...orgFilter, documentNodeId: { $type: "string" } } },
    {
      $group: {
        _id: "$documentNodeId",
        invited: { $sum: 1 },
        signed: { $sum: { $cond: [{ $eq: ["$status", "Signed"] }, 1, 0] } },
      },
    },
  ]);
  const byNode = new Map(counts.map((row) => [row._id, row]));

  const fixes: ConformanceFix[] = [];
  let checked = 0;
  const cursor = Tree.find(
    { ...orgFilter, type: "document" },
    { name: 1, organizationId: 1, "documentData.conformance": 1 }
  )
    .lean()
    .cursor();
  for await (const doc of cursor) {
    checked += 1;
    const id = String(doc._id);
    const row = byNode.get(id);
    const invited = row?.invited ?? 0;
    const signed = row?.signed ?? 0;
    const actual = conformanceFrom(invited, signed);
    const stored = Number(
      (doc.documentData as { conformance?: number } | null)?.conformance ?? -1
    );
    if (stored === actual) continue;
    fixes.push({
      id,
      organizationId: doc.organizationId,
      name: doc.name,
      stored,
      actual,
      invited,
      signed,
    });
  }

  if (options.apply && fixes.length > 0) {
    for (let i = 0; i < fixes.length; i += 500) {
      await Tree.bulkWrite(
        fixes.slice(i, i + 500).map((fix) => ({
          updateOne: {
            filter: { _id: fix.id, type: "document" },
            update: { $set: { "documentData.conformance": fix.actual } },
          },
        }))
      );
    }
  }
  return { checked, fixes };
}
