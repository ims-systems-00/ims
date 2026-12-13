import {
  canonicalJson,
  GENESIS_HASH,
  sha256Hex,
  verifyHashChain,
  type ChainHead,
  type ChainNoun,
} from "../../../shared/audit-chain";
import type { ActivityEntry, ActivityHashedFields, ActivityInput, ActivityVerdict } from "../types";

export const ENTRY_NOUN: ChainNoun = { one: "Entry", lower: "entry", many: "entries" };

export function computeActivityHash(fields: ActivityHashedFields): string {
  const payload: ActivityHashedFields = {
    organizationId: fields.organizationId,
    seq: fields.seq,
    at: new Date(fields.at),
    actor: fields.actor ? { id: fields.actor.id ?? null, name: fields.actor.name } : null,
    source: fields.source,
    module: fields.module,
    action: fields.action,
    record: fields.record
      ? { id: fields.record.id ?? null, ref: fields.record.ref ?? null, title: fields.record.title ?? null }
      : null,
    detail: fields.detail ?? "",
    changes: (fields.changes ?? []).map((c) => ({ field: c.field, from: c.from ?? null, to: c.to ?? null })),
    backfilled: Boolean(fields.backfilled),
    prevHash: fields.prevHash,
  };
  return sha256Hex(canonicalJson(payload));
}

/** The next entry after `tail` (null for the first entry of an organisation). */
export function nextActivityEntry(
  input: ActivityInput,
  tail: { seq: number; hash: string } | null,
  now: Date = new Date()
): Omit<ActivityEntry, "id"> {
  const fields: ActivityHashedFields = {
    organizationId: input.organizationId,
    seq: (tail?.seq ?? 0) + 1,
    at: input.at ?? now,
    actor: input.actor,
    source: input.source,
    module: input.module,
    action: input.action,
    record: input.record,
    detail: input.detail,
    changes: input.changes,
    backfilled: Boolean(input.backfilled),
    prevHash: tail?.hash ?? GENESIS_HASH,
  };
  return { ...fields, hash: computeActivityHash(fields) };
}

export function verifyActivityChain(
  entries: ActivityEntry[],
  head: ChainHead | null
): ActivityVerdict {
  return verifyHashChain(entries, head, computeActivityHash, ENTRY_NOUN);
}
