import type { RequestHandler } from "express";
import { parseWithSchema, sendSuccess } from "../../../shared";
import {
  adoptLibraryBodySchema,
  draftQuestionsBodySchema,
  idParamSchema,
  libraryKeyParamSchema,
  saveCourseDraftBodySchema,
} from "../schemas";
import type { TrainingCourseService } from "../services/training-course.service";

export type TrainingCourseController = {
  listCourses: RequestHandler;
  getContent: RequestHandler;
  saveDraft: RequestHandler;
  discardDraft: RequestHandler;
  publish: RequestHandler;
  listLibrary: RequestHandler;
  adoptLibrary: RequestHandler;
  updateLibrary: RequestHandler;
  draftQuestions: RequestHandler;
};

/** Training Courses: course content routes (mounted on the training router). */
export function createTrainingCourseController(
  service: TrainingCourseService
): TrainingCourseController {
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
    listCourses: wrap((req) => service.listCourses(req.identity)),
    getContent: wrap((req) => {
      const { id } = parseWithSchema(idParamSchema, req.params);
      return service.getContent(req.identity, id);
    }),
    saveDraft: wrap((req) => {
      const { id } = parseWithSchema(idParamSchema, req.params);
      const body = parseWithSchema(saveCourseDraftBodySchema, req.body);
      return service.saveDraft(req.identity, id, body);
    }),
    discardDraft: wrap((req) => {
      const { id } = parseWithSchema(idParamSchema, req.params);
      return service.discardDraft(req.identity, id);
    }),
    publish: wrap((req) => {
      const { id } = parseWithSchema(idParamSchema, req.params);
      return service.publish(req.identity, id);
    }, 201),
    draftQuestions: wrap((req) => {
      const { id } = parseWithSchema(idParamSchema, req.params);
      return service.draftQuestions(req.identity, id, parseWithSchema(draftQuestionsBodySchema, req.body ?? {}));
    }),
    listLibrary: wrap((req) => service.listLibrary(req.identity)),
    adoptLibrary: wrap((req) => {
      const { key } = parseWithSchema(libraryKeyParamSchema, req.params);
      return service.adoptLibrary(req.identity, key, parseWithSchema(adoptLibraryBodySchema, req.body ?? {}));
    }, 201),
    updateLibrary: wrap((req) => {
      const { key } = parseWithSchema(libraryKeyParamSchema, req.params);
      return service.updateLibrary(req.identity, key);
    }, 201),
  };
}
