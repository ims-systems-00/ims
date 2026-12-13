/**
 * Embedding storage + in-app similarity search.
 *
 * Production Mongo (self-hosted mongo:7) has no vector index, so each
 * organisation's vectors are loaded into one Float32Array and scored in
 * Node. Rows are cached per (org, indexVersion) under a byte budget; an
 * index write bumps the version, so a stale matrix is never used.
 */

import { getKnowledgeChunkModel } from "./models";

export function encodeVector(vector: Float32Array): Buffer {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
}

export function decodeVector(buf: Buffer | Uint8Array, dims: number): Float32Array | null {
  const bytes = buf instanceof Buffer ? buf : Buffer.from(buf);
  if (bytes.byteLength !== dims * 4) return null;
  const copy = new Float32Array(dims);
  for (let i = 0; i < dims; i += 1) copy[i] = bytes.readFloatLE(i * 4);
  return copy;
}

export function normalise(vector: Float32Array): Float32Array {
  let sum = 0;
  for (let i = 0; i < vector.length; i += 1) sum += vector[i]! * vector[i]!;
  const norm = Math.sqrt(sum) || 1;
  for (let i = 0; i < vector.length; i += 1) vector[i] = vector[i]! / norm;
  return vector;
}

/** Row metadata kept beside the matrix for permission filtering. */
export type VectorRow = {
  chunkId: string;
  sourceId: string;
  kind: string;
  sourceModule: string;
  repositoryId: string | null;
  docStatus: string | null;
};

export type OrgVectorMatrix = {
  organizationId: string;
  indexVersion: number;
  dims: number;
  rows: VectorRow[];
  data: Float32Array;
  bytes: number;
};

/** Pure scoring: top-k rows by cosine (vectors are pre-normalised). */
export function topK(
  matrix: OrgVectorMatrix,
  query: Float32Array,
  k: number,
  allow: (row: VectorRow) => boolean
): Array<{ row: VectorRow; score: number }> {
  const { dims, data, rows } = matrix;
  const best: Array<{ row: VectorRow; score: number }> = [];
  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r]!;
    if (!allow(row)) continue;
    let dot = 0;
    const off = r * dims;
    for (let i = 0; i < dims; i += 1) dot += data[off + i]! * query[i]!;
    if (best.length < k) {
      best.push({ row, score: dot });
      best.sort((a, b) => b.score - a.score);
    } else if (dot > best[k - 1]!.score) {
      best[k - 1] = { row, score: dot };
      best.sort((a, b) => b.score - a.score);
    }
  }
  return best;
}

export type VectorCache = ReturnType<typeof createVectorCache>;

export function createVectorCache(options: { maxBytes: number; dims: number }) {
  const entries = new Map<string, OrgVectorMatrix>();
  const loading = new Map<string, Promise<OrgVectorMatrix>>();
  let totalBytes = 0;

  function evictFor(bytes: number) {
    // Map iteration order = insertion order; re-inserted on hit (LRU).
    for (const [org, entry] of entries) {
      if (totalBytes + bytes <= options.maxBytes) break;
      entries.delete(org);
      totalBytes -= entry.bytes;
    }
  }

  async function load(organizationId: string, indexVersion: number): Promise<OrgVectorMatrix> {
    const dims = options.dims;
    const cursor = getKnowledgeChunkModel()
      .find(
        { organizationId, embedding: { $ne: null } },
        {
          _id: 1,
          sourceId: 1,
          kind: 1,
          sourceModule: 1,
          repositoryId: 1,
          docStatus: 1,
          embedding: 1,
        }
      )
      .lean()
      .cursor();
    const rows: VectorRow[] = [];
    const parts: Float32Array[] = [];
    for await (const doc of cursor) {
      const raw = (doc as { embedding?: unknown }).embedding;
      const buf =
        raw instanceof Buffer
          ? raw
          : raw && typeof raw === "object" && "buffer" in (raw as object)
            ? Buffer.from((raw as { buffer: Uint8Array }).buffer)
            : null;
      const vec = buf ? decodeVector(buf, dims) : null;
      if (!vec) continue;
      rows.push({
        chunkId: String(doc._id),
        sourceId: String(doc.sourceId),
        kind: String(doc.kind),
        sourceModule: String(doc.sourceModule),
        repositoryId: doc.repositoryId ? String(doc.repositoryId) : null,
        docStatus: doc.docStatus ? String(doc.docStatus) : null,
      });
      parts.push(vec);
    }
    const data = new Float32Array(rows.length * dims);
    parts.forEach((vec, i) => data.set(vec, i * dims));
    return {
      organizationId,
      indexVersion,
      dims,
      rows,
      data,
      bytes: data.byteLength + rows.length * 200,
    };
  }

  return {
    async get(organizationId: string, indexVersion: number): Promise<OrgVectorMatrix> {
      const hit = entries.get(organizationId);
      if (hit && hit.indexVersion === indexVersion) {
        entries.delete(organizationId);
        entries.set(organizationId, hit);
        return hit;
      }
      const key = `${organizationId}:${indexVersion}`;
      let pending = loading.get(key);
      if (!pending) {
        pending = load(organizationId, indexVersion).finally(() => loading.delete(key));
        loading.set(key, pending);
      }
      const matrix = await pending;
      const prev = entries.get(organizationId);
      if (prev) {
        entries.delete(organizationId);
        totalBytes -= prev.bytes;
      }
      if (matrix.bytes <= options.maxBytes) {
        evictFor(matrix.bytes);
        entries.set(organizationId, matrix);
        totalBytes += matrix.bytes;
      }
      return matrix;
    },
    invalidate(organizationId: string) {
      const prev = entries.get(organizationId);
      if (prev) {
        entries.delete(organizationId);
        totalBytes -= prev.bytes;
      }
    },
    stats() {
      return { orgs: entries.size, bytes: totalBytes };
    },
  };
}
