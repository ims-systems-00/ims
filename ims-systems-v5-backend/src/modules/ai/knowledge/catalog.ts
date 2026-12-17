/**
 * Which files an organisation has that ALICE should read:
 * Document Management documents + attachments on records in other modules.
 * Pure metadata reads; bytes are read later by the indexer.
 */

import { getAuditModel } from "../../audits/repositories/audit.model";
import { getControlEvidenceModel } from "../../compliance/repositories/control-evidence.model";
import { getControlStatusModel } from "../../compliance/repositories/control-status.model";
import { getCustomerModel } from "../../customers/repositories/customer.model";
import { getDocumentTreeModel } from "../../document-management/repositories/document-tree.model";
import { getIncidentModel } from "../../incidents/repositories/incident.model";
import { getManagementReviewModel } from "../../management-reviews/repositories/management-review.model";
import { getOfiModel } from "../../ofi/repositories/ofi.model";
import { getRiskModel } from "../../risks/repositories/risk.model";
import { aslLibrarySourceKey } from "../../supplier/lib/library-key";
import { getAslSupplierModel } from "../../supplier/repositories/asl-supplier.model";
import { getTaskModel } from "../../tasks/repositories/task.model";
import { trainingSessionLibraryKey } from "../../training/lib/library-key";
import { getTrainingCompetencyModel } from "../../training/repositories/training-competency.model";
import { getTrainingSessionModel } from "../../training/repositories/training-session.model";
import {
  DM_SOURCE_MODULE,
  KNOWLEDGE_ATTACHMENT_MODULES,
  type KnowledgeAttachmentModule,
  type KnowledgeSourceSpec,
} from "./types";

type Row = Record<string, unknown> & { _id: unknown };
type Attachment = {
  id?: string;
  fileName?: string;
  name?: string;
  storageKey?: string;
  bucket?: string;
  fileId?: string;
};

const enc = encodeURIComponent;
const str = (v: unknown): string => (v == null ? "" : String(v));

export function dmSourceKey(nodeId: string): string {
  return `dm:${nodeId}`;
}

export function attachmentSourceKey(
  module: string,
  recordId: string,
  attachmentId: string
): string {
  return `att:${module}:${recordId}:${attachmentId}`;
}

export function dmHref(repositoryId: string | null, nodeId: string): string {
  return repositoryId
    ? `/documents/repositories/${enc(repositoryId)}/nodes/${enc(nodeId)}`
    : "/documents";
}

// ── Document Management ─────────────────────────────────────────────────────

function dmSpec(doc: Row): KnowledgeSourceSpec | null {
  const data = (doc.documentData ?? {}) as {
    storageInfo?: { Name?: string; Key?: string; key?: string; Bucket?: string };
    dvID?: number;
    threadId?: string;
    purpose?: string;
    complianceTools?: string[];
  };
  const key = data.storageInfo?.Key || data.storageInfo?.key;
  if (!key) return null;
  const nodeId = str(doc._id);
  const repositoryId = doc.repositoryId ? str(doc.repositoryId) : null;
  return {
    sourceKey: dmSourceKey(nodeId),
    kind: "dm_document",
    sourceModule: DM_SOURCE_MODULE,
    sourceRecordId: nodeId,
    attachmentId: null,
    fileName: data.storageInfo?.Name || str(doc.name),
    fileKey: key,
    bucket: data.storageInfo?.Bucket || null,
    title: str(doc.name) || "Document",
    reference: doc.reference ? str(doc.reference) : null,
    href: dmHref(repositoryId, nodeId),
    parentLabel: null,
    repositoryId,
    threadId: data.threadId || null,
    version: typeof data.dvID === "number" ? data.dvID : null,
    docStatus: doc.status ? str(doc.status) : null,
    purpose: data.purpose ?? null,
    standards: Array.isArray(data.complianceTools) ? data.complianceTools : [],
  };
}

const DM_PROJECTION = {
  _id: 1,
  name: 1,
  reference: 1,
  status: 1,
  repositoryId: 1,
  "documentData.storageInfo": 1,
  "documentData.dvID": 1,
  "documentData.threadId": 1,
  "documentData.purpose": 1,
  "documentData.complianceTools": 1,
};

/** Documents worth reading: current, drafts and superseded (not rejected). */
export async function listDmSources(
  organizationId: string
): Promise<KnowledgeSourceSpec[]> {
  const docs = await getDocumentTreeModel()
    .find(
      {
        organizationId,
        type: "document",
        deletedAt: null,
        status: { $ne: "Rejected" },
      },
      DM_PROJECTION
    )
    .lean();
  return docs
    .map((d) => dmSpec(d as unknown as Row))
    .filter((s): s is KnowledgeSourceSpec => s !== null);
}

