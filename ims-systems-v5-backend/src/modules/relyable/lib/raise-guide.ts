/**
 * "What would raise it" as tasks: for each evidence type, what the user does,
 * where, and why it counts. Pure: no IO.
 *
 * Only types some iMS module actually produces evidence for are listed. A type
 * missing here can never be completed in the app, so it is never suggested.
 */
import type {
  RelyableRaiseAction,
  RelyableRaiseItItem,
  RelyableRaiseState,
} from "../types";

type Destination =
  /** Company certificate: opens the upload dialog with the type chosen. */
  | { kind: "certificate" }
  /** A published document an admin marks as this evidence type. */
  | { kind: "document" }
  | { kind: "link"; missing: string; partial: string };

type Guide = {
  /** Lower-case noun for sentences: "employers' liability insurance certificate". */
  noun: string;
  to: Destination;
  /** What to do when nothing is held yet. */
  how: string;
  /** Titles and help for a partly met aggregate; {gap}, {ok}, {total} are filled in. */
  missingTitle?: string;
  partialTitle?: string;
  partialHow?: string;
};

const cert = (noun: string, how: string): Guide => ({
  noun,
  to: { kind: "certificate" },
  how,
});

const CERT_HOW =
  "Add the certificate from your certification body, with its expiry date.";

