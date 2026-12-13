/**
 * Fit score. Code sets it; ALICE only explains it.
 *
 *   score = 100 × Σ(weight × credit) / Σ weight − 15 × missing mandatories
 *   weight: mandatory 3, desirable 1
 *   credit: met 1, partial 0.5, missing or unknown 0
 *
 * No number is given below MIN_KNOWN assessed requirements.
 */
import type {
  EvidenceModel,
  FitReason,
  FitResult,
  NoticeRequirement,
} from "../types";
import { hasTerm } from "./match";

export const FIT_VERSION = "1";
export const MIN_KNOWN = 3;
const PENALTY = 15;
const GRADES = ["bronze", "silver", "gold", "platinum"];

const gbp = (n: number): string =>
  n >= 1e6
    ? `£${Number((n / 1e6).toFixed(2))}m`
    : `£${Math.round(n).toLocaleString("en-GB")}`;
const squash = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const EVIDENCE = "/tender?view=evidence";
type Verdict = Pick<FitReason, "state" | "text" | "evidence">;

function assess(
  r: NoticeRequirement,
  m: EvidenceModel,
  onDay: string
): Verdict {
  const unknown = (text: string): Verdict => ({
    state: "unknown",
    text,
    evidence: null,
  });
  const missing = (text: string): Verdict =>
    r.orEquivalent
      ? unknown(`${text}. An equivalent is accepted: check what you can show`)
      : { state: "missing", text, evidence: null };
  const verdict = (
    state: "met" | "partial" | "missing",
    text: string,
    label: string,
    href = EVIDENCE
  ): Verdict => ({ state, text, evidence: { label, href } });
  // Nothing recorded of this kind says nothing about what they hold. This
  // also covers older records saved before certificates had a kind.
  const none = (kind: string) => !m.certificates.some((c) => c.kind === kind);
  const valid = (c: EvidenceModel["certificates"][number]) =>
    Boolean(c.expires && c.expires >= onDay);

  if (r.type === "certificate") {
    const n = r.label.match(/\d{4,5}/)?.[0];
    if (!n) return unknown(`${r.label}: check by hand`);
    const held = m.certificates.filter(
      (c) =>
        c.kind === "certificate" &&
        new RegExp(`\\b${n}\\b`).test(`${c.name} ${c.standard}`)
    );
    const ok = held.find(valid);
    if (ok)
      return verdict("met", `${r.label}: held, valid to ${ok.expires}`, ok.name);
    const undated = held.find((c) => !c.expires);
    if (undated)
      return unknown(`${r.label}: held, but no expiry date is recorded`);
    return held.length
      ? verdict(
          "missing",
          `${r.label}: your certificate expires ${held[0]!.expires}, before the deadline`,
          held[0]!.name
        )
      : none("certificate")
        ? unknown(`${r.label}: no certificates are recorded yet`)
        : missing(`${r.label}: not in your certificates`);
  }

  if (r.type === "insurance") {
    const want = squash(r.label);
    const held = m.certificates.filter(
      (c) =>
        c.kind === "insurance" &&
        squash(c.coverType || c.name).includes(want)
    );
    if (!held.length)
      return none("insurance")
        ? unknown(`${r.label}: no insurance is recorded yet`)
        : missing(`${r.label}: no policy recorded`);
    const live = held
      .filter(valid)
      .sort((a, b) => (b.coverAmount ?? -1) - (a.coverAmount ?? -1))[0];
    if (!live)
      return held.some((c) => !c.expires)
        ? unknown(`${r.label}: held, but no expiry date is recorded`)
        : verdict(
            "missing",
            `${r.label}: your policy expires before the deadline`,
            held[0]!.name
          );
    if (r.amount === undefined)
      return verdict("met", `${r.label}: held, valid to ${live.expires}`, live.name);
    if (live.coverAmount === null)
      return unknown(`${r.label} ${gbp(r.amount)}: your cover amount is not recorded`);
    return live.coverAmount >= r.amount
      ? verdict(
          "met",
          `${r.label} ${gbp(r.amount)}: you hold ${gbp(live.coverAmount)}`,
          live.name
        )
      : verdict(
          "missing",
          `${r.label} ${gbp(r.amount)}: you hold ${gbp(live.coverAmount)}`,
          live.name
        );
  }

  if (r.type === "accreditation") {
    const want = squash(r.label);
    const held = m.certificates.filter((c) =>
      ` ${squash(`${c.name} ${c.standard}`)} `.includes(` ${want} `)
    );
    const ok = held.find(valid);
    if (!ok)
      return held.some((c) => !c.expires)
        ? unknown(`${r.label}: held, but no expiry date is recorded`)
        : held.length
          ? verdict(
              "missing",
              `${r.label}: expires before the deadline`,
              held[0]!.name
            )
          : none("accreditation")
            ? unknown(`${r.label}: no accreditations are recorded yet`)
            : missing(`${r.label}: not in your accreditations`);
    if (!r.grade) return verdict("met", `${r.label}: held`, ok.name);
    const have = GRADES.indexOf(ok.grade.toLowerCase());
    if (have < 0)
      return unknown(`${r.label} ${r.grade}: your level is not recorded`);
    return have >= GRADES.indexOf(r.grade.toLowerCase())
      ? verdict("met", `${r.label} ${r.grade}: you hold ${ok.grade}`, ok.name)
      : verdict("partial", `${r.label} ${r.grade}: you hold ${ok.grade}`, ok.name);
  }

  if (r.type === "competence") {
    const link = m.competences.find((c) => hasTerm(r.label, c.term));
    if (!link)
      return unknown(`${r.label}: not linked to a training competency`);
    const n = m.competentPeople(link.competencyKey, onDay);
    const need = r.amount ?? 1;
    const text = `${r.label}: ${need} needed, ${n} verified and in date`;
    const state = n >= need ? "met" : n > 0 ? "partial" : "missing";
    return verdict(state, text, "Training matrix", "/training");
  }

  if (r.type === "experience") {
    const hit = m.cases.find((c) => hasTerm(c.text, r.label));
    return hit
      ? verdict(
          "partial",
          `${r.label}: a case study mentions this, check it is comparable`,
          "Case studies",
          "/tender?view=library"
        )
      : unknown(`${r.label}: no case study mentions this`);
  }

  return unknown(`${r.label}${r.amount ? ` ${gbp(r.amount)}` : ""}: check by hand`);
}

export function scoreFit(
  requirements: NoticeRequirement[],
  model: EvidenceModel,
  deadline: string
): FitResult {
  const onDay = deadline.slice(0, 10);
  const reasons: FitReason[] = requirements.map((r) => ({
    ...assess(r, model, onDay),
    level: r.level,
    quote: r.quote,
  }));
  const known = reasons.filter((r) => r.state !== "unknown").length;
  let score: number | null = null;
  if (known >= MIN_KNOWN) {
    let got = 0;
    let all = 0;
    let missed = 0;
    for (const r of reasons) {
      const w = r.level === "mandatory" ? 3 : 1;
      all += w;
      got += w * (r.state === "met" ? 1 : r.state === "partial" ? 0.5 : 0);
      if (r.level === "mandatory" && r.state === "missing") missed += 1;
    }
    score = Math.max(
      0,
      Math.min(100, Math.round((100 * got) / all - PENALTY * missed))
    );
  }
  return { version: FIT_VERSION, score, known, total: reasons.length, reasons };
}
