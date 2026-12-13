import type { Authorizer } from "../../../security";
import { ForbiddenError } from "../../../shared";
import { createTrainingCompetencyRepository } from "../../training/repositories/training-competency.repository";
import { createTrainingPersonRepository } from "../../training/repositories/training-person.repository";
import { createTrainingRecordRepository } from "../../training/repositories/training-record.repository";
import { createTrainingRoleRepository } from "../../training/repositories/training-role.repository";
import { createTrainingSessionRepository } from "../../training/repositories/training-session.repository";
import { getTrainingSettingsModel } from "../../training/repositories/training-settings.model";
import { activePeople, DEFAULT_SETTINGS, personSummary } from "../../training/lib/training-rules";
import { TRAINING_RESOURCE, type TrainingModel } from "../../training/types";
import type { NavFactsProviders } from "../ports";

/**
 * Reads the matrix directly: training's own overview() and matrix() sync
 * organisation members (a write) on every call, too costly for a sidebar.
 */
export function createTrainingFacts(authorizer: Authorizer): NavFactsProviders["training"] {
  const competencies = createTrainingCompetencyRepository();
  const roles = createTrainingRoleRepository();
  const people = createTrainingPersonRepository();
  const records = createTrainingRecordRepository();
  const sessions = createTrainingSessionRepository();

  return async (identity) => {
    const organizationId = identity.organizationId!;
    const allowed = await authorizer.allow({
      identity,
      action: "read",
      resourceType: TRAINING_RESOURCE,
      organizationId,
    });
    if (!allowed) throw new ForbiddenError();

    const [settings, c, r, p, rec, s] = await Promise.all([
      getTrainingSettingsModel().findOne({ organizationId }).lean().exec(),
      competencies.list(organizationId, { includeArchived: true }),
      roles.list(organizationId),
      people.list(organizationId),
      records.list(organizationId),
      sessions.list(organizationId),
    ]);
    const M: TrainingModel = {
      org: "",
      settings: {
        ...DEFAULT_SETTINGS,
        leadDays: settings?.leadDays ?? DEFAULT_SETTINGS.leadDays,
        inductionDays: settings?.inductionDays ?? DEFAULT_SETTINGS.inductionDays,
      },
      competencies: c,
      roles: r,
      people: p,
      records: rec,
      sessions: s,
      log: [],
    };
    const facts = { required: 0, inDate: 0, expired: 0, dueSoon: 0, missing: 0 };
    for (const person of activePeople(M)) {
      const row = personSummary(M, person);
      facts.required += row.total;
      facts.inDate += row.ok + row.soon;
      facts.expired += row.over;
      facts.dueSoon += row.soon;
      facts.missing += row.none;
    }
    return facts;
  };
}
