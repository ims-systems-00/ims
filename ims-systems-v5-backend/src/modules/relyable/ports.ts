import type { RelyableScopeFacts } from "./lib/relyable-rules";
import type {
  EmitEvidenceInput,
  RelyableGapDetail,
  RelyableRaiseMatch,
  UpcomingLapse,
} from "./types";

/**
 * Collectors gather Tier-3 evidence facts from other iMS modules.
 * Facts only — never documents or personal records.
 */
export interface RelyableEvidenceCollectorPort {
  collect(organizationId: string): Promise<EmitEvidenceInput[]>;
}

export class NoOpRelyableEvidenceCollector
  implements RelyableEvidenceCollectorPort
{
  async collect(_organizationId: string): Promise<EmitEvidenceInput[]> {
    return [];
  }
}

export interface RelyableOrgPort {
  getLegalName(organizationId: string): Promise<string | null>;
  /** Counts from People, Business premises and Business units, plus sign-up industry/size. */
  getScopeFacts?(organizationId: string): Promise<RelyableScopeFacts | null>;
}

export class NoOpRelyableOrgAdapter implements RelyableOrgPort {
  async getLegalName(_organizationId: string): Promise<string | null> {
    return null;
  }

  async getScopeFacts(_organizationId: string): Promise<RelyableScopeFacts | null> {
    return null;
  }
}

/** Finds module records that fall due in the forecast window. */
export interface RelyableLapsePort {
  key: string;
  upcoming(
    organizationId: string,
    window: { today: string; to: string }
  ): Promise<UpcomingLapse[]>;
}

/**
 * Documents in the library that look like missing evidence: ALICE's pending
 * suggestions first, then a name match. Nothing counts until an admin confirms.
 */
export interface RelyableDocumentMatchPort {
  /** Resource the caller must be able to read to see document names. */
  resource: string;
  matches(
    organizationId: string,
    types: string[]
  ): Promise<RelyableRaiseMatchRow[]>;
  /** Repository of each document, for links. Unknown ids are left out. */
  locate(
    organizationId: string,
    ids: string[]
  ): Promise<Array<{ id: string; repositoryId: string; name: string }>>;
}

export type RelyableRaiseMatchRow = RelyableRaiseMatch & { type: string };

/** Names behind a partly met aggregate (people, assets, suppliers). */
export interface RelyableGapPort {
  /** Resource the caller must be able to read to see the names. */
  resource: string;
  types: string[];
  gaps(organizationId: string): Promise<RelyableGapDetail[]>;
}