export async function getDmSource(
  organizationId: string,
  nodeId: string
): Promise<KnowledgeSourceSpec | null> {
  const doc = await getDocumentTreeModel()
    .findOne(
      { _id: nodeId, organizationId, type: "document", deletedAt: null },
      DM_PROJECTION
    )
    .lean();
  if (!doc || (doc as { status?: string }).status === "Rejected") return null;
  return dmSpec(doc as unknown as Row);
}

// ── Record attachments ──────────────────────────────────────────────────────

type AttachmentConfig = {
  module: KnowledgeAttachmentModule;
  label: string;
  find: (organizationId: string) => Promise<Row[]>;
  /** Attachment arrays on the record (field name → files). */
  files: (row: Row) => Attachment[];
  title: (row: Row) => string;
  href: (row: Row) => string;
};

const lean = async (
  query: { lean: () => unknown }
): Promise<Row[]> => (await query.lean()) as Row[];

const arr = (row: Row, field: string): Attachment[] =>
  Array.isArray(row[field]) ? (row[field] as Attachment[]) : [];

const aslDocSourceKey = aslLibrarySourceKey;

type AslDocRow = { id?: string; type?: string; file?: { Name?: string; Key?: string; key?: string; Bucket?: string } | null };

/** ASL documents with a file that is not already in the document library. */
function aslDocFiles(row: Row): Attachment[] {
  const inLibrary = (row.libraryKeys as Set<string> | undefined) ?? new Set<string>();
  const supplierId = str(row._id);
  const out: Attachment[] = [];
  for (const d of (Array.isArray(row.docs) ? row.docs : []) as AslDocRow[]) {
    const key = d.file?.Key || d.file?.key;
    if (!key || !d.id || inLibrary.has(aslDocSourceKey(supplierId, d.id))) continue;
    out.push({
      id: d.id,
      fileName: d.file?.Name || `${d.type ?? "Document"}`,
      storageKey: key,
      bucket: d.file?.Bucket,
    });
  }
  return out;
}

