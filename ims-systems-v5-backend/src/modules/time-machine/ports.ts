import type { SecurityIdentity } from "../../security";
import type { TimelineEvent, TimelineRange } from "./types";

export type TimelineSourceInput = {
  identity: SecurityIdentity;
  organizationId: string;
  subjectId: string;
  range: TimelineRange;
};

export type TimelineSource = {
  key: string;
  /** Read access to this resource is required, otherwise the source is skipped. */
  resource: string;
  collect(input: TimelineSourceInput): Promise<TimelineEvent[]>;
  /** What is already scheduled ahead, for sources that know. */
  upcoming?(input: TimelineSourceInput): Promise<TimelineEvent[]>;
};
