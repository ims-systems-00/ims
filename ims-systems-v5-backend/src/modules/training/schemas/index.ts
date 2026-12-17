import { z } from "zod";
import {
  TRAINING_ASSIGNMENT_STATUSES,
  TRAINING_EVIDENCE_TYPES,
  TRAINING_MODULE_TYPES,
  TRAINING_PERSON_STATUSES,
  TRAINING_RESULTS,
  TRAINING_RSVP_STATUSES,
  TRAINING_SESSION_STATUSES,
} from "../types";

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-f\d]{24}$/i, "Invalid id");

export const idParamSchema = z.object({ id: objectIdSchema });

export const tokenParamSchema = z.object({
  token: z.string().trim().min(1).max(2000),
});

const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

const quizSchema = z.object({
  q: z.string().trim().min(1).max(500),
  opts: z.array(z.string().trim().min(1).max(200)).min(2).max(8),
  a: z.number().int().min(0),
});

export const createCompetencyBodySchema = z.object({
  key: z.string().trim().min(1).max(40).optional(),
  name: z.string().trim().min(1).max(200),
  months: z.number().int().min(0).max(240),
  evidence: z.enum(TRAINING_EVIDENCE_TYPES),
  basis: z.string().trim().max(500).optional(),
  covers: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  quiz: z.array(quizSchema).max(20).optional(),
  description: z.string().trim().max(4000).optional(),
  provider: z.string().trim().max(200).optional(),
});

export const updateCompetencyBodySchema = createCompetencyBodySchema
  .partial()
  .extend({
    archived: z.boolean().optional(),
  });

export const createRoleBodySchema = z.object({
  key: z.string().trim().min(1).max(40).optional(),
  name: z.string().trim().min(1).max(200),
  mandatory: z.array(z.string().trim().min(1)).max(100).optional(),
  desirable: z.array(z.string().trim().min(1)).max(100).optional(),
  description: z.string().trim().max(2000).optional(),
});

export const updateRoleBodySchema = createRoleBodySchema.partial();

export const createPersonBodySchema = z.object({
  name: z.string().trim().min(1).max(200),
  roles: z.array(z.string().trim().min(1)).max(50).optional(),
  site: z.string().trim().min(1).max(200),
  manager: z.string().trim().max(200).optional(),
  start: isoDateSchema.optional().or(z.literal("")),
  email: z.string().trim().email().optional().or(z.literal("")),
  status: z.enum(TRAINING_PERSON_STATUSES).optional(),
  extra: z.array(z.string().trim().min(1)).max(50).optional(),
  external: z.boolean().optional(),
  company: z.string().trim().max(200).optional(),
  userId: z.string().trim().max(100).nullable().optional(),
});

export const updatePersonBodySchema = createPersonBodySchema.partial().extend({
  end: isoDateSchema.optional().or(z.literal("")),
});

export const createExternalBodySchema = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().email(),
  company: z.string().trim().max(200).optional(),
});

export const leaverBodySchema = z.object({
  date: isoDateSchema.optional(),
});

export const exemptBodySchema = z.object({
  cid: z.string().trim().min(1),
  reason: z.string().trim().min(1).max(1000),
});

export const acknowledgeBodySchema = z.object({
  cid: z.string().trim().min(1),
  answers: z.array(z.number().int().min(0)).max(20).optional(),
});

export const createRecordBodySchema = z.object({
  personId: objectIdSchema,
  cid: z.string().trim().min(1),
  date: isoDateSchema.optional(),
  result: z
    .enum(["Pass", "Pass with observations", "Fail"] as const)
    .optional(),
  provider: z.string().trim().max(200).optional(),
  ref: z.string().trim().max(200).optional(),
  fileId: z.string().trim().max(500).nullable().optional(),
  note: z.string().trim().max(2000).optional(),
  verifierId: z.string().trim().min(1).max(100).nullable().optional(),
});

