/**
 * Where each hover-card line opens. Routes are a frontend concern, so the
 * server sends only `key`; unknown keys fall back to the module's page.
 * Hubs open the view that lists the items; list pages open as they are.
 */
const LINKS: Record<string, Record<string, string>> = {
  documents: { "*": "/documents" },
  compliance: { "*": "/compliance/live" },
  tender: { "*": "/tender" },
  inventory: {
    "*": "/inventory",
    overdueChecks: "/inventory?view=schedule",
    dueSoon: "/inventory?view=schedule",
    quarantined: "/inventory?view=register",
  },
  training: { "*": "/training?view=matrix" },
  risks: { "*": "/risks" },
  incidents: { "*": "/incidents" },
  audits: { "*": "/audits/internal" },
  reviews: { "*": "/management-reviews" },
  ofi: { "*": "/ofi" },
  suppliers: {
    "*": "/suppliers",
    docsExpired: "/suppliers?view=documents",
    docsMissing: "/suppliers?view=documents",
    docsExpiring: "/suppliers?view=documents",
    evalsOverdue: "/suppliers?view=evaluations",
  },
  tasks: { "*": "/tasks" },
  "growth-won": { "*": "/growth/won" },
  "growth-tenders": { "*": "/growth/tenders" },
  "growth-questionnaires": { "*": "/growth/questionnaires" },
  "growth-trust": { "*": "/growth/trust" },
};

export function lineHref(moduleId: string, key: string): string | undefined {
  const links = LINKS[moduleId];
  return links?.[key] ?? links?.["*"];
}
