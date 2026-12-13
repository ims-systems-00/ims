/** Non-component helpers for the Growth Engine screens. */
import type { PassportSection } from "../engine-types";

/** Rating bands in theme colours: A–B success, C warning, D–E destructive. */
const BAND_COLOUR: Record<string, string> = {
  A: "var(--won)",
  B: "color-mix(in oklab, var(--won) 80%, var(--play))",
  C: "var(--play)",
  D: "color-mix(in oklab, var(--play) 45%, var(--miss))",
  E: "var(--miss)",
};
export const bandColour = (band: string | null | undefined) => (band && BAND_COLOUR[band]) || "var(--mute)";

export const scoreColor = (n: number) => (n >= 80 ? "var(--won)" : n >= 60 ? "var(--play)" : "var(--miss)");

/** The prototype's result toast: a title and a line or two, gone after 5.5 s. */
export function geToast(title: string, lines: string[] = []) {
  const root = document.createElement("div");
  root.className = "ge";
  const t = document.createElement("div");
  t.className = "toast";
  t.setAttribute("role", "status");
  const b = document.createElement("b");
  b.textContent = title;
  t.append(b);
  for (const l of lines) {
    const p = document.createElement("p");
    p.textContent = l;
    t.append(p);
  }
  root.append(t);
  document.body.append(root);
  window.setTimeout(() => root.remove(), 5500);
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Compliance Passport section names, as the passport shows them. */
export const SECTION_LABEL: Record<PassportSection, string> = {
  rating: "Relyable rating",
  compliance: "Live compliance",
  certifications: "Certifications and schemes",
  insurance: "Insurance",
  policies: "Policies and statements",
  entries: "Entries",
};
