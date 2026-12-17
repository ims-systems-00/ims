import type { ActivityNotifier } from "../../../shared/notify/activity-notifier";
import { publicTokenGuard } from "../../organisation/adapters/organisation-pause";
import { Router } from "express";
import type { Authorizer } from "../../../security";
import { createTrainingController } from "../controllers/training.controller";
import { createTrainingCourseController } from "../controllers/training-course.controller";
import { createTrainingAssignmentController } from "../controllers/training-assignment.controller";
import { createTrainingAssignmentRepository } from "../repositories/training-assignment.repository";
import { createTrainingAttemptRepository } from "../repositories/training-attempt.repository";
import {
  createTrainingAssignmentService,
  type TrainingAssignmentService,
} from "../services/training-assignment.service";
import {
  NoOpDocumentModuleLibraryAdapter,
  type DocumentModuleLibraryPort,
} from "../../document-management";
import {
  NoOpTrainingEmailAdapter,
  NoOpTrainingFilesAdapter,
  NoOpTrainingNotificationAdapter,
  NoOpTrainingOrgAdapter,
  NoOpTrainingUsersAdapter,
  type TrainingEmailPort,
  type TrainingFilesPort,
  type TrainingNotificationPort,
  type TrainingOrgPort,
  type TrainingUsersPort,
  type TrainingAiPort,
} from "../ports";
import { createTrainingCompetencyRepository } from "../repositories/training-competency.repository";
import {
  createTrainingContentRepository,
  loadAssessedCourses,
} from "../repositories/training-content.repository";
import { createTrainingPersonRepository } from "../repositories/training-person.repository";
import { createTrainingRecordRepository } from "../repositories/training-record.repository";
import { createTrainingRoleRepository } from "../repositories/training-role.repository";
import { createTrainingSessionRepository } from "../repositories/training-session.repository";
import { createTrainingSettingsRepository } from "../repositories/training-settings.repository";
import { createTrainingService } from "../services/training.service";
import { createTrainingCourseService } from "../services/training-course.service";

export type TrainingRouterDeps = {
  /** Notifications for completed actions (L26). */
  activity?: ActivityNotifier;
  authorizer: Authorizer;
  clientUrl: string;
  tokenSecret: string;
  email?: TrainingEmailPort;
  files?: TrainingFilesPort;
  org?: TrainingOrgPort;
  users?: TrainingUsersPort;
  notifications?: TrainingNotificationPort;
  documents?: DocumentModuleLibraryPort;
  /** Staging only: offer library courses not yet reviewed. Never on in production. */
  libraryPreview?: boolean;
  /** ALICE drafts questions from course modules (Phase 5). */
  ai?: TrainingAiPort;
};

