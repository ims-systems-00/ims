/**
 * Training & Competency frontend types — aligned with `/api/v1/training`.
 */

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
  /** The correct option. Not sent to public (self-service) pages. */
  a?: number;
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
  /** The published course content, when it has one. */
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
  verifiedById?: string | null;
  verifiedAt?: string | null;
  /** R2: who entered the result. */
  enteredById?: string | null;
  /** Policy acknowledgement (self-attested). */
  acknowledged?: boolean;
  note: string;
  toVerify: boolean;
  t: string;
  /** Training Courses: a scored assessment's result. */
  score?: number | null;
  passMark?: number | null;
  attemptId?: string | null;
  contentVersion?: number | null;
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
  /** Training Courses: assign courses automatically from the matrix (off by default). */
  autoAssign?: boolean;
  /** Days given to complete a course assigned for a gap. */
  missingDueDays?: number;
  log: TrainingLogEntry[];
  updatedBy: string | null;
  updatedOn: string | null;
  createdAt: string;
  updatedAt: string;
};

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
  /** R2: someone other than you and the person trained. */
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

export type PersonSummary = {
  total: number;
  ok: number;
  soon: number;
  over: number;
  none: number;
  grace: number;
  compliant: boolean;
};

export type TrainingRequirement = {
  cid: string;
  level: TrainingRequirementLevel;
  exempt: TrainingExemption | null;
  comp: TrainingCompetency;
};

export type MatrixCell = {
  req: TrainingRequirement;
  st: TrainingCellState;
  rec: TrainingRecord | null;
  next: string | null;
  days: number | null;
  reason?: string;
};

export type MatrixPersonRow = {
  person: TrainingPerson;
  summary: PersonSummary;
  cells: MatrixCell[];
};

export type TrainingMatrix = {
  competencies: TrainingCompetency[];
  roles: TrainingRole[];
  people: MatrixPersonRow[];
};

export type TrainingGapItem = {
  personId: string;
  person: string;
  cid: string;
  competency: string;
  st: TrainingCellState;
  next: string | null;
  days: number | null;
};

export type TrainingPlanGroup = {
  cid: string;
  competency: string;
  soonest: string | null;
  people: string[];
  unbooked: string[];
};

export type TrainingReadinessCheck = {
  id: string;
  ok: boolean;
  text: string;
  basis: string;
  tag: string;
};

export type SelfTokenResult = {
  token: string;
  url: string;
  expiresInDays: number;
};

export type TrainingSelfView = {
  organizationId: string;
  orgName: string;
  person: TrainingPerson;
  summary: PersonSummary;
  cells: MatrixCell[];
  booked: TrainingSession[];
  settings: {
    allowSelfUpload: boolean;
    requireVerification: boolean;
  };
  competencies: TrainingCompetency[];
};

export type TrainingRsvpView = {
  organizationId: string;
  orgName: string;
  session: TrainingSession;
  person: TrainingPerson;
  competency: TrainingCompetency | null;
  current: TrainingRsvpEntry | null;
  materials: TrainingAttachment[];
};

export type ListPeopleParams = {
  status?: TrainingPersonStatus;
  site?: string;
  role?: string;
  search?: string;
  gapsOnly?: boolean;
};

export type TrainingFileMeta = {
  Name: string;
  Key?: string;
  key?: string;
  Bucket: string;
  Size?: number;
};

export const TRAINING_HUB_VIEWS = [
  "overview",
  "matrix",
  "people",
  "plan",
  "sessions",
  "courses",
  "assignments",
  "insights",
  "roles",
  "auditor",
  "settings",
  "log",
] as const;
export type TrainingHubView = (typeof TRAINING_HUB_VIEWS)[number];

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
  locked: boolean;
  org: boolean;
};

export type TrainingCourseQuestion = {
  id: string;
  q: string;
  opts: string[];
  a: number;
  why: string;
  locked: boolean;
};

