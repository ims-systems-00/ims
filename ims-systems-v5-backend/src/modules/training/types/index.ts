/**
 * Training & Competency domain types.
 * Product requirements: frontend/src/assets/ims-os-training-module/SPECIFICATION.md
 */

export const TRAINING_RESOURCE = "training" as const;

export const TRAINING_EVIDENCE_TYPES = [
  "Certificate",
  "Attendance record",
  "Assessment",
  "Acknowledgement",
  "Licence / card",
  "Observation",
] as const;
export type TrainingEvidenceType = (typeof TRAINING_EVIDENCE_TYPES)[number];

export const TRAINING_RESULTS = [
  "Pass",
  "Pass with observations",
  "Fail",
  "Absent",
] as const;
export type TrainingResult = (typeof TRAINING_RESULTS)[number];

export const TRAINING_PERSON_STATUSES = [
  "Active",
  "Leaver",
  "Pre-start",
] as const;
export type TrainingPersonStatus = (typeof TRAINING_PERSON_STATUSES)[number];

export const TRAINING_SESSION_STATUSES = [
  "Planned",
  "Completed",
  "Cancelled",
] as const;
export type TrainingSessionStatus = (typeof TRAINING_SESSION_STATUSES)[number];

export const TRAINING_RSVP_STATUSES = [
  "accepted",
  "declined",
  "tentative",
] as const;
export type TrainingRsvpStatus = (typeof TRAINING_RSVP_STATUSES)[number];

export const TRAINING_CELL_STATES = [
  "ok",
  "soon",
  "over",
  "none",
  "grace",
  "na",
] as const;
export type TrainingCellState = (typeof TRAINING_CELL_STATES)[number];

export const TRAINING_REQUIREMENT_LEVELS = [
  "mandatory",
  "desirable",
  "exempt",
] as const;
export type TrainingRequirementLevel =
  (typeof TRAINING_REQUIREMENT_LEVELS)[number];

export type TrainingHistoryEntry = {
  t: string;
  by: string;
  what: string;
};

export type TrainingLogEntry = {
  t: string;
  by: string;
  what: string;
};

export type TrainingQuizQuestion = {
  q: string;
  opts: string[];
  a: number;
};

export type TrainingExemption = {
  cid: string;
  reason: string;
  by: string;
  date: string;
};

export type TrainingAttachment = {
  id: string;
  name: string;
  size: number;
  type: string;
  fileId: string | null;
  url: string | null;
  shared: boolean;
  note: string;
  by: string;
  t: string;
};

export type TrainingInviteLog = {
  personId: string;
  to: string;
  status: "sent" | "no-email" | "error";
  t: string;
  by?: string;
  error?: string;
};

export type TrainingRsvpEntry = {
  status: TrainingRsvpStatus;
  note: string;
  t: string;
};

