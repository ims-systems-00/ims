/**
 * ALICE live evals. Pick the golden set with --set (default documents):
 *   pnpm eval:alice --set=documents   (same as pnpm eval:alice-docs)
 *   pnpm eval:alice --set=risks
 *   pnpm eval:alice --set=audits
 *   pnpm eval:alice --set=inventory
 *   pnpm eval:alice --set=suppliers
 *   pnpm eval:alice --set=training
 *   pnpm eval:alice --set=legal
 *   pnpm eval:alice --set=reviews   (also --dry-run, --smoke, --max-tokens, --price-in/--price-out)
 *   pnpm eval:alice --set=tasks     (the same cost controls)
 * Other flags (--only, --category, --out) pass through to the set.
 */
const set = process.argv.find((a) => a.startsWith("--set="))?.slice(6) ?? "documents";
const runners: Record<string, () => Promise<unknown>> = {
  documents: () => import("./eval-alice-docs"),
  risks: () => import("./eval-alice-risks"),
  audits: () => import("./eval-alice-audits"),
  inventory: () => import("./eval-alice-inventory"),
  suppliers: () => import("./eval-alice-suppliers"),
  training: () => import("./eval-alice-training"),
  legal: () => import("./eval-alice-legal"),
  reviews: () => import("./eval-alice-reviews"),
  tasks: () => import("./eval-alice-tasks"),
};
const run = runners[set];
if (!run) {
  console.error(`Unknown set "${set}". Use one of: ${Object.keys(runners).join(", ")}`);
  process.exit(2);
}
void run();
