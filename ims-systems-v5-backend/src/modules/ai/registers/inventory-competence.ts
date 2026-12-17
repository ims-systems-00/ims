/**
 * Who may sign an inventory check, joined across three sources:
 *
 * - Inventory settings: the competent-persons list. For a gated check
 *   (`requiresCompetence`) with a non-empty list, the app refuses a record
 *   signed by anyone not on it (assertCompetentPerson). That is the only hard
 *   rule; everything else here is a concern ALICE reports.
 * - Training: people and competencies whose `covers` include the asset
 *   category, judged with the Training module's own `isCompetent`.
 * - ASL suppliers: calibration labs, judged with the shared lab rule
 *   (supplier/lib/calibration-labs.ts), and listed firms.
 *
 * Training and suppliers each need their own read permission. A source the
 * user cannot read is listed under `notChecked`; nothing is inferred from it.
 * Nothing here writes. Names match exactly, ignoring case; near matches are
 * offered as "did you mean", never treated as the same person.
 */
import type { Authorizer, SecurityIdentity } from "../../../security";
import { daysUntil, toIsoDate, type InventoryRulesContext } from "../../inventory/lib/inventory-rules";
import type { InventoryCheckDef } from "../../inventory/types";
import { calibrationLabVerdict, CALIBRATION_LAB_CATEGORY } from "../../supplier/lib/calibration-labs";
import { createAslSupplierRepository } from "../../supplier/repositories/asl-supplier.repository";
import type { AslSupplier } from "../../supplier/types";
import { addMonths, isCompetent, isoDate, latestRecord } from "../../training/lib/training-rules";
import { createTrainingCompetencyRepository } from "../../training/repositories/training-competency.repository";
import { createTrainingPersonRepository } from "../../training/repositories/training-person.repository";
import { createTrainingRecordRepository } from "../../training/repositories/training-record.repository";
import type { TrainingModel, TrainingPerson } from "../../training/types";
import { allows } from "./service";

export type CompetenceSources = {
  /** null: the user cannot read Training. */
  training: TrainingModel | null;
  /** null: the user cannot read suppliers. */
  suppliers: AslSupplier[] | null;
  notChecked: string[];
};

export const TRAINING_NOT_CHECKED = "Training: you cannot read Training records, so competencies were not checked.";
export const SUPPLIERS_NOT_CHECKED = "Suppliers: you cannot read the approved supplier list, so calibration labs and listed firms were not checked.";

export const COMPETENCE_NOTE =
  "Only the competent-persons list is enforced by the app (for gated checks, when the list is in use). Training and " +
  "supplier findings are concerns to raise, not blocks. Training counts any competency whose 'covers' includes the " +
  "asset category, so check the competency named fits the check (an operator licence is not examiner competence). " +
  "Names are matched exactly, ignoring case; a 'didYouMean' is a different spelling, not proof it is the same person.";

/** Read Training and suppliers if the user may; never writes. */
export async function loadCompetenceSources(
  authorizer: Authorizer,
  identity: SecurityIdentity,
  organizationId: string
): Promise<CompetenceSources> {
  const [canTraining, canSuppliers] = await Promise.all([
    allows(authorizer, identity, "training"),
    allows(authorizer, identity, "suppliers"),
  ]);
  const [training, suppliers] = await Promise.all([
    canTraining ? loadTraining(organizationId) : Promise.resolve(null),
    canSuppliers ? createAslSupplierRepository().listAllLive(organizationId) : Promise.resolve(null),
  ]);
  return {
    training,
    suppliers,
    notChecked: [...(training ? [] : [TRAINING_NOT_CHECKED]), ...(suppliers ? [] : [SUPPLIERS_NOT_CHECKED])],
  };
}

/** The parts of the Training model isCompetent uses, read like the Training service does. */
async function loadTraining(organizationId: string): Promise<TrainingModel> {
  const [competencies, people, records] = await Promise.all([
    createTrainingCompetencyRepository().list(organizationId, { includeArchived: true }),
    createTrainingPersonRepository().list(organizationId),
    createTrainingRecordRepository().list(organizationId),
  ]);
  return { org: "", settings: {} as TrainingModel["settings"], competencies, roles: [], people, records, sessions: [] };
}