const ATTACHMENT_CONFIGS: AttachmentConfig[] = [
  {
    module: "risks",
    label: "Risk",
    find: (org) =>
      lean(
        getRiskModel().find(
          { organizationId: org, deletedAt: null, "attachments.0": { $exists: true } },
          { reference: 1, title: 1, attachments: 1 }
        )
      ),
    files: (r) => arr(r, "attachments"),
    title: (r) => str(r.title),
    href: (r) => `/risks?risk=${enc(str(r._id))}`,
  },
  {
    module: "incidents",
    label: "Incident",
    find: (org) =>
      lean(
        getIncidentModel().find(
          { organizationId: org, deletedAt: null, "attachments.0": { $exists: true } },
          { reference: 1, title: 1, attachments: 1 }
        )
      ),
    files: (r) => arr(r, "attachments"),
    title: (r) => str(r.title),
    href: (r) => `/incidents?incident=${enc(str(r._id))}`,
  },
  {
    module: "audits",
    label: "Audit",
    find: (org) =>
      lean(
        getAuditModel().find(
          { organizationId: org, deletedAt: null, "attachments.0": { $exists: true } },
          { reference: 1, title: 1, type: 1, attachments: 1 }
        )
      ),
    files: (r) => arr(r, "attachments"),
    title: (r) => str(r.title),
    href: (r) =>
      `/audits/${str(r.type).toLowerCase() === "external" ? "external" : "internal"}?audit=${enc(str(r._id))}`,
  },
  {
    module: "ofi",
    label: "OFI",
    find: (org) =>
      lean(
        getOfiModel().find(
          { organizationId: org, deletedAt: null, "attachments.0": { $exists: true } },
          { reference: 1, title: 1, attachments: 1 }
        )
      ),
    files: (r) => arr(r, "attachments"),
    title: (r) => str(r.title),
    href: (r) => `/ofi?ofi=${enc(str(r._id))}`,
  },
  {
    module: "tasks",
    label: "Task",
    find: (org) =>
      lean(
        getTaskModel().find(
          { organizationId: org, deletedAt: null, "attachments.0": { $exists: true } },
          { reference: 1, name: 1, attachments: 1 }
        )
      ),
    files: (r) => arr(r, "attachments"),
    title: (r) => str(r.name),
    href: (r) => `/tasks?task=${enc(str(r._id))}`,
  },
  {
    // The Approved Supplier List (what /suppliers shows), not the legacy SUP-
    // register. A document already registered in Document Management (the
    // ASL copies every uploaded file there) is read from there, so each file
    // is indexed once; only files that never reached the library are
    // attachments here.
    module: "suppliers",
    label: "Supplier",
    find: async (org) => {
      const rows = await lean(
        getAslSupplierModel().find(
          { organizationId: org, deletedAt: null, "docs.file.Key": { $exists: true } },
          { reference: 1, name: 1, docs: 1 }
        )
      );
      const keys = rows.flatMap((r) =>
        arr(r, "docs").map((d) => aslDocSourceKey(str(r._id), str((d as { id?: string }).id)))
      );
      const inLibrary = new Set(
        keys.length
          ? ((await getDocumentTreeModel().distinct("documentData.sourceKey", {
              organizationId: org,
              deletedAt: null,
              "documentData.sourceKey": { $in: keys },
            })) as string[])
          : []
      );
      return rows.map((r) => ({ ...r, libraryKeys: inLibrary }));
    },
    files: (r) => aslDocFiles(r),
    title: (r) => str(r.name),
    href: (r) => `/suppliers?supplier=${enc(str(r._id))}&tab=documents`,
  },
  {
    module: "customers",
    label: "Customer",
    find: (org) =>
      lean(
        getCustomerModel().find(
          { organizationId: org, deletedAt: null, "attachments.0": { $exists: true } },
          { reference: 1, name: 1, attachments: 1 }
        )
      ),
    files: (r) => arr(r, "attachments"),
    title: (r) => str(r.name),
    href: (r) => `/customers?customer=${enc(str(r._id))}`,
  },
  {
    module: "management-reviews",
    label: "Management review",
    find: (org) =>
      lean(
        getManagementReviewModel().find(
          {
            organizationId: org,
            deletedAt: null,
            $or: [{ "agenda.0": { $exists: true } }, { "minutes.0": { $exists: true } }],
          },
          { reference: 1, title: 1, agenda: 1, minutes: 1 }
        )
      ),
    files: (r) => [...arr(r, "agenda"), ...arr(r, "minutes")],
    title: (r) => str(r.title),
    href: (r) => `/management-reviews?review=${enc(str(r._id))}`,
  },
  {
    module: "compliance",
    label: "Compliance control",
    find: async (org) => {
      const statuses = await lean(
        getControlStatusModel().find(
          { organizationId: org, deletedAt: null },
          { name: 1, title: 1, controlId: 1, evidences: 1 }
        )
      );
      const evidence = await lean(
        getControlEvidenceModel().find(
          { organizationId: org, deletedAt: null, "fileStorage.storageKey": { $exists: true } },
          { controlStatusId: 1, fileStorage: 1 }
        )
      );
      // Fold evidence-record files onto their control so one config covers both.
      const byId = new Map(statuses.map((s) => [str(s._id), { ...s, _evidence: [] as Attachment[] }]));
      for (const ev of evidence) {
        const parent = byId.get(str(ev.controlStatusId));
        if (parent && ev.fileStorage) parent._evidence.push(ev.fileStorage as Attachment);
      }
      return [...byId.values()].filter(
        (s) => arr(s, "evidences").length || s._evidence.length
      );
    },
    files: (r) => [...arr(r, "evidences"), ...arr(r, "_evidence")],
    title: (r) => [str(r.controlId), str(r.title)].filter(Boolean).join(" "),
    href: (r) =>
      `/compliance/${enc(str(r.name) || "compliance")}?control=${enc(str(r._id))}`,
  },
  {
    // Session materials and outputs. The training service copies each file to
    // Document Management ("Materials" / "Outputs" folders); a file already
    // there is read from the library, so each file is indexed once. Only files
    // that never reached the library are attachments here.
    module: "training",
    label: "Training session",
    find: async (org) => {
      const rows = await lean(
        getTrainingSessionModel().find(
          {
            organizationId: org,
            deletedAt: null,
            $or: [{ "materials.0": { $exists: true } }, { "outputs.0": { $exists: true } }],
          },
          { cid: 1, date: 1, materials: 1, outputs: 1 }
        )
      );
      const keys = rows.flatMap((r) =>
        [...arr(r, "materials"), ...arr(r, "outputs")].map((f) => trainingSessionLibraryKey(str(r._id), str(f.id)))
      );
      const inLibrary = new Set(
        keys.length
          ? ((await getDocumentTreeModel().distinct("documentData.sourceKey", {
              organizationId: org,
              deletedAt: null,
              "documentData.sourceKey": { $in: keys },
            })) as string[])
          : []
      );
      const cids = [...new Set(rows.map((r) => str(r.cid)).filter(Boolean))];
      const ids = cids.filter((c) => /^[a-f0-9]{24}$/i.test(c));
      const courses = cids.length
        ? await lean(
            getTrainingCompetencyModel().find(
              { organizationId: org, $or: [{ _id: { $in: ids } }, { key: { $in: cids } }] },
              { key: 1, name: 1 }
            )
          )
        : [];
      const courseName = new Map<string, string>();
      for (const c of courses) {
        courseName.set(str(c._id), str(c.name));
        courseName.set(str(c.key), str(c.name));
      }
      return rows.map((r) => ({ ...r, libraryKeys: inLibrary, courseName: courseName.get(str(r.cid)) ?? "" }));
    },
    files: (r) => {
      const inLibrary = (r.libraryKeys as Set<string> | undefined) ?? new Set<string>();
      return [...arr(r, "materials"), ...arr(r, "outputs")].filter(
        (f) => !inLibrary.has(trainingSessionLibraryKey(str(r._id), str(f.id)))
      );
    },
    title: (r) => [str(r.courseName), `session ${str(r.date)}`].filter(Boolean).join(" · "),
    href: (r) => `/training?view=sessions&session=${enc(str(r._id))}`,
  },
];

