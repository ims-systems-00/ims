/**
 * Records that fall due inside the forecast window. Pure, no IO.
 * Mirrors the rules in collectors-aggregate, so a forecast lapse is exactly
 * what the next Sync after that date would count as out of date.
 */
import type { ScheduleRow } from "../../inventory/types";
import {
  activePeople,
  addDays,
  findCompetency,
  isoDate,
  latestRecord,
  matrixRow,
} from "../../training/lib/training-rules";
import type { TrainingModel } from "../../training/types";
import type { UpcomingLapse } from "../types";

type Window = { today: string; to: string };

const nextDay = (day: string) => isoDate(addDays(day, 1));

/** A planned session this person is booked on, before the record runs out. */
function renewalBooked(
  model: TrainingModel,
  personId: string,
  compIds: Array<string | undefined>,
  before: string,
  today: string
): boolean {
  return model.sessions.some(
    (s) =>
      s.status === "Planned" &&
      s.date >= today &&
      s.date <= before &&
      compIds.includes(s.cid) &&
      s.attendees.includes(personId) &&
      s.rsvp?.[personId]?.status !== "declined"
  );
}

export function trainingLapses(
  model: TrainingModel,
  { today, to }: Window
): UpcomingLapse[] {
  const now = new Date(`${today}T00:00:00Z`);
  const groups = new Map<string, UpcomingLapse>();
  const add = (
    type: string,
    cid: string,
    day: string,
    title: (n: number) => string,
    effect: UpcomingLapse["effect"] = "lost"
  ) => {
    const id = `${type}:${cid}:${day}`;
    const count = (groups.get(id)?.count ?? 0) + 1;
    groups.set(id, {
      id,
      type,
      day,
      count,
      effect,
      // Counts only: individuals are never named.
      title: title(count),
      resource: "training",
      href: "/training",
    });
  };
  const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

  for (const person of activePeople(model)) {
    for (const cell of matrixRow(model, person, now)) {
      if (cell.req.level !== "mandatory" || !cell.next) continue;
      if (cell.st !== "ok" && cell.st !== "soon") continue;
      const day = nextDay(cell.next);
      if (day <= today || day > to) continue;
      const comp = cell.req.comp;
      if (
        renewalBooked(model, person.id, [comp.id, comp.key, cell.req.cid], cell.next, today)
      ) {
        continue;
      }
      const title = (n: number) => `${comp.name} expires for ${people(n)}`;
      add("training.competence", comp.id, day, title);
      if (comp.evidence === "Licence / card") {
        add("training.licence", comp.id, day, title);
      }
    }
  }

  const induction = findCompetency(model, "induction");
  const inductionDays = model.settings?.inductionDays ?? 14;
  for (const person of activePeople(model)) {
    if (!person.start) continue;
    const due = isoDate(addDays(person.start, inductionDays));
    const day = nextDay(due);
    if (day <= today || day > to) continue;
    if (induction) {
      if (latestRecord(model, person.id, induction.id)) continue;
      if (renewalBooked(model, person.id, [induction.id, induction.key], due, today)) {
        continue;
      }
    }
    add(
      "training.induction",
      "induction",
      day,
      (n) => `Induction overdue for ${people(n)}`,
      "added"
    );
  }
  return [...groups.values()];
}

const ASSET_TYPES: Array<{
  type: string;
  category: string;
  checkName?: string;
}> = [
  { type: "asset.loler", category: "Lifting equipment" },
  { type: "asset.puwer", category: "Production machinery" },
  {
    type: "asset.calibration",
    category: "Measuring & test equipment",
    checkName: "Calibration",
  },
  { type: "fire.test", category: "Fire & safety" },
];

export function inventoryLapses(
  rows: ScheduleRow[],
  { today, to }: Window
): UpcomingLapse[] {
  return rows.flatMap((row) => {
    if (!row.nextDue || (row.state !== "ok" && row.state !== "soon")) return [];
    const day = nextDay(row.nextDue);
    if (day <= today || day > to) return [];
    const spec = ASSET_TYPES.find(
      (s) =>
        s.category === row.category &&
        (!s.checkName || s.checkName === row.checkName)
    );
    if (!spec) return [];
    return [
      {
        id: `${spec.type}:${row.assetId}:${row.checkName}`,
        type: spec.type,
        day,
        count: 1,
        effect: "lost" as const,
        title: `${row.checkName} overdue: ${row.name}`,
        resource: "inventory",
        href: "/inventory",
      },
    ];
  });
}
