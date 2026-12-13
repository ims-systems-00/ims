/**
 * ALICE live evals. Pick the golden set with --set (default documents):
 *   pnpm eval:alice --set=documents   (same as pnpm eval:alice-docs)
 *   pnpm eval:alice --set=risks
 * Other flags (--only, --category, --out) pass through to the set.
 */
const set = process.argv.find((a) => a.startsWith("--set="))?.slice(6) ?? "documents";
const runners: Record<string, () => Promise<unknown>> = {
  documents: () => import("./eval-alice-docs"),
  risks: () => import("./eval-alice-risks"),
};
const run = runners[set];
if (!run) {
  console.error(`Unknown set "${set}". Use one of: ${Object.keys(runners).join(", ")}`);
  process.exit(2);
}
void run();