function attachmentLocation(file: Attachment): { key: string; bucket: string | null } | null {
  if (file.storageKey) return { key: file.storageKey, bucket: file.bucket || null };
  // Training stores "bucket::key".
  if (file.fileId && file.fileId.includes("::")) {
    const [bucket, key] = [
      file.fileId.slice(0, file.fileId.indexOf("::")),
      file.fileId.slice(file.fileId.indexOf("::") + 2),
    ];
    if (bucket && key) return { key, bucket };
  }
  return null;
}

function attachmentSpecs(
  config: AttachmentConfig,
  row: Row
): KnowledgeSourceSpec[] {
  const recordId = str(row._id);
  const reference = row.reference ? str(row.reference) : null;
  const title = config.title(row);
  const parentLabel = [config.label, reference, title].filter(Boolean).join(" ");
  const out: KnowledgeSourceSpec[] = [];
  for (const file of config.files(row)) {
    const loc = attachmentLocation(file);
    if (!loc) continue;
    const attachmentId = str(file.id) || loc.key;
    const fileName = str(file.fileName || file.name) || loc.key;
    out.push({
      sourceKey: attachmentSourceKey(config.module, recordId, attachmentId),
      kind: "attachment",
      sourceModule: config.module,
      sourceRecordId: recordId,
      attachmentId,
      fileName,
      fileKey: loc.key,
      bucket: loc.bucket,
      title: fileName,
      reference,
      href: config.href(row),
      parentLabel,
      repositoryId: null,
      threadId: null,
      version: null,
      docStatus: null,
      purpose: null,
      standards: [],
    });
  }
  return out;
}

export async function listAttachmentSources(
  organizationId: string,
  modules: readonly KnowledgeAttachmentModule[] = KNOWLEDGE_ATTACHMENT_MODULES
): Promise<KnowledgeSourceSpec[]> {
  const out: KnowledgeSourceSpec[] = [];
  for (const config of ATTACHMENT_CONFIGS) {
    if (!modules.includes(config.module)) continue;
    const rows = await config.find(organizationId);
    for (const row of rows) out.push(...attachmentSpecs(config, row));
  }
  return out;
}

/** Map a record.changed mount prefix to attachment modules it may affect. */
export function attachmentModulesForPrefix(
  prefix: string
): KnowledgeAttachmentModule[] {
  const map: Record<string, KnowledgeAttachmentModule[]> = {
    risks: ["risks"],
    incidents: ["incidents"],
    audits: ["audits"],
    ofi: ["ofi"],
    tasks: ["tasks"],
    suppliers: ["suppliers"],
    supplier: ["suppliers"],
    customers: ["customers"],
    "management-reviews": ["management-reviews"],
    compliance: ["compliance"],
    training: ["training"],
    // "files" is not mapped: an upload URL is issued before the record links
    // the file, and the record's own save triggers its reconcile.
  };
  return map[prefix] ?? [];
}