// ── names ───────────────────────────────────────────────────────────────────

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const loose = (s: string) => norm(s).replace(/[^a-z0-9]/g, "");

const FILLER = new Set(["ltd", "limited", "plc", "llp", "services", "service", "the", "and", "group", "company", "co"]);
const significant = (s: string) => new Set(s.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !FILLER.has(w)));

/** Exact (case-insensitive) match, plus near spellings to offer. */
export function matchName<T>(name: string, items: T[], nameOf: (t: T) => string): { exact: T | null; near: T[] } {
  const n = norm(name);
  const exact = items.find((i) => norm(nameOf(i)) === n) ?? null;
  if (exact) return { exact, near: [] };
  const l = loose(name);
  const last = n.split(" ").at(-1) ?? "";
  const near = items.filter((i) => {
    const o = norm(nameOf(i));
    const ol = loose(o);
    if (!l || !ol) return false;
    if (ol === l || ol.includes(l) || l.includes(ol)) return true;
    if (last.length >= 3 && !FILLER.has(last) && o.split(" ").at(-1) === last) return true;
    // Firms: two significant words in common ("Albion Lifting Ltd" ~ "Albion Lifting Services").
    const mine = significant(n);
    return [...significant(o)].filter((w) => mine.has(w)).length >= 2;
  });
  return { exact: null, near: near.slice(0, 3) };
}

export const isCalibrationCheck = (def: Pick<InventoryCheckDef, "name">) => /calibrat/i.test(def.name);

// ── standings ───────────────────────────────────────────────────────────────

export type TrainingStanding = {
  person: string;
  status: string;
  leaver: boolean;
  competentNow: boolean;
  reason: string;
  /** No Training competency covers the category at all. */
  noCompetencyForCategory: boolean;
  holds: Array<{ competency: string; expires: string | null; valid: boolean }>;
  /** Earliest expiry among the competencies that make them competent now. */
  lapsesOn: string | null;
  lapsesInDays?: number;
};

export function trainingStanding(M: TrainingModel, person: TrainingPerson, category: string, at: Date): TrainingStanding {
  const verdict = isCompetent(M, person.id, category, at);
  const comps = (M.competencies || []).filter((c) => (c.covers || []).includes(category));
  const holds = comps.flatMap((c) => {
    const r = latestRecord(M, person.id, c.id);
    if (!r) return [];
    const expires = c.months ? isoDate(addMonths(new Date(r.date), c.months)) : null;
    return [{ competency: c.name, expires, valid: !expires || daysUntil(expires, at) >= 0 }];
  });
  const validExpiries = holds.filter((h) => h.valid).map((h) => h.expires);
  // Competent until the LAST valid competency lapses (any one covering competency is enough).
  const lapsesOn = validExpiries.length && !validExpiries.includes(null) ? (validExpiries as string[]).sort().at(-1)! : null;
  return {
    person: person.name,
    status: person.status,
    leaver: person.status === "Leaver",
    competentNow: verdict.ok && comps.length > 0,
    reason: verdict.reason,
    noCompetencyForCategory: comps.length === 0,
    holds,
    lapsesOn: verdict.ok ? lapsesOn : null,
    ...(verdict.ok && lapsesOn ? { lapsesInDays: daysUntil(lapsesOn, at) } : {}),
  };
}

export type SupplierStanding = {
  supplier: string;
  reference: string;
  category: string;
  status: string;
  /** Only for calibration checks. */
  approvedCalibrationLab?: boolean;
  labReason?: string;
  ukasExpiry?: string | null;
};

export function supplierStanding(s: AslSupplier, calibration: boolean, todayIso: string): SupplierStanding {
  const base = { supplier: s.name, reference: s.reference, category: String(s.cat), status: s.status };
  if (!calibration) return base;
  const v = calibrationLabVerdict(s, todayIso);
  return { ...base, approvedCalibrationLab: v.approved, ...(v.approved ? {} : { labReason: v.reason }), ukasExpiry: v.ukasExpiry };
}

