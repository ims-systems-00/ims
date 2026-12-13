/**
 * Won work register: every contract the business has won, through iMS OS or
 * added by hand. Each records what the buyer asked for, so Won work shows which
 * evidence won which revenue, and Business value sees which revenue rests on
 * which evidence. Ported from growth/won/contracts.js.
 */

import { extractRequirements } from "./requirement-rules";
import { TYPE } from "./trust-documents";

const DAY = 864e5;
const d = (x: string | Date) => (x instanceof Date ? x : new Date(x));

const MODULE_KEYS: Record<string, string> = {
  training: "Training and competence records",
  incidents: "Incident and RIDDOR history",
  risks: "Risk assessments",
  loler: "LOLER inspection records",
};
export const requirementLabel = (k: string) => TYPE[k]?.label || MODULE_KEYS[k] || k;
export const isRequirementKey = (k: string) => !!(TYPE[k] || MODULE_KEYS[k]);

export const HOW = {
  tender: "Public tender",
  framework: "Framework call-off",
  direct: "Direct award",
  renewal: "Renewal or extension",
  questionnaire: "Supplier questionnaire",
  private: "Private tender",
} as const;
export type HowWon = keyof typeof HOW;

export type WonContract = {
  id: string;
  buyer: string;
  title: string;
  how: HowWon;
  source: "tender" | "manual";
  start: string;
  end: string;
  wonOn: string;
  totalValue: number;
  annualValue: number;
  requires: string[];
  otherRequirements: string[];
  sector: string | null;
  reference: string | null;
  tenderId: string | null;
  addedAt: string;
  archived?: boolean;
};

export function suggestRequirements(text = "") {
  return extractRequirements(text).map((r) => ({
    key: r.key,
    label: requirementLabel(r.key),
    minAmount: r.minAmount || null,
    mandatory: r.mandatory,
  }));
}

const num = (v: unknown): number | null => {
  if (v === "" || v == null) return null;
  const n = +String(v).replace(/[£,\s]/g, "");
  return Number.isFinite(n) && n >= 0 && n < 1e11 ? n : null;
};

export type ContractInput = {
  buyer?: unknown;
  title?: unknown;
  start?: unknown;
  end?: unknown;
  wonOn?: unknown;
  totalValue?: unknown;
  annualValue?: unknown;
  how?: unknown;
  source?: unknown;
  requires?: unknown;
  otherRequirements?: unknown;
  sector?: unknown;
  reference?: unknown;
  tenderId?: unknown;
};

/** Validates and normalises one contract; value as total or annual. */
export function normaliseContract(
  input: ContractInput = {},
  { now = new Date(), id }: { now?: Date; id?: string } = {}
): { contract: WonContract; errors?: undefined } | { errors: Record<string, string>; contract?: undefined } {
  const e: Record<string, string> = {};
  const s = (v: unknown) => String(v ?? "").trim();
  const buyer = s(input.buyer).slice(0, 160);
  const title = s(input.title).slice(0, 200);
  if (!buyer) e.buyer = "Who is the customer?";
  if (!title) e.title = "What is the contract for?";
  const start = s(input.start);
  const end = s(input.end);
  const wonOn = s(input.wonOn) || start;
  if (!start || isNaN(Date.parse(start))) e.start = "Add the start date";
  if (!end || isNaN(Date.parse(end))) e.end = "Add the end date";
  else if (start && d(end) < d(start)) e.end = "The end date is before the start";
  const total = num(input.totalValue);
  const annual = num(input.annualValue);
  if (total == null && annual == null) e.value = "Enter the total or annual value";
  const how = s(input.how) || "tender";
  if (!(how in HOW)) e.how = "Choose how it was won";
  if (Object.keys(e).length) return { errors: e };
  const years = Math.max(Math.round(((+d(end) - +d(start) + DAY) / (365.25 * DAY)) * 12) / 12, 1 / 12);
  const requires = [...new Set(([] as unknown[]).concat(input.requires || []).map(String).filter(isRequirementKey))].slice(0, 30);
  const other = ([] as unknown[])
    .concat(input.otherRequirements || [])
    .map((x) => s(x).slice(0, 120))
    .filter(Boolean)
    .slice(0, 20);
  return {
    contract: {
      id: id || `c-${Math.random().toString(36).slice(2, 10)}`,
      buyer,
      title,
      how: how as HowWon,
      source: input.source === "tender" ? "tender" : "manual",
      start,
      end,
      wonOn,
      totalValue: total ?? Math.round(annual! * years),
      annualValue: annual ?? Math.round(total! / years),
      requires,
      otherRequirements: other,
      sector: s(input.sector).slice(0, 80) || null,
      reference: s(input.reference).slice(0, 80) || null,
      tenderId: input.tenderId ? s(input.tenderId) : null,
      addedAt: d(now).toISOString(),
    },
  };
}

const sum = (a: number[]) => a.reduce((s, x) => s + (+x || 0), 0);

/** The year's total, which evidence won what, and renewals due. */
export function wonSummary(contracts: WonContract[] = [], { now = new Date(), from = null }: { now?: Date; from?: string | null } = {}) {
  const since = from ? d(from) : new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const live = contracts.filter((c) => !c.archived);
  const thisYear = live.filter((c) => d(c.wonOn || c.start) >= since && d(c.wonOn || c.start) <= now);
  const by = new Map<string, { key: string; label: string; contracts: number; totalValue: number; annualValue: number }>();
  for (const c of live)
    for (const k of c.requires || []) {
      const x = by.get(k) || { key: k, label: requirementLabel(k), contracts: 0, totalValue: 0, annualValue: 0 };
      x.contracts++;
      x.totalValue += c.totalValue;
      x.annualValue += c.annualValue;
      by.set(k, x);
    }
  const ending = live
    .filter((c) => d(c.end) >= now && d(c.end) <= new Date(+now + 365 * DAY))
    .sort((a, b) => +d(a.end) - +d(b.end));
  const running = live.filter((c) => d(c.end) >= now);
  return {
    thisYear: {
      count: thisYear.length,
      totalValue: sum(thisYear.map((c) => c.totalValue)),
      viaIMS: thisYear.filter((c) => c.source === "tender").length,
      added: thisYear.filter((c) => c.source === "manual").length,
    },
    live: {
      count: running.length,
      annualValue: sum(running.filter((c) => d(c.start) <= now).map((c) => c.annualValue)),
    },
    wonIt: [...by.values()].sort((a, b) => b.totalValue - a.totalValue),
    renewals: ending.map((c) => ({
      id: c.id,
      buyer: c.buyer,
      title: c.title,
      end: c.end,
      annualValue: c.annualValue,
      daysLeft: Math.ceil((+d(c.end) - +now) / DAY),
    })),
    noRequirements: live.filter((c) => !c.requires?.length && !c.otherRequirements?.length).map((c) => c.id),
  };
}

export type ValueContract = {
  id: string;
  buyer: string;
  title: string;
  annualValue: number;
  start: string;
  end: string;
  requires: string[];
  source: "growth" | "manual";
};

/** Contracts in the shape Business value expects. */
export const toValueContracts = (contracts: WonContract[]): ValueContract[] =>
  contracts
    .filter((c) => !c.archived)
    .map((c) => ({
      id: c.id,
      buyer: c.buyer,
      title: c.title,
      annualValue: c.annualValue,
      start: c.start,
      end: c.end,
      requires: c.requires || [],
      source: c.source === "tender" ? "growth" : "manual",
    }));
