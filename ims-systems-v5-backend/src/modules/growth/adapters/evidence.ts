import { createTenderCaseRepository } from "../../tender/repositories/tender-case.repository";
import { createTenderCertificateRepository } from "../../tender/repositories/tender-certificate.repository";
import { createTrainingCompetencyRepository } from "../../training/repositories/training-competency.repository";
import { createTrainingPersonRepository } from "../../training/repositories/training-person.repository";
import { createTrainingRecordRepository } from "../../training/repositories/training-record.repository";
import type { GrowthEvidencePort } from "../ports";

/** Day a record lapses. Competencies with no renewal period never lapse. */
export function validUntil(date: string, months: number): string {
  if (!months) return "9999-12-31";
  const [y, m, d] = date.slice(0, 10).split("-").map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)
  ).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

export function createGrowthEvidenceAdapter(): GrowthEvidencePort {
  const certificates = createTenderCertificateRepository();
  const cases = createTenderCaseRepository();
  const competencies = createTrainingCompetencyRepository();
  const people = createTrainingPersonRepository();
  const records = createTrainingRecordRepository();
  return {
    async load(organizationId, competences) {
      const [certs, studies, comps, persons, rows] = await Promise.all([
        certificates.list(organizationId),
        cases.list(organizationId),
        competencies.list(organizationId, { includeArchived: false }),
        people.list(organizationId),
        records.list(organizationId),
      ]);
      const active = new Set(
        persons
          .filter((p) => p.status === "Active" && !p.external)
          .map((p) => p.id)
      );
      return {
        certificates: certs.map((c) => ({
          id: c.id,
          name: c.name,
          standard: c.standard ?? "",
          kind: c.kind ?? "certificate",
          coverType: c.coverType ?? "",
          coverAmount: c.coverAmount ?? null,
          grade: c.grade ?? "",
          expires: c.expires?.slice(0, 10) || null,
        })),
        cases: studies.map((c) => ({
          id: c.id,
          text: [c.title, c.sector, c.summary, ...(c.tags ?? [])].join(" "),
        })),
        competences,
        competentPeople: (key, onDay) => {
          const comp = comps.find((c) => c.key === key || c.id === key);
          if (!comp) return 0;
          return new Set(
            rows
              .filter(
                (r) =>
                  (r.cid === comp.key || r.cid === comp.id) &&
                  !r.toVerify &&
                  active.has(r.personId) &&
                  validUntil(r.date, comp.months) >= onDay
              )
              .map((r) => r.personId)
          ).size;
        },
      };
    },
  };
}
