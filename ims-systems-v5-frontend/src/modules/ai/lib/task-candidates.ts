/**
 * Which list items in an ALICE answer get a "Create task" button.
 *
 * Only top-level items that read as an action ("Review…", "Schedule…",
 * "**Fix first:** Calibrate…") qualify, and at most MAX_TASK_ITEMS per answer.
 * Lists of facts ("AUD-001 — Loading bay audit, 2 open NCs") get none.
 */
export const MAX_TASK_ITEMS = 3;
export const TASK_ITEM_ATTR = "data-alice-task";

const ACTION_VERBS = [
  "add", "agree", "align", "appoint", "approve", "archive", "arrange", "assess", "assign", "audit",
  "book", "brief", "build", "calibrate", "carry", "chase", "check", "clarify", "clean", "clear",
  "close", "collect", "communicate", "complete", "conduct", "confirm", "consider", "contact",
  "create", "define", "deliver", "develop", "document", "draft", "embed", "ensure", "escalate",
  "establish", "evaluate", "extend", "fill", "finalise", "finalize", "fit", "fix", "follow",
  "gather", "hold", "identify", "implement", "improve", "inspect", "install", "introduce",
  "investigate", "issue", "label", "link", "log", "maintain", "make", "map", "monitor", "move",
  "nominate", "notify", "obtain", "order", "organise", "organize", "plan", "prepare", "prioritise",
  "prioritize", "provide", "publish", "raise", "record", "reduce", "refresh", "remind", "remove",
  "repair", "replace", "report", "request", "reset", "resolve", "restore", "retrain", "review",
  "revise", "rewrite", "run", "schedule", "send", "set", "share", "sign", "start", "submit",
  "test", "track", "train", "update", "upload", "validate", "verify", "write",
];
const VERB = new RegExp(`^(${ACTION_VERBS.join("|")})\\b`, "i");

/** "Fix first: Calibrate…", "1) Review…", "Next step — Book…" → the action part. */
function actionPart(text: string): string {
  const t = text.trim().replace(/^[\d.)\-–—\s]+/, "");
  const labelled = /^[^.:—–]{1,40}[:—–]\s*(.+)$/s.exec(t);
  return labelled ? labelled[1]!.trim() : t;
}

export function isActionableItem(text: string): boolean {
  const t = text.trim();
  if (t.length < 12 || t.length > 400) return false;
  return VERB.test(t) || VERB.test(actionPart(t));
}

type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hProperties?: Record<string, unknown> };
};

function textOf(node: MdNode): string {
  if (typeof node.value === "string") return node.value;
  return (node.children ?? []).map(textOf).join("");
}

/** remark plugin: marks up to MAX_TASK_ITEMS actionable top-level list items. */
export function remarkTaskCandidates() {
  return (tree: MdNode) => {
    let marked = 0;
    for (const block of tree.children ?? []) {
      if (block.type !== "list") continue;
      for (const item of block.children ?? []) {
        if (marked >= MAX_TASK_ITEMS) return;
        const lead = (item.children ?? []).find((c) => c.type === "paragraph");
        if (!lead || !isActionableItem(textOf(lead))) continue;
        item.data = { ...item.data, hProperties: { ...item.data?.hProperties, [TASK_ITEM_ATTR]: "1" } };
        marked += 1;
      }
    }
  };
}
