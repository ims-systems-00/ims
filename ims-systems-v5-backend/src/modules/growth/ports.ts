import type { SecurityIdentity } from "../../security";
import type { EvidenceModel, NoticeRequirement, NoticeSourceId } from "./types";

export type NoticePage = { releases: unknown[]; next: string | null };

/** A source asked us to slow down, or failed. */
export class FeedBackoffError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs: number
  ) {
    super(message);
    this.name = "FeedBackoffError";
  }
}

export interface NoticeSource {
  readonly id: NoticeSourceId;
  fetchPage(input: {
    from: Date;
    to: Date;
    next: string | null;
  }): Promise<NoticePage>;
}

export interface GrowthEvidencePort {
  load(
    organizationId: string,
    competences: EvidenceModel["competences"]
  ): Promise<EvidenceModel>;
}

export interface GrowthAlicePort {
  /** null when ALICE is unavailable. Output is untrusted. */
  explain(results: unknown): Promise<Record<string, unknown> | null>;
  extract(text: string): Promise<NoticeRequirement[] | null>;
}

export class NoOpGrowthAliceAdapter implements GrowthAlicePort {
  async explain(): Promise<null> {
    return null;
  }
  async extract(): Promise<null> {
    return null;
  }
}

export type GrowthBid = {
  id: string;
  questions: Array<{ answer: string; status: string }>;
  requirements: Array<{ text: string; level: "mandatory" | "desirable" }>;
  documents: Array<{ id: string; name?: string }>;
};

export type GrowthBidSummary = {
  id: string;
  kind: string;
  status: string;
  contractValue: number | null;
  outcome: { result: string; date: string } | null;
};

/** Tender Autopilot, called with the user's own identity and permissions. */
export interface GrowthTenderPort {
  findByNotice(
    identity: SecurityIdentity,
    noticeId: string
  ): Promise<GrowthBid | null>;
  createBid(
    identity: SecurityIdentity,
    input: {
      noticeId: string;
      buyer: string;
      title: string;
      reference: string;
      due: string | null;
      portalUrl: string;
      contractValue: number | null;
    }
  ): Promise<GrowthBid>;
  addDocument(
    identity: SecurityIdentity,
    bidId: string,
    file: { name: string; data: string }
  ): Promise<void>;
  draft(identity: SecurityIdentity, bidId: string): Promise<GrowthBid>;
  listBids(organizationId: string): Promise<GrowthBidSummary[]>;
  getBid(organizationId: string, id: string): Promise<GrowthBid | null>;
  serviceNames(organizationId: string): Promise<string[]>;
}

export interface GrowthTrainingPort {
  listCompetencies(
    organizationId: string
  ): Promise<Array<{ key: string; name: string }>>;
}
