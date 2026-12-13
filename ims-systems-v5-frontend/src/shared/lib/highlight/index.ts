/**
 * "Go to analytics and highlight" (N2): after a save, the tiles that moved
 * are outlined and show "+1" for a few seconds, on the page you are on or
 * the one you are taken to (`?changed=risks.open:30:31,risks.total:40:41`).
 */
import { deltaTone, type MetricDelta } from "../metrics";
import "./highlight.css";

export type ChangedMetric = Pick<MetricDelta, "key" | "from" | "to">;

export function changedParam(deltas: readonly ChangedMetric[]): string {
  return deltas.map((d) => `${d.key}:${d.from}:${d.to}`).join(",");
}

export function changedUrl(page: string, deltas: readonly ChangedMetric[], extra: Record<string, string> = {}): string {
  const params = new URLSearchParams({ changed: changedParam(deltas), ...extra });
  return `${page}?${params.toString()}`;
}

const METRIC_KEY = /^[A-Za-z0-9_.-]+$/;

export function parseChanged(value: string | null | undefined): ChangedMetric[] {
  if (!value) return [];
  return value
    .split(",")
    .map((part) => {
      const [key, from, to] = part.split(":");
      const a = Number(from);
      const b = Number(to);
      // Keys go into a selector: letters, digits, dots and dashes only.
      return key && METRIC_KEY.test(key) && Number.isFinite(a) && Number.isFinite(b)
        ? { key, from: a, to: b }
        : null;
    })
    .filter((d): d is ChangedMetric => d !== null);
}

function deltaText(d: ChangedMetric): string {
  const diff = d.to - d.from;
  return `${diff > 0 ? "+" : ""}${diff}`;
}

export const HIGHLIGHT_MS = 9_000;

/**
 * Outline each `[data-metric]` tile that changed and add a "+1" pill.
 * Returns how many tiles were found (0: the page has not rendered them yet).
 */
export function applyHighlights(
  root: ParentNode,
  deltas: readonly ChangedMetric[],
  ms: number = HIGHLIGHT_MS
): number {
  const touched: HTMLElement[] = [];
  for (const d of deltas) {
    const el = METRIC_KEY.test(d.key)
      ? root.querySelector<HTMLElement>(`[data-metric="${d.key}"]`)
      : null;
    if (!el) continue;
    const tone = deltaTone(d);
    el.classList.add("ims-changed", `ims-changed-${tone}`);
    el.setAttribute("aria-description", `Changed from ${d.from} to ${d.to}`);
    if (getComputedStyle(el).position === "static") el.style.position = "relative";
    el.querySelectorAll(".ims-delta").forEach((p) => p.remove());
    const pill = document.createElement("span");
    pill.className = `ims-delta ims-delta-${tone}`;
    pill.setAttribute("aria-hidden", "true");
    pill.textContent = deltaText(d);
    el.appendChild(pill);
    touched.push(el);
  }
  if (touched[0] && typeof touched[0].scrollIntoView === "function") {
    touched[0].scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  setTimeout(() => {
    for (const el of touched) {
      el.classList.remove("ims-changed", "ims-changed-good", "ims-changed-bad", "ims-changed-neutral");
      el.removeAttribute("aria-description");
      el.querySelectorAll(".ims-delta").forEach((p) => p.remove());
    }
  }, ms);
  return touched.length;
}