// ── verdict for one name on one check ───────────────────────────────────────

export type SignerVerdict = {
  name: string;
  /** null: the check is not gated, or the list is empty (no gate). */
  onCompetentPersonsList: boolean | null;
  /** Would the app accept a record of this check signed by this name? */
  appAccepts: boolean;
  verdict: "blocked" | "ok" | "concerns" | "not_verified";
  concerns: string[];
  training?: TrainingStanding;
  supplier?: SupplierStanding;
  didYouMean?: string[];
  note?: string;
};

export function signerVerdict(input: {
  name: string;
  def: InventoryCheckDef;
  category: string;
  ctx: Pick<InventoryRulesContext, "competentPersons" | "leadDays">;
  sources: CompetenceSources;
  at: Date;
  /** When the check is next due (overdue: today). */
  dueIso?: string | null;
}): SignerVerdict {
  const { name, def, category, ctx, sources, at } = input;
  const todayIso = toIsoDate(at);
  const gated = Boolean(def.requiresCompetence) && ctx.competentPersons.length > 0;
  const listMatch = matchName(name, ctx.competentPersons, (p) => p);
  const listed = gated ? Boolean(listMatch.exact) : null;
  const concerns: string[] = [];
  const didYouMean = new Set<string>();
  if (listed === false) {
    concerns.push(`Not on the inventory competent-persons list, so the app will refuse a ${def.name} record signed by "${name.trim()}".`);
    listMatch.near.forEach((n) => didYouMean.add(n));
  }

  let training: TrainingStanding | undefined;
  let supplier: SupplierStanding | undefined;
  if (sources.training) {
    const m = matchName(name, sources.training.people, (p) => p.name);
    if (m.exact) {
      training = trainingStanding(sources.training, m.exact, category, at);
      if (training.leaver) concerns.push(`${training.person} is a leaver in Training.`);
      else if (training.noCompetencyForCategory) concerns.push(`No Training competency covers ${category}, so Training cannot confirm competence.`);
      else if (!training.competentNow) concerns.push(`No valid Training competency for ${category} (${training.reason}).`);
      else if (training.lapsesOn) {
        const due = input.dueIso && input.dueIso > todayIso ? input.dueIso : null;
        if (due && training.lapsesOn < due) concerns.push(`Their competency lapses on ${training.lapsesOn}, before this check is due (${due}).`);
        else if ((training.lapsesInDays ?? 9999) <= ctx.leadDays) concerns.push(`Their competency lapses on ${training.lapsesOn}, within ${ctx.leadDays} days.`);
      }
    } else m.near.forEach((p) => didYouMean.add(p.name));
  }
  if (sources.suppliers) {
    const m = matchName(name, sources.suppliers, (s) => s.name);
    if (m.exact) {
      supplier = supplierStanding(m.exact, isCalibrationCheck(def), todayIso);
      if (supplier.approvedCalibrationLab === false) concerns.push(`Not an approved calibration lab: ${supplier.labReason}.`);
      else if (supplier.approvedCalibrationLab === undefined && supplier.status !== "Approved" && supplier.status !== "Conditional") {
        concerns.push(`Supplier status is ${supplier.status}, not Approved.`);
      }
    } else if (!training) m.near.forEach((s) => didYouMean.add(s.name));
  }
  const bothChecked = Boolean(sources.training && sources.suppliers);
  const found = Boolean(training || supplier);
  if (!found && bothChecked) concerns.push("Not found in Training or the approved supplier list, so competence could not be confirmed.");
  // Confirmed only by a valid Training competency or the approved-lab rule. A firm on the ASL is
  // approved as a supplier, but nothing here shows its accreditation covers this check.
  const verified = Boolean(training?.competentNow) || supplier?.approvedCalibrationLab === true;
  const firmNote =
    supplier && !training && supplier.approvedCalibrationLab === undefined && !concerns.length
      ? `${supplier.supplier} is an ${supplier.status.toLowerCase()} supplier (${supplier.category}). Training does not cover outside firms: check their accreditation covers ${def.name}.`
      : undefined;

  const appAccepts = listed !== false;
  const verdict: SignerVerdict["verdict"] = !appAccepts ? "blocked" : concerns.length ? "concerns" : verified ? "ok" : "not_verified";
  return {
    name: name.trim(),
    onCompetentPersonsList: listed,
    appAccepts,
    verdict,
    concerns,
    ...(training ? { training } : {}),
    ...(supplier ? { supplier } : {}),
    ...(didYouMean.size ? { didYouMean: [...didYouMean] } : {}),
    ...(firmNote ? { note: firmNote } : {}),
  };
}

