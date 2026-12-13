/**
 * Evidence-type classification for existing documents.
 *
 * ALICE gets the document name, folder path and purpose only (never file
 * contents) and proposes a Relyable evidence type. An admin confirms every
 * suggestion before it counts. The keyword rules are the fallback when ALICE
 * is not configured or returns nothing usable.
 */
import {
  DOCUMENT_EVIDENCE_CHOICES,
  DOCUMENT_EVIDENCE_LABELS,
  isDocumentEvidenceType,
  type DocumentEvidenceKind,
  type EvidenceCandidate,
  type EvidenceClassification,
} from "../types";

type Rule = { type: DocumentEvidenceKind; test: RegExp; reason: string };

/** Ordered: the first match wins, so specific rules come before broad ones. */
const RULES: Rule[] = [
  {
    type: "fin.insurance.el",
    test: /employer'?s?'?\s*liab|\bel\s*(insurance|cert|policy)|\bELI\b/i,
    reason: "Name mentions employers' liability",
  },
  {
    type: "fin.insurance.pl",
    test: /public\s*liab|\bpl\s*(insurance|cert|policy)|\bPLI\b/i,
    reason: "Name mentions public liability",
  },
  {
    type: "fire.risk.assessment",
    test: /fire\s*risk|\bFRA\b/i,
    reason: "Name mentions fire risk assessment",
  },
  {
    type: "cert.iso45001",
    test: /iso\s*-?\s*45001/i,
    reason: "Name mentions ISO 45001",
  },
  {
    type: "cert.iso14001",
    test: /iso\s*-?\s*14001/i,
    reason: "Name mentions ISO 14001",
  },
  {
    type: "cert.iso9001",
    test: /iso\s*-?\s*9001/i,
    reason: "Name mentions ISO 9001",
  },
  {
    type: "cert.cyberessentials",
    test: /cyber\s*essentials/i,
    reason: "Name mentions Cyber Essentials",
  },
  {
    type: "cert.ssip",
    test: /\bSSIP\b|\bCHAS\b|safe\s*contractor|constructionline|\bSMAS\b|acclaim/i,
    reason: "Name mentions an SSIP scheme",
  },
  {
    type: "supplier.modern-slavery",
    test: /modern\s*slavery/i,
    reason: "Name mentions modern slavery",
  },
  {
    type: "asset.loler",
    test: /\bLOLER\b|thorough\s*examination/i,
    reason: "Name mentions LOLER",
  },
  {
    type: "asset.calibration",
    test: /calibrat/i,
    reason: "Name mentions calibration",
  },
  {
    type: "fleet.olicence",
    test: /operator'?s?\s*licen[cs]e|\bO-?licen[cs]e\b/i,
    reason: "Name mentions an operator licence",
  },
  {
    type: "food.hygiene",
    test: /food\s*hygiene|food\s*safety\s*cert|\bFHRS\b/i,
    reason: "Name mentions food hygiene",
  },
  {
    type: "infosec.dpo",
    test: /data\s*protection\s*officer|\bDPO\b/i,
    reason: "Name mentions a data protection officer",
  },
  {
    // Last: "health and safety" appears in many procedure names, so require "policy".
    type: "policy.hs",
    test: /(health\s*(&|and)\s*safety|\bH\s*&\s*S\b|\bHSE?\b)[^/]*\bpolicy\b|\bpolicy\b[^/]*(health\s*(&|and)\s*safety|\bH\s*&\s*S\b)/i,
    reason: "Name mentions a health and safety policy",
  },
];

/** Keyword match on the document name, then its folder path. */
export function classifyByRules(
  candidate: EvidenceCandidate
): EvidenceClassification | null {
  for (const rule of RULES) {
    if (rule.test.test(candidate.name)) {
      return {
        id: candidate.id,
        type: rule.type,
        confidence: 0.7,
        reason: rule.reason,
      };
    }
  }
  const context = `${candidate.repositoryName} / ${candidate.path}`;
  for (const rule of RULES) {
    if (rule.test.test(context)) {
      return {
        id: candidate.id,
        type: rule.type,
        confidence: 0.4,
        reason: rule.reason.replace("Name", "Folder"),
      };
    }
  }
  return null;
}

export const ALICE_EVIDENCE_SYSTEM_PROMPT = [
  "You are ALICE, classifying an organisation's controlled documents as evidence for a supplier reliability rating.",
  "You only see each document's file name, folder path and purpose. You never see its contents, so be cautious.",
  "For every document pick exactly one type from the allowed list, or \"none\" when it is not one of them.",
  "Most documents (procedures, forms, minutes, templates, records) are \"none\". Only pick a type when the name clearly identifies that document.",
  "A health and safety policy is the organisation's overall H&S policy statement, not every H&S procedure.",
  "Insurance types need the certificate or schedule itself, not a claim form.",
  "Reply with JSON only: {\"items\":[{\"id\":\"…\",\"type\":\"…\",\"confidence\":0.0-1.0,\"reason\":\"short reason\"}]}",
].join("\n");

export function buildAliceEvidencePrompt(candidates: EvidenceCandidate[]): string {
  const allowed = DOCUMENT_EVIDENCE_CHOICES.map(
    (type) => `- ${type}: ${DOCUMENT_EVIDENCE_LABELS[type]}`
  ).join("\n");
  const docs = candidates.map((c) => ({
    id: c.id,
    name: c.name,
    path: [c.repositoryName, c.path].filter(Boolean).join(" / "),
    purpose: c.purpose,
  }));
  return `ALLOWED TYPES\n${allowed}\n\nDOCUMENTS\n${JSON.stringify(docs)}`;
}

function extractJson(raw: string): unknown {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

/** Keeps only rows for ids we asked about, with an allowed type. */
export function parseAliceEvidenceReply(
  raw: string,
  askedIds: ReadonlySet<string>
): EvidenceClassification[] {
  const parsed = extractJson(raw) as { items?: unknown } | null;
  const items = Array.isArray(parsed?.items) ? parsed.items : [];
  const seen = new Set<string>();
  const out: EvidenceClassification[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const row = item as {
      id?: unknown;
      type?: unknown;
      confidence?: unknown;
      reason?: unknown;
    };
    const id = typeof row.id === "string" ? row.id : "";
    if (!askedIds.has(id) || seen.has(id)) continue;
    if (!isDocumentEvidenceType(row.type)) continue;
    seen.add(id);
    const confidence = Number(row.confidence);
    out.push({
      id,
      type: row.type,
      confidence: Number.isFinite(confidence)
        ? Math.max(0, Math.min(1, confidence))
        : 0.5,
      reason:
        typeof row.reason === "string" ? row.reason.trim().slice(0, 240) : "",
    });
  }
  return out;
}
