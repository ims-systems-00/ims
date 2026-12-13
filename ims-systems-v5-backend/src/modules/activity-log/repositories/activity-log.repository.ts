import { isDuplicateKeyError, type ChainHead } from "../../../shared/audit-chain";
import { nextActivityEntry } from "../lib/chain";
import type { ActivityEntry, ActivityInput, ActivityListFilter } from "../types";
import { getActivityLogHeadModel, getActivityLogModel } from "./activity-log.model";

export type ActivityLogStore = {
  append(input: ActivityInput): Promise<ActivityEntry>;
  list(organizationId: string, filter: ActivityListFilter): Promise<ActivityEntry[]>;
  /** Entries since `since`, newest first, at most `cap`. */
  since(organizationId: string, since: Date, cap: number): Promise<ActivityEntry[]>;
  /** The whole chain, oldest first (for verification). */
  chain(organizationId: string): Promise<ActivityEntry[]>;
  head(organizationId: string): Promise<ChainHead | null>;
};

const MAX_APPEND_ATTEMPTS = 5;

/**
 * One append at a time per organisation in this process, so concurrent
 * saves don't race for the same seq (the unique index still guards
 * against other instances; those retry).
 */
function createOrgQueue() {
  const tails = new Map<string, Promise<unknown>>();
  return function enqueue<T>(organizationId: string, task: () => Promise<T>): Promise<T> {
    const previous = tails.get(organizationId) ?? Promise.resolve();
    const run = previous.then(task, task);
    const settled = run.then(
      () => undefined,
      () => undefined
    );
    tails.set(organizationId, settled);
    void settled.then(() => {
      if (tails.get(organizationId) === settled) tails.delete(organizationId);
    });
    return run;
  };
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toEntry(doc: Record<string, unknown>): ActivityEntry {
  const d = doc as unknown as ActivityEntry & { _id: unknown };
  return {
    id: String(d._id),
    organizationId: d.organizationId,
    seq: d.seq,
    at: d.at,
    actor: d.actor ? { id: d.actor.id ?? null, name: d.actor.name } : null,
    source: d.source,
    module: d.module,
    action: d.action,
    record: d.record
      ? { id: d.record.id ?? null, ref: d.record.ref ?? null, title: d.record.title ?? null }
      : null,
    detail: d.detail ?? "",
    changes: (d.changes ?? []).map((c) => ({ field: c.field, from: c.from ?? null, to: c.to ?? null })),
    backfilled: Boolean(d.backfilled),
    prevHash: d.prevHash,
    hash: d.hash,
  };
}

/** Mongo filter for the list and export endpoints. */
export function activityQuery(organizationId: string, f: Omit<ActivityListFilter, "limit">) {
  const query: Record<string, unknown> = { organizationId };
  if (f.module) query.module = f.module;
  if (f.action) query.action = f.action;
  if (f.actor === "automatic") query.source = { $in: ["alice", "system"] };
  else if (f.actor) query["actor.id"] = f.actor;
  if (f.from || f.to) {
    query.at = { ...(f.from ? { $gte: f.from } : {}), ...(f.to ? { $lte: f.to } : {}) };
  }
  if (f.before) query.seq = { $lt: f.before };
  if (f.q?.trim()) {
    const re = new RegExp(escapeRegex(f.q.trim()), "i");
    query.$or = [
      { "record.ref": re },
      { "record.title": re },
      { detail: re },
      { "actor.name": re },
      { "changes.field": re },
      { action: re },
    ];
  }
  return query;
}

export function createActivityLogStore(): ActivityLogStore {
  const Entry = getActivityLogModel();
  const Head = getActivityLogHeadModel();
  const enqueue = createOrgQueue();

  async function appendOnce(input: ActivityInput): Promise<ActivityEntry> {
    for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt += 1) {
      // The tail comes from the entries (authoritative); a head that lags
      // after a crash is repaired by the next append.
      const tail = await Entry.findOne({ organizationId: input.organizationId })
        .sort({ seq: -1 })
        .select({ seq: 1, hash: 1 })
        .lean<{ seq: number; hash: string } | null>();
      const entry = nextActivityEntry(input, tail);
      try {
        const created = await Entry.create(entry);
        try {
          await Head.updateOne(
            { organizationId: input.organizationId, seq: { $lt: entry.seq } },
            { $set: { seq: entry.seq, hash: entry.hash } },
            { upsert: true }
          );
        } catch (error) {
          if (!isDuplicateKeyError(error)) throw error;
        }
        return toEntry(created.toObject() as Record<string, unknown>);
      } catch (error) {
        if (isDuplicateKeyError(error)) continue;
        throw error;
      }
    }
    throw new Error("Could not write to the Activity Log: it is busy");
  }

  return {
    append: (input) => enqueue(input.organizationId, () => appendOnce(input)),
    async list(organizationId, filter) {
      const docs = await Entry.find(activityQuery(organizationId, filter))
        .sort({ seq: -1 })
        .limit(filter.limit)
        .lean();
      return docs.map((d) => toEntry(d as Record<string, unknown>));
    },
    async since(organizationId, since, cap) {
      const docs = await Entry.find({ organizationId, at: { $gte: since } })
        .sort({ seq: -1 })
        .limit(cap)
        .lean();
      return docs.map((d) => toEntry(d as Record<string, unknown>));
    },
    async chain(organizationId) {
      const docs = await Entry.find({ organizationId }).sort({ seq: 1 }).lean();
      return docs.map((d) => toEntry(d as Record<string, unknown>));
    },
    async head(organizationId) {
      const head = await Head.findOne({ organizationId }).lean();
      return head ? { seq: head.seq, hash: head.hash } : null;
    },
  };
}