export type TrainingAssessment = {
  passMark: number;
  attempts: number;
  shuffle: boolean;
  timeLimitMin: number;
  questions: TrainingCourseQuestion[];
};

export type TrainingCourseContent = {
  id: string;
  organizationId: string;
  cid: string;
  status: "draft" | "published";
  version: number;
  source: "org" | "library";
  libraryKey: string | null;
  libraryVersion: string | null;
  title: string;
  basis: string;
  modules: TrainingCourseModule[];
  assessment: TrainingAssessment | null;
  publishedBy: string | null;
  publishedAt: string | null;
  updatedBy?: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Without questions or answers: what someone without manage rights gets. */
export type TrainingCourseLearnerView = Omit<TrainingCourseContent, "assessment"> & {
  assessment: { passMark: number; attempts: number; timeLimitMin: number; count: number } | null;
};

export type TrainingCourseVersion = {
  id: string;
  version: number;
  publishedAt: string | null;
  publishedBy: string | null;
};

export type TrainingCourseContentView = {
  cid: string;
  canManage: boolean;
  published: TrainingCourseContent | TrainingCourseLearnerView | null;
  draft: TrainingCourseContent | null;
  draftErrors: string[];
  versions: TrainingCourseVersion[];
};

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

export type SaveCourseDraftInput = {
  title?: string;
  basis?: string;
  modules: Array<{
    id?: string;
    type: TrainingModuleType;
    title: string;
    body?: string;
    url?: string;
    fileId?: string | null;
    fileName?: string;
    items?: string[];
    minutes?: number;
  }>;
  assessment: {
    passMark: number;
    attempts: number;
    shuffle: boolean;
    timeLimitMin: number;
    questions: Array<{ id?: string; q: string; opts: string[]; a: number; why?: string }>;
  } | null;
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

/** Still to do. */
export const TRAINING_OPEN_ASSIGNMENT_STATUSES: readonly TrainingAssignmentStatus[] = [
  "assigned",
  "in-progress",
  "failed",
];

export type TrainingAssignmentReason = "role" | "renewal" | "new-starter" | "manual" | "session";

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

export type TrainingAssignmentList = {
  items: TrainingAssignment[];
  counts: Partial<Record<TrainingAssignmentStatus, number>>;
};

export type ListAssignmentsParams = {
  status?: TrainingAssignmentStatus;
  cid?: string;
  personId?: string;
};

export type AssignCourseInput = {
  personIds: string[];
  cid: string;
  due?: string;
  sessionId?: string | null;
};

export type AssignCourseResult = {
  created: number;
  skipped: number;
  withAccount: number;
  kind: "course" | "evidence";
  assignments: TrainingAssignment[];
};

export type AutoAssignResult = {
  created: number;
  byReason: Partial<Record<TrainingAssignmentReason, number>>;
};

export type UpdateAssignmentInput = {
  due?: string;
  cancel?: boolean;
  grantAttempt?: boolean;
  note?: string;
};

/** One of the learner's own assignments, with the published course to take. */
export type MyTrainingAssignment = TrainingAssignment & {
  course: string;
  content: TrainingCourseLearnerView | null;
  attemptsLeft: number | null;
};

export type MyTrainingCourses = {
  person: { id: string; name: string } | null;
  assignments: MyTrainingAssignment[];
};

export type TrainingAttemptPaper = {
  attemptId: string;
  n: number;
  of: number;
  passMark: number;
  timeLimitMin: number;
  startedAt: string;
  /** Options in the order shown; answers are sent as the shown index. */
  paper: Array<{ id: string; q: string; opts: string[] }>;
};

export type TrainingAttemptResult = {
  score: number;
  passMark: number;
  passed: boolean;
  late: boolean;
  right: number;
  total: number;
  attemptsLeft: number;
  /** answer and why only when passed or no attempts are left. */
  review: Array<{ id: string; q: string; correct: boolean; answer?: string; why?: string }>;
  recordId: string | null;
  status: TrainingAssignmentStatus;
};

/* ------------------------- Scores, insights, 7.2 check (Training Courses) ------------------------- */

export type TrainingScoreCell = {
  score: number | null;
  passMark: number | null;
  assignment: {
    id: string;
    status: TrainingAssignmentStatus;
    due: string;
    attemptsUsed: number;
    lastScore: number | null;
  } | null;
};

export type TrainingScoreMatrix = {
  people: Array<{
    personId: string;
    avgScore: number | null;
    scored: number;
    failed: number;
    cells: Record<string, TrainingScoreCell>;
  }>;
  courses: Array<{ cid: string; avgScore: number | null; scored: number }>;
};

export type TrainingCourseInsights = {
  cid: string;
  course: string;
  passMark?: number;
  insights: {
    version: number;
    attempts: number;
    firstAttempts: number;
    firstTimePassRate: number | null;
    avgScore: number | null;
    passed: number;
    mostMissed: Array<{
      id: string;
      q: string;
      seen: number;
      missed: number;
      missRate: number;
      commonWrong: string | null;
    }>;
  } | null;
};

export type TrainingAssessmentGapReason = "not-done" | "expired" | "no-score" | "below-pass-mark";

export type TrainingAssessmentCheck = {
  need: number;
  met: number;
  value: number | null;
  status: "not-applicable" | "pass" | "partial" | "fail";
  gaps: Array<{
    personId: string;
    person: string;
    cid: string;
    course: string;
    why: TrainingAssessmentGapReason;
    score: number | null;
    passMark: number;
  }>;
};

/* ------------------------- Standard library (Training Courses, Phase 4) ------------------------- */

export type TrainingLibraryStatus = "available" | "adopted" | "update-available" | "has-own-content";

export type TrainingLibraryReview = {
  reviewedBy: string;
  role: string;
  reviewedOn: string;
  notes?: string;
};

/** One iMS standard course, and where it stands for this organisation. */
export type TrainingLibraryCourse = {
  key: string;
  title: string;
  basis: string;
  standard: string;
  version: number;
  months: number;
  minutes: number;
  modules: number;
  questions: number;
  passMark: number;
  /** A practical the course expects on top of the online part. */
  practical: string | null;
  /** Reviewed by a competent person (false only on a preview server). */
  reviewed: boolean;
  review: TrainingLibraryReview | null;
  /** The course it attaches to (or is adopted on), if there is one. */
  cid: string | null;
  course: string | null;
  status: TrainingLibraryStatus;
  adoptedVersion: number | null;
};

export type TrainingLibrary = {
  libraryVersion: string;
  /** Unreviewed content shown on a preview server: never on live. */
  preview: boolean;
  courses: TrainingLibraryCourse[];
};

export type AdoptLibraryInput = {
  cid?: string;
  /** Add a new course even when one in the catalogue matches. */
  newCourse?: boolean;
  passMark?: number;
  orgSection?: SaveCourseDraftInput["modules"];
};

export type AdoptLibraryResult = {
  content: TrainingCourseContent;
  previousVersion: number | null;
  competency: { id: string; name: string };
  created: boolean;
};

export type UpdateLibraryResult = {
  content: TrainingCourseContent;
  previousVersion: number | null;
  competency: { id: string; name: string };
  fromLibraryVersion: number | null;
};

/* ------------------------- ALICE drafts questions (Training Courses, Phase 5) ------------------------- */

export type DraftQuestionsInput = { moduleIds?: string[]; count: number };

export type DraftQuestionsResult = {
  /** Drafts only: nothing is saved until the person saves the course. */
  questions: Array<{ q: string; opts: string[]; a: number; why: string }>;
  /** Modules read. */
  sources: string[];
  /** Modules that could not be read, and why. */
  skipped: Array<{ module: string; reason: string }>;
  /** The material was longer than ALICE reads at once. */
  truncated: boolean;
};