export const RAISE_GUIDE: Record<string, Guide> = {
  "cert.iso45001": cert("ISO 45001 certificate", CERT_HOW),
  "cert.iso9001": cert("ISO 9001 certificate", CERT_HOW),
  "cert.iso14001": cert("ISO 14001 certificate", CERT_HOW),
  "cert.ssip": cert(
    "SSIP accreditation",
    "Add your CHAS, SafeContractor, Constructionline or other SSIP certificate, with its expiry date."
  ),
  "cert.cyberessentials": cert("Cyber Essentials certificate", CERT_HOW),
  "cert.regulator": cert(
    "regulator registration",
    "Add your registration certificate from your regulator (for example CQC or Ofsted)."
  ),
  "fin.insurance.el": cert(
    "employers' liability insurance certificate",
    "Add the current certificate from your insurer, with the cover amount and expiry date."
  ),
  "fin.insurance.pl": cert(
    "public liability insurance certificate",
    "Add the current certificate from your insurer, with the cover amount and expiry date."
  ),
  "fire.risk.assessment": cert(
    "fire risk assessment",
    "Add your latest fire risk assessment. Use its next review date as the expiry date."
  ),
  "food.hygiene": cert(
    "food hygiene rating certificate",
    "Add your food hygiene rating certificate from the local authority."
  ),
  "fleet.olicence": cert(
    "operator licence",
    "Add your goods vehicle operator licence from the Traffic Commissioner."
  ),

  "policy.hs": {
    noun: "health and safety policy",
    to: { kind: "document" },
    missingTitle: "Publish your health and safety policy",
    how: "Publish it in Documents and set its evidence type to \"Health and safety policy\".",
    partialTitle: "Review your health and safety policy",
    partialHow: "Its review date has passed. Review it and set the next review date.",
  },
  "supplier.modern-slavery": {
    noun: "modern slavery statement",
    to: { kind: "document" },
    missingTitle: "Publish your modern slavery statement",
    how: "Publish it in Documents and set its evidence type to \"Modern slavery statement\".",
    partialTitle: "Review your modern slavery statement",
    partialHow: "Its review date has passed. Review it and set the next review date.",
  },
  "infosec.dpo": {
    noun: "data protection officer appointment",
    to: { kind: "document" },
    missingTitle: "Record your data protection officer",
    how: "Publish the appointment letter in Documents and set its evidence type to \"Data protection officer appointment\".",
    partialTitle: "Review your data protection officer appointment",
    partialHow: "Its review date has passed. Review it and set the next review date.",
  },

  "training.competence": {
    noun: "mandatory competencies",
    to: {
      kind: "link",
      missing: "/training?view=roles",
      partial: "/training?view=matrix&gaps=1",
    },
    missingTitle: "Set up mandatory training for your roles",
    how: "Add your people and roles in Training, then mark the competencies each role must hold.",
    partialTitle: "Renew {gap} lapsed mandatory {competencies}",
    partialHow: "{ok} of {total} are in date. Record the training or upload the certificates.",
  },
  "training.licence": {
    noun: "licences",
    to: {
      kind: "link",
      missing: "/training?view=courses",
      partial: "/training?view=matrix&gaps=1",
    },
    missingTitle: "Record licences such as forklift or CSCS cards",
    how: "Add the licence as a competency with evidence \"Licence / card\" and make it mandatory for the roles that need it.",
    partialTitle: "Update {gap} missing or expired {licences}",
    partialHow: "{ok} of {total} required licences are in date.",
  },
  "training.induction": {
    noun: "inductions",
    to: {
      kind: "link",
      missing: "/training?view=courses",
      partial: "/training?view=matrix&gaps=1",
    },
    missingTitle: "Record inductions for new starters",
    how: "Add an induction competency in Training and record it for each new starter.",
    partialTitle: "Record inductions for {gap} new {starters}",
    partialHow: "{ok} of {total} starters past their induction window have one on record.",
  },

  "asset.loler": {
    noun: "LOLER examinations",
    to: {
      kind: "link",
      missing: "/inventory?view=register&create=1",
      partial: "/inventory?view=schedule&due=over",
    },
    missingTitle: "Add your lifting equipment and its LOLER examinations",
    how: "Add lifting equipment in Inventory and record each thorough examination.",
    partialTitle: "Bring {gap} LOLER {examinations} up to date",
    partialHow: "{ok} of {total} are in date. Record the overdue examinations.",
  },
  "asset.puwer": {
    noun: "PUWER inspections",
    to: {
      kind: "link",
      missing: "/inventory?view=register&create=1",
      partial: "/inventory?view=schedule&due=over",
    },
    missingTitle: "Add your machinery and its PUWER inspections",
    how: "Add production machinery in Inventory and record each inspection.",
    partialTitle: "Bring {gap} PUWER {inspections} up to date",
    partialHow: "{ok} of {total} are in date. Record the overdue inspections.",
  },
  "asset.calibration": {
    noun: "calibrations",
    to: {
      kind: "link",
      missing: "/inventory?view=register&create=1",
      partial: "/inventory?view=schedule&due=over",
    },
    missingTitle: "Add your test equipment and its calibrations",
    how: "Add measuring and test equipment in Inventory and record each calibration.",
    partialTitle: "Bring {gap} {calibrations} up to date",
    partialHow: "{ok} of {total} are in date. Record the overdue calibrations.",
  },

  "fire.test": {
    noun: "fire safety checks",
    to: {
      kind: "link",
      missing: "/inventory?view=register&create=1",
      partial: "/inventory?view=schedule&due=over",
    },
    missingTitle: "Add your fire equipment and its checks",
    how: "Add extinguishers, alarms and other fire equipment in Inventory under \"Fire & safety\", then record each check.",
    partialTitle: "Bring {gap} fire safety {checks} up to date",
    partialHow: "{ok} of {total} are in date. Record the overdue checks.",
  },

  // Only ever shown once incidents are held (onlyWhenHeld): the advice is to
  // handle them well, never to record more.
  "incident.handling": {
    noun: "incident handling",
    to: { kind: "link", missing: "/incidents", partial: "/incidents?status=Open" },
    missingTitle: "Handle incidents within their target time",
    how: "Resolve each incident within its priority's target time (P1 7 days, P2 14, P3 30, P4 60) and record an investigation with a root cause for injuries and dangerous occurrences.",
    partialTitle: "Close out overdue incidents",
    partialHow: "{ok} of {total} scored incidents were resolved on time. Resolving an overdue one still counts for half, and recording a missing investigation restores the credit for that incident.",
  },

  "supplier.approved": {
    noun: "approved critical suppliers",
    to: {
      kind: "link",
      missing: "/suppliers?view=asl",
      partial: "/suppliers?view=asl&crit=Critical",
    },
    missingTitle: "Approve your critical suppliers",
    how: "In the Approved Supplier List, mark which suppliers are critical and approve them.",
    partialTitle: "Approve {gap} critical {suppliers}",
    partialHow: "{ok} of {total} critical suppliers are approved.",
  },

  "policy.review": {
    noun: "policy reviews",
    to: { kind: "link", missing: "/documents", partial: "/documents" },
    missingTitle: "Publish your policies with review dates",
    how: "Publish your policies in Documents and give each one a review date.",
    partialTitle: "Review {gap} overdue {policies}",
    partialHow: "{ok} of {total} published policies have a review date that has not passed.",
  },
  "policy.ack": {
    noun: "policy acknowledgements",
    to: {
      kind: "link",
      missing: "/training?view=courses",
      partial: "/training?view=matrix&gaps=1",
    },
    missingTitle: "Track who has read your key policies",
    how: "In Training, add a competency for each key policy with evidence \"Acknowledgement\" and make it mandatory for the roles that must read it.",
    partialTitle: "Collect {gap} outstanding policy {acknowledgements}",
    partialHow: "{ok} of {total} required acknowledgements are in date.",
  },
  "gov.management.review": {
    noun: "management reviews",
    to: {
      kind: "link",
      missing: "/management-reviews?create=1",
      partial: "/management-reviews",
    },
    missingTitle: "Hold a management review",
    how: "Plan a management review and complete it. Completed reviews count.",
    partialTitle: "Complete {gap} open management {reviews}",
    partialHow: "{ok} of {total} management reviews are complete.",
  },
};

/** True when some module produces evidence for this type. */
export function isActionable(type: string): boolean {
  return Object.prototype.hasOwnProperty.call(RAISE_GUIDE, type);
}

/** Singular noun for a count of one: "competencies" → "competency". */
const SINGULAR: Record<string, string> = {
  competencies: "competency",
  licences: "licence",
  starters: "starter",
  examinations: "examination",
  checks: "check",
  incidents: "incident",
  inspections: "inspection",
  calibrations: "calibration",
  policies: "policy",
  acknowledgements: "acknowledgement",
  suppliers: "supplier",
  reviews: "review",
};

