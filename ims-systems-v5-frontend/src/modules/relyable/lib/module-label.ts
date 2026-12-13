export function moduleLabel(id: string): string {
  switch (id) {
    case "documents":
      return "Documents";
    case "training":
      return "Training";
    case "inventory":
      return "Inventory";
    case "suppliers":
      return "Suppliers";
    case "incidents":
      return "Incident management";
    case "audits":
      return "Audits & reviews";
    default:
      return "Public record";
  }
}

/** One line on what a module's row is scored on, shown when it is opened. */
export function moduleSummary(id: string): string | null {
  switch (id) {
    case "documents":
      return "Published policies with review dates, and company certificates such as ISO, insurance and food hygiene.";
    case "training":
      return "Mandatory competencies, licences, inductions and policy acknowledgements that are in date.";
    case "inventory":
      return "Equipment checks in date: LOLER, PUWER, calibration and fire safety equipment.";
    case "suppliers":
      return "Critical suppliers approved on your Approved Supplier List.";
    case "incidents":
      return "Incidents resolved within their priority's target time (P1 7 days, P2 14, P3 30, P4 60) over the last 12 months. Resolving an overdue one counts for half. Injuries and dangerous occurrences also need an investigation with a root cause. An open incident counts once it is resolved or passes its target, so raising one never lowers your rating, and neither does having none.";
    case "audits":
      return "Completed management reviews.";
    default:
      return null;
  }
}

/** "9 of 32 resolved on time": the records behind an aggregate. */
export function itemProgress(item: {
  type: string;
  progress?: { ok: number; total: number } | null;
}): string | null {
  if (!item.progress || item.progress.total <= 0) return null;
  const { ok, total } = item.progress;
  const what =
    item.type === "incident.handling" ? "resolved on time" : "in date";
  return `${ok} of ${total} ${what}`;
}

/** Why an item shows no points, when that needs saying. */
export function itemNote(item: {
  type: string;
  available: boolean;
  max: number;
}): string | null {
  if (!item.available) return "Not recorded in iMS yet, so it doesn't count";
  if (item.max > 0) return null;
  if (item.type === "incident.handling") {
    return "Scored once an incident is resolved or passes its target";
  }
  return "Optional: counts once added";
}