/** Training people (active) who are competent now for the category. */
export function trainedFor(M: TrainingModel, category: string, at: Date, listed: string[]): Array<TrainingStanding & { onCompetentPersonsList: boolean }> {
  const set = new Set(listed.map(norm));
  return M.people
    .filter((p) => p.status !== "Leaver")
    .map((p) => trainingStanding(M, p, category, at))
    .filter((s) => s.competentNow)
    .map((s) => ({ ...s, onCompetentPersonsList: set.has(norm(s.person)) }));
}

/** Every calibration-category supplier, approved or not, with the reason. */
export function calibrationLabs(suppliers: AslSupplier[], at: Date): SupplierStanding[] {
  const todayIso = toIsoDate(at);
  return suppliers.filter((s) => s.cat === CALIBRATION_LAB_CATEGORY).map((s) => supplierStanding(s, true, todayIso));
}

/** The supplier standing to show: the calibration one if any check is a calibration. */
function supplierOf(per: Array<{ check: string; v: SignerVerdict }>): SupplierStanding | undefined {
  return (per.find((p) => p.v.supplier && /calibrat/i.test(p.check)) ?? per.find((p) => p.v.supplier))?.v.supplier;
}

// ── organisation-wide gaps (analytics_inventory competence_coverage) ────────

export type CoverageRow = {
  tag: string;
  assetId: string;
  category: string;
  def: InventoryCheckDef;
  state: string;
  nextDue: string | null;
  lastBy: string | null;
  lastDate: string | null;
};

export type CoverageGap = {
  kind:
    | "no_list"
    | "no_verified_signer"
    | "listed_not_found"
    | "listed_leaver"
    | "listed_no_valid_training"
    | "listed_lapsing"
    | "listed_lab_not_approved"
    | "signed_by_unlisted"
    | "signed_by_leaver"
    | "lab_ukas_expired";
  detail: string;
  check?: string;
  category?: string;
  person?: string;
  assets?: string[];
};

