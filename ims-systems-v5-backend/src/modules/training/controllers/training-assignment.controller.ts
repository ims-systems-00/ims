import type { RequestHandler } from "express";
import { parseWithSchema, sendSuccess } from "../../../shared";
import {
  assignBodySchema,
  assignmentModuleParamSchema,
  idParamSchema,
  listAssignmentsQuerySchema,
  startAttemptBodySchema,
  submitAttemptBodySchema,
  tokenAssignmentModuleParamSchema,
  tokenIdParamSchema,
  tokenParamSchema,
  updateAssignmentBodySchema,
} from "../schemas";
import type { TrainingAssignmentService } from "../services/training-assignment.service";

export type TrainingAssignmentController = Record<
  | "listAssignments"
  | "assign"
  | "runAutoAssign"
  | "updateAssignment"
  | "scores"
  | "insights"
  | "assessmentCheck"
  | "me"
  | "startAttempt"
  | "submitAttempt"
  | "completeCourse"
  | "moduleFile"
  | "selfCourses"
  | "selfStartAttempt"
  | "selfSubmitAttempt"
  | "selfCompleteCourse"
  | "selfModuleFile"
  | "certificate"
  | "selfCertificate",
  RequestHandler
>;

/** Training Courses: assignments (admin) and learning (My training, the self-service link). */
export function createTrainingAssignmentController(
  service: TrainingAssignmentService
): TrainingAssignmentController {
  const wrap =
    (fn: (req: Parameters<RequestHandler>[0]) => Promise<unknown>, status = 200): RequestHandler =>
    async (req, res, next) => {
      try {
        sendSuccess(res, await fn(req), status, req.correlationId);
      } catch (error) {
        next(error);
      }
    };

  return {
    listAssignments: wrap((req) =>
      service.listAssignments(req.identity, parseWithSchema(listAssignmentsQuerySchema, req.query))
    ),
    assign: wrap((req) => service.assign(req.identity, parseWithSchema(assignBodySchema, req.body)), 201),
    runAutoAssign: wrap((req) => service.runAutoAssign(req.identity)),
    updateAssignment: wrap((req) => {
      const { id } = parseWithSchema(idParamSchema, req.params);
      return service.updateAssignment(req.identity, id, parseWithSchema(updateAssignmentBodySchema, req.body));
    }),
    scores: wrap((req) => service.scores(req.identity)),
    insights: wrap((req) => {
      const { id } = parseWithSchema(idParamSchema, req.params);
      return service.insights(req.identity, id);
    }),
    assessmentCheck: wrap((req) => service.assessmentCheck(req.identity)),
    me: wrap((req) => service.me(req.identity)),
    startAttempt: wrap((req) => {
      const { assignmentId } = parseWithSchema(startAttemptBodySchema, req.body);
      return service.startAttempt(req.identity, assignmentId);
    }, 201),
    submitAttempt: wrap((req) => {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const { answers } = parseWithSchema(submitAttemptBodySchema, req.body);
      return service.submitAttempt(req.identity, id, answers);
    }),
    completeCourse: wrap((req) => {
      const { id } = parseWithSchema(idParamSchema, req.params);
      return service.completeCourse(req.identity, id);
    }),
    moduleFile: wrap((req) => {
      const { id, moduleId } = parseWithSchema(assignmentModuleParamSchema, req.params);
      return service.moduleFile(req.identity, id, moduleId);
    }),
    selfCourses: wrap((req) => {
      const { token } = parseWithSchema(tokenParamSchema, req.params);
      return service.selfCourses(token);
    }),
    selfStartAttempt: wrap((req) => {
      const { token } = parseWithSchema(tokenParamSchema, req.params);
      const { assignmentId } = parseWithSchema(startAttemptBodySchema, req.body);
      return service.selfStartAttempt(token, assignmentId);
    }, 201),
    selfSubmitAttempt: wrap((req) => {
      const { token, id } = parseWithSchema(tokenIdParamSchema, req.params);
      const { answers } = parseWithSchema(submitAttemptBodySchema, req.body);
      return service.selfSubmitAttempt(token, id, answers);
    }),
    selfCompleteCourse: wrap((req) => {
      const { token, id } = parseWithSchema(tokenIdParamSchema, req.params);
      return service.selfCompleteCourse(token, id);
    }),
    certificate: wrap((req) => {
      const { id } = parseWithSchema(idParamSchema, req.params);
      return service.certificate(req.identity, id);
    }),
    selfCertificate: wrap((req) => {
      const { token, id } = parseWithSchema(tokenIdParamSchema, req.params);
      return service.selfCertificate(token, id);
    }),
    selfModuleFile: wrap((req) => {
      const { token, id, moduleId } = parseWithSchema(tokenAssignmentModuleParamSchema, req.params);
      return service.selfModuleFile(token, id, moduleId);
    }),
  };
}
