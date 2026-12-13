/**
 * What buyer wording asks for (certifications, schemes, insurance levels,
 * policies). Every key matches a Trust Centre document type, so matching is a
 * lookup. Ported from growth/opportunities/requirements.js.
 */

export type RequirementHit = {
  key: string;
  label: string;
  mandatory: boolean;
  evidence: string;
  minAmount?: number | null;
};

const RULES: Array<{ key: string; label: string; re: RegExp }> = [
  { key: "iso9001", label: "ISO 9001", re: /\bISO[\s-]?9001\b|quality management (system|accreditation)/i },
  { key: "iso14001", label: "ISO 14001", re: /\bISO[\s-]?14001\b|environmental management system/i },
  { key: "iso45001", label: "ISO 45001", re: /\bISO[\s-]?45001\b|OHSAS[\s-]?18001/i },
  { key: "iso27001", label: "ISO 27001", re: /\bISO(\/IEC)?[\s-]?27001\b/i },
  { key: "cyberEssentialsPlus", label: "Cyber Essentials Plus", re: /cyber essentials\s*plus|CE\+/i },
  { key: "cyberEssentials", label: "Cyber Essentials", re: /cyber essentials(?!\s*plus)/i },
  { key: "ssip", label: "SSIP accreditation", re: /\bSSIP\b|\bCHAS\b|constructionline|safecontractor|\bSMAS\b|acclaim accreditation/i },
  { key: "carbonReductionPlan", label: "Carbon reduction plan", re: /carbon reduction plan|PPN\s?0?6\/21|net zero (plan|commitment)/i },
  { key: "modernSlavery", label: "Modern slavery statement", re: /modern slavery/i },
  { key: "socialValue", label: "Social value", re: /social value/i },
  { key: "gdpr", label: "Data protection policy", re: /\bGDPR\b|data protection (policy|act)/i },
  { key: "safeguarding", label: "Safeguarding policy", re: /safeguarding/i },
  { key: "dbs", label: "DBS checks", re: /\bDBS\b|disclosure and barring/i },
  { key: "loler", label: "LOLER inspections", re: /\bLOLER\b|lifting operations and lifting equipment/i },
  { key: "gasSafe", label: "Gas Safe registration", re: /gas safe/i },
  { key: "niceic", label: "NICEIC or NAPIT", re: /\bNICEIC\b|\bNAPIT\b/i },
  { key: "accounts", label: "Financial accounts", re: /(audited|annual|statutory) accounts|financial (standing|statements)|turnover of at least/i },
];

const INS: Array<[string, string, RegExp]> = [
  ["publicLiability", "Public liability insurance", /public liability/i],
  ["employersLiability", "Employers' liability insurance", /employers'?\s*liability/i],
  ["professionalIndemnity", "Professional indemnity insurance", /professional indemnity|\bPI\b(?= (cover|insurance))/i],
  ["productLiability", "Product liability insurance", /product liability/i],
];

const MONEY = /£\s?([\d,.]+)\s*(m|million|mn|k|thousand)?/i;

function amountNear(text: string, idx: number, len = 0): number | null {
  const after = text.slice(idx + len, idx + len + 140).split(/(?<=[.;])\s/)[0] ?? "";
  const before = text.slice(Math.max(0, idx - 40), idx);
  const m =
    after.match(MONEY) ?? before.match(new RegExp(MONEY.source + "[^£]*$", "i"));
  if (!m) return null;
  let v = parseFloat(m[1]!.replace(/,/g, ""));
  const u = (m[2] || "").toLowerCase();
  if (u.startsWith("m")) v *= 1e6;
  else if (u.startsWith("k") || u.startsWith("t")) v *= 1e3;
  return v >= 1e5 ? v : null;
}

const mandatoryNear = (text: string, idx: number) =>
  /must|mandatory|required|minimum|essential|pass\/fail|shall/i.test(
    text.slice(Math.max(0, idx - 120), idx + 120)
  );

export function extractRequirements(text = ""): RequirementHit[] {
  const t = String(text);
  const out = new Map<string, RequirementHit>();
  for (const r of RULES) {
    const m = t.match(r.re);
    if (!m || m.index === undefined) continue;
    if (r.key === "cyberEssentials" && out.has("cyberEssentialsPlus")) continue;
    out.set(r.key, { key: r.key, label: r.label, mandatory: mandatoryNear(t, m.index), evidence: m[0] });
  }
  for (const [key, label, re] of INS) {
    const m = t.match(re);
    if (!m || m.index === undefined) continue;
    out.set(key, {
      key,
      label,
      mandatory: mandatoryNear(t, m.index),
      minAmount: amountNear(t, m.index, m[0].length),
      evidence: m[0],
    });
  }
  return [...out.values()];
}