export const createSessionBodySchema = z.object({
  cid: z.string().trim().min(1),
  date: isoDateSchema,
  time: z.string().trim().max(10).optional(),
  duration: z.number().int().min(0).max(24 * 60).optional(),
  location: z.string().trim().max(500).optional(),
  trainer: z.string().trim().max(200).optional(),
  provider: z.string().trim().max(200).optional(),
  cost: z.number().min(0).optional(),
  note: z.string().trim().max(4000).optional(),
  attendees: z.array(objectIdSchema).max(500).optional(),
});

export const updateSessionBodySchema = createSessionBodySchema.partial();

export const completeSessionBodySchema = z.object({
  outcomes: z
    .record(
      z.string(),
      z.object({
        result: z.enum(TRAINING_RESULTS).optional(),
        ref: z.string().trim().max(200).optional(),
        fileId: z.string().trim().max(500).nullable().optional(),
        note: z.string().trim().max(2000).optional(),
      })
    )
    .optional(),
});

export const cancelSessionBodySchema = z.object({
  reason: z.string().trim().max(1000).optional(),
});

export const inviteSessionBodySchema = z.object({
  personIds: z.array(objectIdSchema).max(500).optional(),
});

export const rsvpBodySchema = z.object({
  personId: objectIdSchema.optional(),
  status: z.enum(TRAINING_RSVP_STATUSES),
  note: z.string().trim().max(300).optional(),
});

export const attachmentBodySchema = z.object({
  name: z.string().trim().min(1).max(500),
  size: z.number().int().min(0).optional(),
  type: z.string().trim().max(200).optional(),
  fileId: z.string().trim().max(500).nullable().optional(),
  url: z.string().trim().max(2000).nullable().optional(),
  shared: z.boolean().optional(),
  note: z.string().trim().max(1000).optional(),
});

export const attachmentKindParamSchema = z.object({
  id: objectIdSchema,
  kind: z.enum(["materials", "outputs"]),
});

export const attachmentIdParamSchema = z.object({
  id: objectIdSchema,
  kind: z.enum(["materials", "outputs"]),
  attachmentId: z.string().trim().min(1),
});

export const updateSettingsBodySchema = z.object({
  orgName: z.string().trim().max(200).optional(),
  leadDays: z.number().int().min(0).max(365).optional(),
  inductionDays: z.number().int().min(0).max(90).optional(),
  siteLabel: z.string().trim().max(100).optional(),
  sites: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
  providers: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
  allowSelfUpload: z.boolean().optional(),
  requireVerification: z.boolean().optional(),
  selfTokenDays: z.number().int().min(1).max(365).optional(),
  reminderDays: z.array(z.number().int().min(0).max(90)).max(10).optional(),
  inviteSubject: z.string().trim().max(500).optional(),
  inviteBody: z.string().trim().max(10000).optional(),
  organiserEmail: z.string().trim().email().optional().or(z.literal("")),
  autoAssign: z.boolean().optional(),
  missingDueDays: z.number().int().min(1).max(365).optional(),
});

export const competentQuerySchema = z.object({
  personId: objectIdSchema,
  covers: z.string().trim().min(1).max(200),
});

export const planQuerySchema = z.object({
  months: z.coerce.number().int().min(1).max(24).optional(),
});

export const listPeopleQuerySchema = z.object({
  status: z.enum(TRAINING_PERSON_STATUSES).optional(),
  site: z.string().trim().optional(),
  role: z.string().trim().optional(),
  search: z.string().trim().optional(),
  gapsOnly: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .optional()
    .transform((v) =>
      v === undefined ? undefined : v === true || v === "true" || v === "1"
    ),
});

export const selfUploadBodySchema = z.object({
  cid: z.string().trim().min(1),
  date: isoDateSchema.optional(),
  provider: z.string().trim().max(200).optional(),
  ref: z.string().trim().max(200).optional(),
  fileId: z.string().trim().max(500).nullable().optional(),
  note: z.string().trim().max(2000).optional(),
});

export const selfAcknowledgeBodySchema = acknowledgeBodySchema;