export function competenceCoverage(input: {
  rows: CoverageRow[];
  ctx: Pick<InventoryRulesContext, "competentPersons" | "leadDays">;
  sources: CompetenceSources;
  at: Date;
}) {
  const { rows, ctx, sources, at } = input;
  const todayIso = toIsoDate(at);
  const gatedRows = rows.filter((r) => r.def.requiresCompetence);
  const listInUse = ctx.competentPersons.length > 0;
  const gaps: CoverageGap[] = [];

  // Gated checks in use, one entry per category + check.
  const byCheck = new Map<string, { category: string; def: InventoryCheckDef; rows: CoverageRow[] }>();
  for (const r of gatedRows) {
    const k = `${r.category}\u0000${r.def.name}`;
    const e = byCheck.get(k) ?? { category: r.category, def: r.def, rows: [] };
    e.rows.push(r);
    byCheck.set(k, e);
  }

  // Each listed name, judged against every gated check in use.
  const listed = ctx.competentPersons.map((name) => {
    const per = [...byCheck.values()].map((c) => ({
      check: c.def.name,
      category: c.category,
      v: signerVerdict({ name, def: c.def, category: c.category, ctx, sources, at }),
    }));
    const first = per[0]?.v;
    const isPerson = Boolean(first?.training);
    const isSupplier = Boolean(first?.supplier);
    const covers = per.filter((p) => (p.v.training?.competentNow ?? false) || p.v.supplier?.approvedCalibrationLab === true);
    return { name, per, isPerson, isSupplier, covers, didYouMean: first?.didYouMean };
  });

  if (!listInUse) {
    for (const c of byCheck.values()) {
      gaps.push({
        kind: "no_list",
        check: c.def.name,
        category: c.category,
        assets: c.rows.map((r) => r.tag),
        detail: `The competent-persons list is empty, so anyone can sign ${c.def.name} for ${c.category}.`,
      });
    }
  } else {
    for (const l of listed) {
      if (!l.per.length) continue;
      const v = l.per[0]!.v;
      if (sources.training && sources.suppliers && !l.isPerson && !l.isSupplier) {
        gaps.push({
          kind: "listed_not_found",
          person: l.name,
          detail: `${l.name} is on the competent-persons list but is not in Training or the approved supplier list.${l.didYouMean?.length ? ` Did you mean ${l.didYouMean.join(" or ")}?` : ""}`,
        });
      }
      if (v.training?.leaver) {
        gaps.push({ kind: "listed_leaver", person: l.name, detail: `${l.name} is on the competent-persons list but is a leaver in Training.` });
      } else if (l.isPerson && !l.covers.length) {
        const withComp = l.per.filter((p) => !p.v.training?.noCompetencyForCategory);
        if (withComp.length) {
          gaps.push({
            kind: "listed_no_valid_training",
            person: l.name,
            detail: `${l.name} is on the competent-persons list but holds no valid Training competency for any gated check in use (${withComp.map((p) => p.category).join(", ")}).`,
          });
        }
      }
      for (const p of l.per) {
        const t = p.v.training;
        if (t?.competentNow && t.lapsesOn && (t.lapsesInDays ?? 9999) <= ctx.leadDays) {
          gaps.push({
            kind: "listed_lapsing",
            person: l.name,
            category: p.category,
            detail: `${l.name}'s competency for ${p.category} lapses on ${t.lapsesOn} (in ${t.lapsesInDays} days).`,
          });
        }
        // Only labs: a listed firm of another kind (e.g. a lifting examiner) is not a calibration gap.
        if (p.v.supplier?.approvedCalibrationLab === false && p.v.supplier.category === CALIBRATION_LAB_CATEGORY) {
          gaps.push({
            kind: "listed_lab_not_approved",
            person: l.name,
            check: p.check,
            category: p.category,
            detail: `${l.name} is listed but is not an approved calibration lab: ${p.v.supplier.labReason}.`,
          });
        }
      }
    }
    // A gated check in use with no listed signer that Training or the lab rule confirms.
    for (const c of byCheck.values()) {
      const verified = listed.filter((l) => l.covers.some((p) => p.check === c.def.name && p.category === c.category));
      const unverifiedFirms = listed.filter((l) => l.isSupplier && !l.isPerson && !isCalibrationCheck(c.def));
      const checkable = Boolean(sources.training) && (!isCalibrationCheck(c.def) || Boolean(sources.suppliers));
      if (!verified.length && checkable) {
        const noComp = !(sources.training!.competencies || []).some((k) => (k.covers || []).includes(c.category));
        gaps.push({
          kind: "no_verified_signer",
          check: c.def.name,
          category: c.category,
          assets: c.rows.map((r) => r.tag),
          detail:
            (noComp
              ? `No Training competency covers ${c.category}, so nobody on the competent-persons list can be confirmed competent for ${c.def.name}${isCalibrationCheck(c.def) ? " (and no listed approved calibration lab)" : ""}. Consider adding one in Training.`
              : `No one on the competent-persons list is confirmed competent for ${c.def.name} (${c.category}) by Training${isCalibrationCheck(c.def) ? " or as an approved calibration lab" : ""}.`) +
            (unverifiedFirms.length ? ` Listed firms (${unverifiedFirms.map((l) => l.name).join(", ")}) may cover it; check their accreditation.` : ""),
        });
      }
    }
  }

  // Last records signed by someone not listed, or by a leaver.
  const unlisted = new Map<string, { person: string; check: string; category: string; assets: string[] }>();
  for (const r of gatedRows) {
    if (!r.lastBy || !listInUse) continue;
    if (matchName(r.lastBy, ctx.competentPersons, (p) => p).exact) continue;
    const k = `${norm(r.lastBy)}\u0000${r.def.name}\u0000${r.category}`;
    const e = unlisted.get(k) ?? { person: r.lastBy.trim(), check: r.def.name, category: r.category, assets: [] };
    e.assets.push(r.tag);
    unlisted.set(k, e);
  }
  for (const u of unlisted.values()) {
    const t = sources.training ? matchName(u.person, sources.training.people, (p) => p.name).exact : null;
    const st = t ? trainingStanding(sources.training!, t, u.category, at) : null;
    gaps.push({
      kind: "signed_by_unlisted",
      person: u.person,
      check: u.check,
      category: u.category,
      assets: u.assets,
      detail:
        `The last ${u.check} on ${u.assets.join(", ")} was signed by ${u.person}, who is not on the competent-persons list.` +
        (st ? ` Training: ${st.competentNow ? "competent" : st.reason}.` : ""),
    });
  }
  if (sources.training) {
    const leavers = new Map<string, string[]>();
    for (const r of gatedRows) {
      if (!r.lastBy) continue;
      const p = matchName(r.lastBy, sources.training.people, (x) => x.name).exact;
      if (p?.status === "Leaver") leavers.set(p.name, [...(leavers.get(p.name) ?? []), `${r.tag} ${r.def.name}`]);
    }
    for (const [person, checks] of leavers) {
      gaps.push({ kind: "signed_by_leaver", person, assets: checks, detail: `${person} (a leaver) signed the last record of ${checks.join(", ")}.` });
    }
  }

  // Calibration labs the organisation relies on whose UKAS schedule has run out.
  const labs = sources.suppliers ? calibrationLabs(sources.suppliers, at) : null;
  for (const lab of labs ?? []) {
    if ((lab.status === "Approved" || lab.status === "Conditional") && lab.approvedCalibrationLab === false && /expired/.test(lab.labReason ?? "")) {
      gaps.push({ kind: "lab_ukas_expired", person: lab.supplier, detail: `${lab.supplier} is ${lab.status} on the ASL but its ${lab.labReason}, so the app no longer offers it as a calibration lab.` });
    }
  }

  // Trained people not on the list (for information: they could be added).
  const trainedNotListed = sources.training
    ? [...new Set([...byCheck.values()].map((c) => c.category))].flatMap((category) =>
        trainedFor(sources.training!, category, at, ctx.competentPersons)
          .filter((s) => !s.onCompetentPersonsList)
          .map((s) => ({ person: s.person, category, holds: s.holds.filter((h) => h.valid).map((h) => h.competency), lapsesOn: s.lapsesOn }))
      )
    : null;

  return {
    gatedChecksInUse: [...byCheck.values()].map((c) => ({
      check: c.def.name,
      category: c.category,
      assets: c.rows.length,
      overdueOrNever: c.rows.filter((r) => r.state === "overdue" || r.state === "never").length,
    })),
    listInUse,
    competentPersons: listed.map((l) => ({
      name: l.name,
      kind: l.isPerson ? "training_person" : l.isSupplier ? "supplier" : sources.training && sources.suppliers ? "not_found" : "not_checked",
      confirmedFor: l.covers.map((p) => `${p.check} (${p.category})`),
      ...(supplierOf(l.per) ? { supplier: supplierOf(l.per) } : {}),
    })),
    gaps,
    ...(labs ? { calibrationLabs: labs } : {}),
    ...(trainedNotListed ? { trainedNotListed } : {}),
    todayIso,
  };
}