function fill(
  template: string,
  progress: { ok: number; total: number } | null
): string {
  const ok = progress?.ok ?? 0;
  const total = progress?.total ?? 0;
  const gap = Math.max(0, total - ok);
  return template
    .replace(/\{gap\}/g, String(gap))
    .replace(/\{ok\}/g, String(ok))
    .replace(/\{total\}/g, String(total))
    .replace(/\{(\w+)\}/g, (_m, word: string) =>
      gap === 1 ? (SINGULAR[word] ?? word) : word
    );
}

function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export type RaiseEvidence = {
  type: string;
  status: string;
  validUntil?: string | null;
  payload?: Record<string, unknown> | null;
  disputed?: boolean;
};

/** Where an item stands on the ledger: nothing held, lapsed, or partly met. */
export function raiseState(
  type: string,
  items: RaiseEvidence[],
  now: Date
): {
  state: RelyableRaiseState;
  progress: { ok: number; total: number } | null;
  documentId: string | null;
} {
  const own = items.filter((e) => e.type === type && !e.disputed);
  const partial = own.find((e) => e.status === "partial");
  if (partial) {
    const ok = Number(partial.payload?.ok);
    const total = Number(partial.payload?.total);
    const documentId =
      typeof partial.payload?.documentId === "string"
        ? partial.payload.documentId
        : null;
    return {
      state: "partial",
      progress:
        Number.isFinite(ok) && Number.isFinite(total) && total > 0
          ? { ok, total }
          : null,
      documentId,
    };
  }
  const lapsed = own.some(
    (e) =>
      e.status === "expired" ||
      e.status === "fail" ||
      (e.validUntil != null && new Date(e.validUntil) < now)
  );
  // A removed document or certificate is written as expired: treat as missing.
  const removed = own.every((e) => e.payload?.removed === true);
  return {
    state: lapsed && !removed ? "expired" : "missing",
    progress: null,
    documentId: null,
  };
}

function actionFor(
  type: string,
  guide: Guide,
  state: RelyableRaiseState
): RelyableRaiseAction {
  const to = guide.to;
  if (to.kind === "certificate") {
    return {
      kind: "certificate",
      evidenceType: type,
      cta: state === "expired" ? "Upload renewal" : "Upload certificate",
    };
  }
  if (to.kind === "document") {
    return {
      kind: "link",
      href: "/documents",
      cta: state === "partial" ? "Open Documents" : "Go to Documents",
    };
  }
  const partial = state === "partial";
  const cta: Record<string, [string, string]> = {
    "/training": ["Set up in Training", "Open training gaps"],
    "/inventory": ["Add in Inventory", "Open overdue checks"],
    "/suppliers": ["Open supplier list", "Open critical suppliers"],
    "/management-reviews": ["Plan a review", "Open reviews"],
    "/documents": ["Go to Documents", "Open Documents"],
    "/incidents": ["Open incidents", "Review open incidents"],
  };
  const href = partial ? to.partial : to.missing;
  const base = href.split("?")[0] ?? href;
  const labels = cta[base] ?? ["Open", "Open"];
  return { kind: "link", href, cta: partial ? labels[1] : labels[0] };
}

function whyFor(item: RelyableRaiseItItem): string {
  const { requirement, holdsCap, liftsCap } = item;
  const lifts =
    liftsCap != null ? ` Adding it lifts the ${liftsCap} cap.` : "";
  if (requirement === "required") {
    if (holdsCap != null) {
      return liftsCap != null
        ? `Required for your organisation. It is the last item holding your rating at ${holdsCap}.`
        : `Required for your organisation. Until it is in place your rating cannot go above ${holdsCap}.`;
    }
    return `Required for organisations in your scope.${lifts}`;
  }
  if (requirement === "expected") {
    return `Expected for organisations like yours.${lifts}`;
  }
  return `Optional for your scope: it counts once added.${lifts}`;
}

/** Adds the task wording, destination and progress to a raise item. */
export function describeRaise(
  item: RelyableRaiseItItem,
  evidence: RaiseEvidence[],
  now: Date
): RelyableRaiseItItem {
  const guide = RAISE_GUIDE[item.type];
  if (!guide) return item;
  const { state, progress, documentId } = raiseState(item.type, evidence, now);
  let title: string;
  let how: string;
  if (state === "partial") {
    title = fill(guide.partialTitle ?? `Bring your ${guide.noun} up to date`, progress);
    how = fill(guide.partialHow ?? guide.how, progress);
  } else if (state === "expired") {
    title =
      guide.to.kind === "certificate"
        ? `Upload your renewed ${guide.noun}`
        : `Renew your ${guide.noun}`;
    how = guide.how;
  } else {
    title =
      guide.missingTitle ??
      (guide.to.kind === "certificate"
        ? `Upload your ${guide.noun}`
        : sentenceCase(guide.noun));
    how = guide.how;
  }
  return {
    ...item,
    state,
    title,
    how,
    why: whyFor(item),
    progress,
    documentId,
    action: actionFor(item.type, guide, state),
  };
}