export const prepareUploadBodySchema = z.object({
  fileName: z.string().trim().min(1).max(500),
  contentType: z.string().trim().max(200).optional(),
  fileSize: z.number().int().min(0).optional(),
});

export { TRAINING_SESSION_STATUSES };

/* ------------------------- Course content (Training Courses) ------------------------- */
// Shape and size only: a draft may be unfinished. What a course needs before it
// can be published is checked by validateContent (lib/course-rules.ts).

const courseModuleSchema = z.object({
  id: z.string().trim().max(40).optional(),
  type: z.enum(TRAINING_MODULE_TYPES),
  title: z.string().max(200),
  body: z.string().max(20_000).optional(),
  url: z.string().trim().max(2000).optional(),
  fileId: z.string().trim().max(1000).nullable().optional(),
  fileName: z.string().trim().max(300).optional(),
  items: z.array(z.string().max(300)).max(30).optional(),
  minutes: z.number().int().min(0).max(600).optional(),
});

const courseQuestionSchema = z.object({
  id: z.string().trim().max(40).optional(),
  q: z.string().max(1000),
  opts: z.array(z.string().max(300)).max(8),
  a: z.number().int().min(-1).max(7),
  why: z.string().max(2000).optional(),
});

/** Training Courses, Phase 4: adopt an iMS standard library course. */
export const libraryKeyParamSchema = z.object({
  key: z.string().trim().regex(/^[a-z0-9-]{1,60}$/),
});

/** ALICE drafts questions from the course's saved modules (all, or the ones chosen). */
export const draftQuestionsBodySchema = z.object({
  moduleIds: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  count: z.number().int().min(1).max(10).default(5),
});

export const adoptLibraryBodySchema = z.object({
  cid: objectIdSchema.optional(),
  /** Add a new course even when one in the catalogue matches. */
  newCourse: z.boolean().optional(),
  passMark: z.number().int().min(1).max(100).optional(),
  orgSection: z.array(courseModuleSchema).max(20).default([]),
});

export const saveCourseDraftBodySchema = z.object({
  title: z.string().max(200).optional(),
  basis: z.string().max(500).optional(),
  modules: z.array(courseModuleSchema).max(30),
  assessment: z
    .object({
      passMark: z.number().int().min(1).max(100),
      attempts: z.number().int().min(1).max(10),
      shuffle: z.boolean().optional().default(true),
      timeLimitMin: z.number().int().min(0).max(240).optional().default(0),
      questions: z.array(courseQuestionSchema).max(50),
    })
    .nullable(),
});

/* ------------------------- Assignments & attempts (Training Courses) ------------------------- */

export const listAssignmentsQuerySchema = z.object({
  status: z.enum(TRAINING_ASSIGNMENT_STATUSES).optional(),
  cid: objectIdSchema.optional(),
  personId: objectIdSchema.optional(),
});

export const assignBodySchema = z.object({
  personIds: z.array(objectIdSchema).min(1).max(500),
  cid: objectIdSchema,
  due: isoDateSchema.optional(),
  sessionId: objectIdSchema.nullable().optional(),
});

export const updateAssignmentBodySchema = z.object({
  due: isoDateSchema.optional(),
  cancel: z.boolean().optional(),
  grantAttempt: z.boolean().optional(),
  note: z.string().trim().max(1000).optional(),
});

export const startAttemptBodySchema = z.object({ assignmentId: objectIdSchema });

export const submitAttemptBodySchema = z.object({
  answers: z.record(z.string().max(40), z.number().int().min(0).max(7).nullable()).default({}),
});

export const assignmentModuleParamSchema = z.object({
  id: objectIdSchema,
  moduleId: z.string().trim().min(1).max(40),
});

export const tokenIdParamSchema = z.object({
  token: z.string().trim().min(1).max(2000),
  id: objectIdSchema,
});

export const tokenAssignmentModuleParamSchema = tokenIdParamSchema.extend({
  moduleId: z.string().trim().min(1).max(40),
});
