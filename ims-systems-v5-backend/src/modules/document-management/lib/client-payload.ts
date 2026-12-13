/**
 * Strip storage locations from document payloads before they reach the
 * browser. Clients get display info only (name, size, extension) and fetch a
 * short-lived signed URL from an authorised endpoint when they need the bytes:
 *   GET /document-repositories/:id/nodes/:nodeId/file-url
 *   GET /document-repositories/:id/nodes/:nodeId/signatures/:signatureId/signed-copy-url
 */

/** What the browser sees in place of a stored file's metadata. */
export type ClientFileInfo = {
  Name: string;
  Size?: number;
  /** Lower-case extension (from the name, else the stored key) for previews. */
  Extension?: string;
};

/** Fields holding stored-file metadata, replaced by ClientFileInfo. */
const FILE_FIELDS = new Set(["storageInfo", "signedCopy"]);
/** Fields that are storage identifiers or secrets: never sent. */
const DROPPED_FIELDS = new Set([
  "documentFileKey",
  "signedDocumentFileKey",
  "sourceFileKey",
  "securityToken",
  "tokenHash",
]);
/** Raw location keys, removed from any object that slips through. */
const LOCATION_KEYS = ["Bucket", "Key", "key", "bucket"];

function extensionOf(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const base = value.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return undefined;
  const ext = base.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : undefined;
}

export function toClientFileInfo(meta: unknown): ClientFileInfo | null {
  if (!meta || typeof meta !== "object") return null;
  const m = meta as Record<string, unknown>;
  const name = typeof m.Name === "string" ? m.Name : "";
  const info: ClientFileInfo = { Name: name };
  if (typeof m.Size === "number") info.Size = m.Size;
  const ext = extensionOf(name) ?? extensionOf(m.Key) ?? extensionOf(m.key);
  if (ext) info.Extension = ext;
  return info;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Deep copy of `value` with storage locations removed. */
export function toClientPayload<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => toClientPayload(item)) as unknown as T;
  }
  if (!isPlainObject(value)) return value;

  const out: Record<string, unknown> = {};
  for (const [field, child] of Object.entries(value)) {
    if (DROPPED_FIELDS.has(field)) continue;
    if (FILE_FIELDS.has(field)) {
      out[field] = child == null ? child : toClientFileInfo(child);
      continue;
    }
    out[field] = toClientPayload(child);
  }
  // Defensive: a bare file-meta object anywhere else (e.g. a nested list).
  if (typeof out.Bucket === "string" || typeof out.bucket === "string") {
    for (const key of LOCATION_KEYS) delete out[key];
  }
  return out as T;
}