/** In-memory store for unit tests (same chain rules, no Mongo). */
export function createInMemoryActivityLogStore(): ActivityLogStore & { entries: ActivityEntry[] } {
  const entries: ActivityEntry[] = [];
  const heads = new Map<string, ChainHead>();
  const enqueue = createOrgQueue();
  const of = (org: string) => entries.filter((e) => e.organizationId === org);
  const matches = (e: ActivityEntry, f: Omit<ActivityListFilter, "limit">) => {
    if (f.module && e.module !== f.module) return false;
    if (f.action && e.action !== f.action) return false;
    if (f.actor === "automatic" && e.source !== "alice" && e.source !== "system") return false;
    if (f.actor && f.actor !== "automatic" && e.actor?.id !== f.actor) return false;
    if (f.from && e.at < f.from) return false;
    if (f.to && e.at > f.to) return false;
    if (f.before && e.seq >= f.before) return false;
    if (f.q?.trim()) {
      const q = f.q.trim().toLowerCase();
      const hay = [e.record?.ref, e.record?.title, e.detail, e.actor?.name, e.action, ...e.changes.map((c) => c.field)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };
  return {
    entries,
    append: (input) =>
      enqueue(input.organizationId, async () => {
        const tail = of(input.organizationId).sort((a, b) => b.seq - a.seq)[0] ?? null;
        const entry = { ...nextActivityEntry(input, tail), id: `act-${entries.length + 1}` };
        entries.push(entry);
        heads.set(input.organizationId, { seq: entry.seq, hash: entry.hash });
        return entry;
      }),
    async list(organizationId, filter) {
      return of(organizationId)
        .filter((e) => matches(e, filter))
        .sort((a, b) => b.seq - a.seq)
        .slice(0, filter.limit);
    },
    async since(organizationId, since, cap) {
      return of(organizationId)
        .filter((e) => e.at >= since)
        .sort((a, b) => b.seq - a.seq)
        .slice(0, cap);
    },
    async chain(organizationId) {
      return of(organizationId).sort((a, b) => a.seq - b.seq);
    },
    async head(organizationId) {
      return heads.get(organizationId) ?? null;
    },
  };
}