export type TrainingCompetency = {
  id: string;
  organizationId: string;
  /** Stable slug unique per org (e.g. induction, fire). */
  key: string;
  name: string;
  months: number;
  evidence: TrainingEvidenceType;
  basis: string;
  covers: string[];
  quiz: TrainingQuizQuestion[];
  description: string;
  provider: string;
  archived: boolean;
  custom: boolean;
  /** The published course (Training Courses), when it has one. */
  contentId?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TrainingRole = {
  id: string;
  organizationId: string;
  key: string;
  name: string;
  mandatory: string[];
  desirable: string[];
  description: string;
  createdAt: string;
  updatedAt: string;
};

export type TrainingPerson = {
  id: string;
  organizationId: string;
  name: string;
  roles: string[];
  site: string;
  manager: string;
  start: string;
  email: string;
  status: TrainingPersonStatus;
  end: string;
  extra: string[];
  exempt: TrainingExemption[];
  external: boolean;
  company: string;
  /** Optional link to platform user. */
  userId: string | null;
  hist: TrainingHistoryEntry[];
  createdAt: string;
  updatedAt: string;
};

export type TrainingRecord = {
  id: string;
  organizationId: string;
  personId: string;
  cid: string;
  date: string;
  result: Exclude<TrainingResult, "Absent">;
  provider: string;
  ref: string;
  fileId: string | null;
  verifiedBy: string;
  /** R2: verifier's user id and time (null on older records). */
  verifiedById: string | null;
  verifiedAt: string | null;
  /** R2: who entered the result. */
  enteredById: string | null;
  /** Policy acknowledgement (self-attested). */
  acknowledged: boolean;
  note: string;
  /** Self-upload awaiting manager confirmation. */
  toVerify: boolean;
  /** Scored assessment (Training Courses): the score in %, null otherwise. */
  score?: number | null;
  passMark?: number | null;
  attemptId?: string | null;
  contentVersion?: number | null;
  t: string;
  createdAt: string;
  updatedAt: string;
};

export type TrainingSession = {
  id: string;
  organizationId: string;
  cid: string;
  date: string;
  time: string;
  duration: number;
  location: string;
  trainer: string;
  provider: string;
  cost: number;
  note: string;
  attendees: string[];
  materials: TrainingAttachment[];
  outputs: TrainingAttachment[];
  invites: TrainingInviteLog[];
  rsvp: Record<string, TrainingRsvpEntry>;
  status: TrainingSessionStatus;
  cancelReason: string;
  completedBy: string | null;
  completedAt: string | null;
  createdBy: string;
  createdOn: string;
  createdAt: string;
  updatedAt: string;
};

export type TrainingSettings = {
  id: string;
  organizationId: string;
  orgName: string;
  leadDays: number;
  inductionDays: number;
  siteLabel: string;
  sites: string[];
  providers: string[];
  allowSelfUpload: boolean;
  requireVerification: boolean;
  selfTokenDays: number;
  reminderDays: number[];
  inviteSubject: string;
  inviteBody: string;
  organiserEmail: string;
  /** Training Courses: nightly auto-assign of mandatory courses. */
  autoAssign: boolean;
  /** Training Courses: days to complete a course never done before. */
  missingDueDays: number;
  log: TrainingLogEntry[];
  updatedBy: string | null;
  updatedOn: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TrainingFileMeta = {
  Name: string;
  Key?: string;
  key?: string;
  Bucket: string;
  Size?: number;
};

/** In-memory model snapshot for pure rules. */
export type TrainingModel = {
  org: string;
  settings: Pick<
    TrainingSettings,
    | "leadDays"
    | "inductionDays"
    | "reminderDays"
    | "inviteSubject"
    | "inviteBody"
    | "organiserEmail"
    | "allowSelfUpload"
    | "requireVerification"
    | "selfTokenDays"
    | "siteLabel"
    | "sites"
    | "providers"
  >;
  competencies: TrainingCompetency[];
  roles: TrainingRole[];
  people: TrainingPerson[];
  records: TrainingRecord[];
  sessions: TrainingSession[];
  log?: TrainingLogEntry[];
  /**
   * Training Courses: courses whose newest published version ends with a
   * scored assessment. Feeds the "passed with a score" check; loaders that
   * leave it out get the readiness list as it was before courses.
   */
  assessed?: TrainingAssessedCourse[];
};

export type TrainingAssessedCourse = { cid: string; passMark: number; version: number };

export type CreateCompetencyInput = {
  key?: string;
  name: string;
  months: number;
  evidence: TrainingEvidenceType;
  basis?: string;
  covers?: string[];
  quiz?: TrainingQuizQuestion[];
  description?: string;
  provider?: string;
};

export type UpdateCompetencyInput = Partial<CreateCompetencyInput> & {
  archived?: boolean;
};

export type CreateRoleInput = {
  key?: string;
  name: string;
  mandatory?: string[];
  desirable?: string[];
  description?: string;
};

export type UpdateRoleInput = Partial<CreateRoleInput>;

export type CreatePersonInput = {
  name: string;
  roles?: string[];
  site: string;
  manager?: string;
  start?: string;
  email?: string;
  status?: TrainingPersonStatus;
  extra?: string[];
  external?: boolean;
  company?: string;
  userId?: string | null;
};

export type UpdatePersonInput = Partial<CreatePersonInput> & {
  end?: string;
};

export type CreateExternalPersonInput = {
  name: string;
  email: string;
  company?: string;
};

export type CreateRecordInput = {
  personId: string;
  cid: string;
  date?: string;
  result?: Exclude<TrainingResult, "Absent">;
  provider?: string;
  ref?: string;
  fileId?: string | null;
  note?: string;
  /** R2: someone other than the person entering it and the trainee. */
  verifierId?: string | null;
};

export type CreateSessionInput = {
  cid: string;
  date: string;
  time?: string;
  duration?: number;
  location?: string;
  trainer?: string;
  provider?: string;
  cost?: number;
  note?: string;
  attendees?: string[];
};

export type UpdateSessionInput = Partial<CreateSessionInput>;

export type SessionOutcome = {
  result?: TrainingResult;
  ref?: string;
  fileId?: string | null;
  note?: string;
};

export type UpdateTrainingSettingsInput = {
  orgName?: string;
  leadDays?: number;
  inductionDays?: number;
  siteLabel?: string;
  sites?: string[];
  providers?: string[];
  allowSelfUpload?: boolean;
  requireVerification?: boolean;
  selfTokenDays?: number;
  reminderDays?: number[];
  inviteSubject?: string;
  inviteBody?: string;
  organiserEmail?: string;
  autoAssign?: boolean;
  missingDueDays?: number;
};

export type TrainingOverview = {
  peopleActive: number;
  peopleLeavers: number;
  competencies: number;
  roles: number;
  gapsMissing: number;
  gapsOver: number;
  gapsSoon: number;
  sessionsPlanned: number;
  readinessOk: number;
  readinessTotal: number;
  compliantPeople: number;
};

export type CompetentResult = {
  ok: boolean;
  reason: string;
  competencies?: string[];
  required?: string[];
};

/* ------------------------- Course content (Training Courses) ------------------------- */

export const TRAINING_MODULE_TYPES = [
  "document",
  "video",
  "slides",
  "link",
  "toolbox-talk",
  "checklist",
] as const;
export type TrainingModuleType = (typeof TRAINING_MODULE_TYPES)[number];

export const TRAINING_CONTENT_SOURCES = ["org", "library"] as const;
export type TrainingContentSource = (typeof TRAINING_CONTENT_SOURCES)[number];

export type TrainingCourseModule = {
  id: string;
  type: TrainingModuleType;
  title: string;
  body: string;
  url: string;
  fileId: string | null;
  fileName: string;
  items: string[];
  minutes: number;
  /** iMS standard content: cannot be changed or removed by the organisation. */
  locked: boolean;
  /** The organisation's own section of an adopted library course. */
  org: boolean;
};

export type TrainingCourseQuestion = {
  id: string;
  q: string;
  opts: string[];
  /** Index of the correct option. Never sent to learners. */
  a: number;
  /** Explanation, shown only once the answer may be revealed. */
  why: string;
  locked: boolean;
};

export type TrainingAssessment = {
  passMark: number;
  attempts: number;
  shuffle: boolean;
  /** 0 = no time limit. */
  timeLimitMin: number;
  questions: TrainingCourseQuestion[];
};

/** A draft, or a published version, of a competency's course. */
export type TrainingCourseContent = {
  id: string;
  organizationId: string;
  cid: string;
  status: "draft" | "published";
  /** 0 for a draft; 1, 2, 3… once published. */
  version: number;
  source: TrainingContentSource;
  libraryKey: string | null;
  libraryVersion: string | null;
  title: string;
  basis: string;
  modules: TrainingCourseModule[];
  assessment: TrainingAssessment | null;
  publishedBy: string | null;
  publishedById: string | null;
  publishedAt: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

/** What a learner may see: no answers, no explanations, no question text. */
export type TrainingCourseLearnerView = Omit<
  TrainingCourseContent,
  "assessment" | "publishedById" | "updatedBy"
> & {
  assessment: {
    passMark: number;
    attempts: number;
    timeLimitMin: number;
    count: number;
  } | null;
};

export type TrainingCourseModuleInput = Partial<
  Omit<TrainingCourseModule, "locked" | "org">
> & { type: TrainingModuleType; title: string };

export type TrainingCourseQuestionInput = Partial<
  Omit<TrainingCourseQuestion, "locked">
> & { q: string; opts: string[]; a: number };

export type SaveCourseDraftInput = {
  title?: string;
  basis?: string;
  modules: TrainingCourseModuleInput[];
  assessment: (Omit<TrainingAssessment, "questions"> & {
    questions: TrainingCourseQuestionInput[];
  }) | null;
};

/** One line per competency with content, for the Courses tab. */
export type TrainingCourseSummary = {
  cid: string;
  published: {
    id: string;
    version: number;
    publishedAt: string | null;
    publishedBy: string | null;
    modules: number;
    minutes: number;
    questions: number;
    passMark: number | null;
  } | null;
  hasDraft: boolean;
};

/* ------------------------- Assignments & attempts (Training Courses) ------------------------- */

export const TRAINING_ASSIGNMENT_STATUSES = [
  "assigned",
  "in-progress",
  "failed",
  "passed",
  "needs-support",
  "cancelled",
] as const;
export type TrainingAssignmentStatus = (typeof TRAINING_ASSIGNMENT_STATUSES)[number];

/** Still to do: these block a second assignment of the same course. */
export const TRAINING_OPEN_ASSIGNMENT_STATUSES = ["assigned", "in-progress", "failed"] as const;

export const TRAINING_ASSIGNMENT_REASONS = [
  "role",
  "renewal",
  "new-starter",
  "manual",
  "session",
] as const;
export type TrainingAssignmentReason = (typeof TRAINING_ASSIGNMENT_REASONS)[number];

export type TrainingAssignment = {
  id: string;
  organizationId: string;
  personId: string;
  cid: string;
  reason: TrainingAssignmentReason;
  sessionId: string | null;
  status: TrainingAssignmentStatus;
  /** YYYY-MM-DD. */
  due: string;
  /** course = has published content to take; evidence = upload a certificate or attend. */
  kind: "course" | "evidence";
  attemptsUsed: number;
  bestScore: number | null;
  lastScore: number | null;
  scores: number[];
  completedAt: string | null;
  recordId: string | null;
  assignedBy: string;
  assignedById: string | null;
  supportNote: string;
  createdAt: string;
  updatedAt: string;
};

export type TrainingAttempt = {
  id: string;
  organizationId: string;
  assignmentId: string;
  personId: string;
  cid: string;
  contentVersion: number;
  n: number;
  order: string[];
  optOrder: Record<string, number[]>;
  startedAt: string;
  status: "open" | "submitted";
  submittedAt: string | null;
  items: Array<{ id: string; chosen: number | null; correct: boolean }>;
  score: number | null;
  passed: boolean | null;
  late: boolean;
  createdAt: string;
};
