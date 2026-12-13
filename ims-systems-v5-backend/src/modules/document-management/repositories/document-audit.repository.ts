import {
  AUDIT_GENESIS_HASH,
  computeAuditHash,
  type AuditActor,
  type AuditChainEvent,
  type AuditChainHead,
} from "../lib/audit-chain";
import {
  getDocumentAuditEventModel,
  getDocumentAuditHeadModel,
} from "./document-audit.model";

export type AppendAuditEventInput = {
  organizationId: string;
  chainKey: string;
  documentNodeId: string;
  type: string;
  actor: AuditActor;
  summary: string;
  data?: Record<string, unknown>;
  occurredAt?: Date;
};

export type StoredAuditEvent = AuditChainEvent & { id: string };

/**
 * Append-only store: there is deliberately no update or delete method.
 */
export type DocumentAuditStore = {
  append(input: AppendAuditEventInput): Promise<StoredAuditEvent>;
  listChain(organizationId: string, chainKey: string): Promise<StoredAuditEvent[]>;
  getHead(organizationId: string, chainKey: string): Promise<AuditChainHead | null>;
};

const MAX_APPEND_ATTEMPTS = 8;

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === 11000;
}

/** Build the next link from the current tail. Shared by both stores. */
function nextEvent(
  input: AppendAuditEventInput,
  tail: { seq: number; hash: string } | null
): AuditChainEvent {
  const fields = {
    organizationId: input.organizationId,
    chainKey: input.chainKey,
    seq: (tail?.seq ?? 0) + 1,
    documentNodeId: input.documentNodeId,
    type: input.type,
    actor: input.actor,
    summary: input.summary,
    data: input.data ?? {},
    // Millisecond precision so the hash survives a Mongo round trip.
    occurredAt: new Date((input.occurredAt ?? new Date()).getTime()),
    prevHash: tail?.hash ?? AUDIT_GENESIS_HASH,
  };
  return { ...fields, hash: computeAuditHash(fields) };
}

export function createDocumentAuditStore(): DocumentAuditStore {
  const Event = getDocumentAuditEventModel();
  const Head = getDocumentAuditHeadModel();

  function toStored(doc: Record<string, unknown>): StoredAuditEvent {
    const d = doc as unknown as AuditChainEvent & { _id: unknown };
    return {
      id: String(d._id),
      organizationId: d.organizationId,
      chainKey: d.chainKey,
      seq: d.seq,
      documentNodeId: d.documentNodeId,
      type: d.type,
      actor: d.actor,
      summary: d.summary,
      data: d.data ?? {},
      occurredAt: d.occurredAt,
      prevHash: d.prevHash,
      hash: d.hash,
    };
  }

  return {
    async append(input) {
      for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt += 1) {
        // The tail is read from the events themselves (authoritative), so a
        // head that lags after a crash is repaired by the next append.
        const tail = await Event.findOne({
          organizationId: input.organizationId,
          chainKey: input.chainKey,
        })
          .sort({ seq: -1 })
          .select({ seq: 1, hash: 1 })
          .lean();
        const event = nextEvent(input, tail);
        try {
          const created = await Event.create(event);
          try {
            await Head.updateOne(
              {
                organizationId: input.organizationId,
                chainKey: input.chainKey,
                seq: { $lt: event.seq },
              },
              { $set: { seq: event.seq, hash: event.hash } },
              { upsert: true }
            );
          } catch (error) {
            // A concurrent append already moved the head further.
            if (!isDuplicateKey(error)) throw error;
          }
          return toStored(created.toObject() as Record<string, unknown>);
        } catch (error) {
          // Another writer took this seq: re-read the tail and retry.
          if (isDuplicateKey(error)) continue;
          throw error;
        }
      }
      throw new Error("Could not append audit event: chain is busy");
    },

    async listChain(organizationId, chainKey) {
      const docs = await Event.find({ organizationId, chainKey })
        .sort({ seq: 1 })
        .lean();
      return docs.map((d) => toStored(d as Record<string, unknown>));
    },

    async getHead(organizationId, chainKey) {
      const head = await Head.findOne({ organizationId, chainKey }).lean();
      return head ? { seq: head.seq, hash: head.hash } : null;
    },
  };
}

/** In-memory store for unit tests (same chain rules, no Mongo). */
export function createInMemoryDocumentAuditStore(): DocumentAuditStore & {
  events: StoredAuditEvent[];
  heads: Map<string, AuditChainHead>;
} {
  const events: StoredAuditEvent[] = [];
  const heads = new Map<string, AuditChainHead>();
  const key = (org: string, chain: string) => `${org}|${chain}`;
  return {
    events,
    heads,
    async append(input) {
      const chain = events
        .filter((e) => e.organizationId === input.organizationId && e.chainKey === input.chainKey)
        .sort((a, b) => b.seq - a.seq);
      const event = nextEvent(input, chain[0] ?? null);
      const stored = { ...event, id: `audit-${events.length + 1}` };
      events.push(stored);
      heads.set(key(input.organizationId, input.chainKey), {
        seq: event.seq,
        hash: event.hash,
      });
      return stored;
    },
    async listChain(organizationId, chainKey) {
      return events
        .filter((e) => e.organizationId === organizationId && e.chainKey === chainKey)
        .sort((a, b) => a.seq - b.seq);
    },
    async getHead(organizationId, chainKey) {
      return heads.get(key(organizationId, chainKey)) ?? null;
    },
  };
}