export function createTrainingModule(deps: TrainingRouterDeps): {
  service: ReturnType<typeof createTrainingService>;
  /** Training Courses: assignments and learning (the nightly auto-assign uses it). */
  assignmentService: TrainingAssignmentService;
  router: Router;
} {
  const settings = createTrainingSettingsRepository();
  const competencies = createTrainingCompetencyRepository();
  const roles = createTrainingRoleRepository();
  const people = createTrainingPersonRepository();
  const records = createTrainingRecordRepository();
  const sessions = createTrainingSessionRepository();

  const service = createTrainingService({
    ...(deps.activity ? { activity: deps.activity } : {}),
    settings,
    competencies,
    roles,
    people,
    records,
    sessions,
    authorizer: deps.authorizer,
    email: deps.email ?? new NoOpTrainingEmailAdapter(),
    files: deps.files ?? new NoOpTrainingFilesAdapter(),
    org: deps.org ?? new NoOpTrainingOrgAdapter(),
    users: deps.users ?? new NoOpTrainingUsersAdapter(),
    notifications: deps.notifications ?? new NoOpTrainingNotificationAdapter(),
    documents: deps.documents ?? new NoOpDocumentModuleLibraryAdapter(),
    clientUrl: deps.clientUrl,
    tokenSecret: deps.tokenSecret,
    assessedCourses: loadAssessedCourses,
  });

  const controller = createTrainingController(service);
  const content = createTrainingContentRepository();
  const assignmentService = createTrainingAssignmentService({
    authorizer: deps.authorizer,
    settings,
    competencies,
    roles,
    people,
    records,
    content,
    assignments: createTrainingAssignmentRepository(),
    attempts: createTrainingAttemptRepository(),
    users: deps.users ?? new NoOpTrainingUsersAdapter(),
    files: deps.files ?? new NoOpTrainingFilesAdapter(),
    org: deps.org ?? new NoOpTrainingOrgAdapter(),
    documents: deps.documents ?? new NoOpDocumentModuleLibraryAdapter(),
    ...(deps.activity ? { activity: deps.activity } : {}),
    resolveSelfToken: (token) => service.resolveSelfToken(token),
  });
  const courseService = createTrainingCourseService({
    authorizer: deps.authorizer,
    competencies,
    content,
    settings,
    documents: deps.documents ?? new NoOpDocumentModuleLibraryAdapter(),
    onPublished: (organizationId, cid) => assignmentService.onPublished(organizationId, cid),
    libraryPreview: Boolean(deps.libraryPreview),
    ...(deps.ai ? { ai: deps.ai } : {}),
  });
  const courses = createTrainingCourseController(courseService);
  const learning = createTrainingAssignmentController(assignmentService);
  const router = Router();

  // Settings & bootstrap
  router.get("/settings", controller.getSettings);
  router.put("/settings", controller.updateSettings);
  router.get("/log", controller.getLog);
  router.post("/bootstrap", controller.ensureCatalogue);

  // Competencies
  router.get("/competencies", controller.listCompetencies);
  router.post("/competencies", controller.createCompetency);
  router.put("/competencies/:id", controller.updateCompetency);
  router.delete("/competencies/:id", controller.archiveCompetency);

  // Course content (Training Courses): drafts and published versions
  router.get("/courses", courses.listCourses);
  router.get("/competencies/:id/content", courses.getContent);
  router.put("/competencies/:id/content", courses.saveDraft);
  router.delete("/competencies/:id/content/draft", courses.discardDraft);
  router.post("/competencies/:id/content/publish", courses.publish);
  // ALICE drafts questions for the editor (Phase 5): nothing is saved
  router.post("/competencies/:id/content/draft-questions", courses.draftQuestions);
  // iMS standard library (Phase 4): reviewed courses only
  router.get("/library", courses.listLibrary);
  router.post("/library/:key/adopt", courses.adoptLibrary);
  router.post("/library/:key/update", courses.updateLibrary);

  // Roles
  router.get("/roles", controller.listRoles);
  router.post("/roles", controller.createRole);
  router.put("/roles/:id", controller.updateRole);
  router.delete("/roles/:id", controller.removeRole);

  // People (static paths before :id)
  router.get("/people", controller.listPeople);
  router.post("/people", controller.createPerson);
  router.post("/people/external", controller.addExternal);
  router.get("/people/:id", controller.getPerson);
  router.put("/people/:id", controller.updatePerson);
  router.post("/people/:id/leaver", controller.markLeaver);
  router.post("/people/:id/exempt", controller.setExemption);
  router.delete("/people/:id/exempt/:cid", controller.clearExemption);
  router.post("/people/:id/acknowledge", controller.acknowledgePolicy);
  router.post("/people/:id/self-token", controller.issueSelfToken);

  // Records
  router.get("/records", controller.listRecords);
  router.post("/records", controller.createRecord);
  router.post("/records/:id/verify", controller.verifyRecord);

  // Sessions (static action paths before :kind)
  router.get("/sessions", controller.listSessions);
  router.post("/sessions", controller.createSession);
  router.get("/sessions/:id", controller.getSession);
  router.put("/sessions/:id", controller.updateSession);
  router.post("/sessions/:id/complete", controller.completeSession);
  router.post("/sessions/:id/cancel", controller.cancelSession);
  router.post("/sessions/:id/invite", controller.inviteSession);
  router.post("/sessions/:id/rsvp", controller.rsvpSession);
  router.post("/sessions/:id/:kind", controller.addAttachment);
  router.delete(
    "/sessions/:id/:kind/:attachmentId",
    controller.removeAttachment
  );

  // Read models & exports
  router.get("/overview", controller.overview);
  router.get("/matrix", controller.matrix);
  router.get("/gaps", controller.gaps);
  router.get("/plan", controller.plan);
  // Assignments (Training Courses; static paths before :id)
  router.get("/assignments", learning.listAssignments);
  router.post("/assignments", learning.assign);
  router.post("/assignments/auto", learning.runAutoAssign);
  router.patch("/assignments/:id", learning.updateAssignment);
  // Scores, insights and the 7.2 check (Training Courses, Phase 3)
  router.get("/scores", learning.scores);
  router.get("/insights/:id", learning.insights);
  router.get("/checks/assessments", learning.assessmentCheck);

  // My training: the signed-in learner's own courses only
  router.get("/me/courses", learning.me);
  router.post("/me/attempts", learning.startAttempt);
  router.post("/me/attempts/:id/submit", learning.submitAttempt);
  router.post("/me/assignments/:id/complete", learning.completeCourse);
  router.get("/me/assignments/:id/modules/:moduleId/file", learning.moduleFile);
  router.get("/me/assignments/:id/certificate", learning.certificate);

  router.get("/readiness", controller.readiness);
  router.get("/auditor-pack", controller.auditorPack);
  router.get("/export/matrix.csv", controller.exportMatrixCsv);
  router.get("/competent", controller.competent);

  // Public self-service
  router.param("token", publicTokenGuard);
  router.get("/public/self/:token", controller.getSelfView);
  router.post("/public/self/:token/acknowledge", controller.selfAcknowledge);
  router.post("/public/self/:token/upload", controller.selfUpload);
  router.post(
    "/public/self/:token/prepare-upload",
    controller.prepareSelfUpload
  );

  router.get("/public/self/:token/courses", learning.selfCourses);
  router.post("/public/self/:token/attempts", learning.selfStartAttempt);
  router.post("/public/self/:token/attempts/:id/submit", learning.selfSubmitAttempt);
  router.post("/public/self/:token/assignments/:id/complete", learning.selfCompleteCourse);
  router.get("/public/self/:token/assignments/:id/modules/:moduleId/file", learning.selfModuleFile);
  router.get("/public/self/:token/assignments/:id/certificate", learning.selfCertificate);

  // Public RSVP
  router.get("/public/rsvp/:token", controller.getRsvpView);
  router.post("/public/rsvp/:token", controller.publicRsvp);

  return { service, assignmentService, router };
}
