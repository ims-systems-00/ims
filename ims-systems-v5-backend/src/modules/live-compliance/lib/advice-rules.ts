/**
 * Advice rules — pure functions producing "do next" items from a snapshot.
 * Ids are deterministic so snooze and first-seen state survive recalculation.
 * Actions deep-link to the module screen that already does the work
 * (e.g. Training's prefilled "create session" sheet for a refresher).
 */

import type {
  AdviceItem,
  AdviceSeverity,
  ComplianceSnapshot,
  LiveStandard,
} from "../types";
import {
  AUDIT_CYCLE_WARN_DAYS,
  AUDIT_FALLBACK_MONTHS,
  FINDING_SOON_DAYS,
  INVESTIGATION_GRACE_DAYS,
  PATTERN_WINDOW_DAYS,
  ACK_TARGET,
  SOON_DAYS,
  OFI_STALE_DAYS,
  internalAuditBookings,
  nearMissPatterns,
  unauditedClauses,
} from "./clause-rules";
import { addMonthsIso, daysUntil, formatDay, plural, suggestWorkday } from "./dates";

const ALL: LiveStandard[] = ["ISO 9001", "ISO 14001", "ISO 45001"];
const ENV_OHS: LiveStandard[] = ["ISO 14001", "ISO 45001"];

/** An unresolved P1 older than this many days is flagged on its own (L23). */
export const P1_OPEN_DAYS = 7;

/** Advice warns earlier than clause health for reviews (time to prepare). */
const REVIEW_WARN_DAYS = 60;

function q(params: Record<string, string>): string {
  return `?${new URLSearchParams(params).toString()}`;
}

function severityForDue(days: number): AdviceSeverity {
  if (days < 0) return "high";
  if (days <= 14) return "med";
  return "low";
}

const SEVERITY_RANK: Record<AdviceSeverity, number> = { high: 0, med: 1, low: 2 };

export function sortAdvice(items: AdviceItem[]): AdviceItem[] {
  return [...items].sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      (a.due ?? "9999-12-31").localeCompare(b.due ?? "9999-12-31") ||
      a.id.localeCompare(b.id)
  );
}

export function buildAdvice(s: ComplianceSnapshot): AdviceItem[] {
  const out: AdviceItem[] = [];
  const inScope = (standards: LiveStandard[]) =>
    standards.filter((st) => s.standards.includes(st));
  const add = (item: AdviceItem) => {
    if (item.standards.length) out.push(item);
  };

  /* ----------------------------- Training ----------------------------- */
  if (s.training.tracked) {
    for (const g of s.training.gaps) {
      // L4 (kit competenceItem): a booking keeps the item listed, as
      // "Record result", until a Pass is recorded. Missed booking: open again.
      const bookingMissed = Boolean(g.bookedFor && daysUntil(g.bookedFor, s.today) < 0);
      if (g.booked && (g.state === "over" || g.state === "soon")) {
        const expired = g.state === "over";
        const when = g.bookedFor ? ` for ${formatDay(g.bookedFor)}` : "";
        add({
          id: `tr-${g.personId}-${g.competencyId}`,
          module: "training",
          clause: "7.2",
          standards: inScope(ALL),
          severity: expired || bookingMissed ? "high" : "med",
          due: g.bookedFor ?? g.next,
          title: `${g.personName}: ${g.competencyName} ${
            bookingMissed ? `booked${when}, no result recorded` : `booked${when}`
          }${expired ? ` (expired${g.next ? ` ${formatDay(g.next)}` : ""})` : ""}`,
          why: expired
            ? "Still not competent until the result is recorded. Keep them off tasks that need it."
            : "Record the result after the session so the new expiry date is set.",
          action: {
            type: "navigate",
            label: "Record result",
            href: `/training${q({ person: g.personId, record: g.competencyId })}`,
          },
          fix: {
            kind: "training.result",
            params: {
              personId: g.personId,
              personName: g.personName,
              competencyId: g.competencyId,
              competencyName: g.competencyName,
              bookedFor: g.bookedFor ?? null,
              expires: g.next,
            },
          },
        });
        continue;
      }
      // v2: an expired requirement with no known expiry date is still a gap.
      if (g.state === "over" || (g.state === "soon" && g.next)) {
        const n = g.next ? daysUntil(g.next, s.today) : -1;
        if (n > SOON_DAYS) continue;
        add({
          id: `tr-${g.personId}-${g.competencyId}`,
          module: "training",
          clause: "7.2",
          standards: inScope(ALL),
          severity: severityForDue(n),
          due: g.next,
          title: g.next
            ? `${g.personName}: ${g.competencyName} ${n < 0 ? "expired" : "expires"} ${formatDay(g.next)}`
            : `${g.personName}: ${g.competencyName} expired`,
          why: "ISO 7.2 needs everyone competent for their role. Book the refresher before it lapses.",
          action: {
            type: "navigate",
            label: "Book refresher",
            href: `/training${q({ createSession: "1", cid: g.competencyId, attendees: g.personId })}`,
          },
          fix: {
            kind: "training.book",
            params: {
              personId: g.personId,
              personName: g.personName,
              competencyId: g.competencyId,
              competencyName: g.competencyName,
              expires: g.next,
              suggestedDate: suggestWorkday(s.today, g.next && n >= 0 ? g.next : null),
            },
          },
        });
      }
    }
    const missingByPerson = new Map<string, { name: string; courses: string[] }>();
    for (const g of s.training.gaps) {
      if (g.state !== "none") continue;
      const entry = missingByPerson.get(g.personId) ?? { name: g.personName, courses: [] };
      entry.courses.push(g.competencyName);
      missingByPerson.set(g.personId, entry);
    }
    for (const [personId, entry] of missingByPerson) {
      add({
        id: `assign-${personId}`,
        module: "training",
        clause: "7.2",
        standards: inScope(ALL),
        severity: "med",
        due: null,
        title: `${entry.name} needs ${plural(entry.courses.length, "course")}`,
        why: entry.courses.join(", "),
        action: { type: "navigate", label: "Open training record", href: `/training${q({ person: personId })}` },
        fix: { kind: "handoff", params: { personId } },
      });
    }
    for (const role of s.training.rolesWithoutRequirements) {
      add({
        id: `role-${role.id}`,
        module: "training",
        clause: "7.2",
        standards: inScope(ALL),
        severity: "med",
        due: null,
        title: `Role "${role.name}" has no required competencies`,
        why: "Without requirements per role you cannot show competence. Set them once and new starters are assigned automatically.",
        action: { type: "navigate", label: "Set competencies", href: `/training${q({ view: "roles" })}` },
        offer: { task: "training_for_role", label: `Suggest competencies for ${role.name}`, ref: role.id },
        fix: {
          kind: "alice.approve",
          params: { task: "training_for_role", ref: role.id, subject: role.name },
        },
      });
    }
    const unverified = s.training.awaitingVerification ?? 0;
    if (unverified > 0) {
      // R2: a result entered without a verifier counts, but someone else
      // must confirm the evidence.
      add({
        id: "training-verify",
        module: "training",
        clause: "7.2",
        standards: inScope(ALL),
        severity: "low",
        due: null,
        title: `${plural(unverified, "training result")} awaiting verification`,
        why: "Someone other than the person who entered each result confirms the evidence. They still count until then.",
        action: { type: "navigate", label: "Verify results", href: `/training${q({ view: "matrix" })}` },
        fix: { kind: "training.verify", params: { count: unverified } },
      });
    }
    const support = s.training.needsSupport ?? 0;
    if (support > 0) {
      // Training Courses: every attempt used without a pass. A person decides
      // what help to give, so this hands off to Assignments (no guided fix).
      add({
        id: "training-support",
        module: "training",
        clause: "7.2",
        standards: inScope(ALL),
        severity: "med",
        due: null,
        title: `${plural(support, "person", "people")} need${support === 1 ? "s" : ""} support on a course`,
        why: "They used every attempt without reaching the pass mark. Give them help, then another attempt.",
        action: { type: "navigate", label: "Open assignments", href: `/training${q({ view: "assignments", status: "needs-support" })}` },
      });
    }
    for (const ack of s.training.acknowledgements) {
      if (!ack.required || ack.acknowledged / ack.required >= ACK_TARGET) continue;
      const outstanding = ack.required - ack.acknowledged;
      add({
        id: `ack-${ack.competencyId}`,
        module: "training",
        clause: "7.3",
        standards: inScope(ALL),
        severity: "low",
        due: null,
        title: `${plural(outstanding, "person", "people")} have not acknowledged ${ack.competencyName}`,
        why: "ISO 7.3 awareness. Chase the outstanding acknowledgements; a toolbox talk closes the gap faster.",
        action: { type: "navigate", label: "See who is outstanding", href: `/training${q({ view: "matrix" })}` },
        offer: { task: "toolbox_talk", label: "Draft a 5-minute toolbox talk on the policy", ref: ack.competencyId },
        fix: { kind: "handoff", params: { competencyId: ack.competencyId } },
      });
    }
  }

  /* ----------------------------- Inventory ---------------------------- */
  if (s.inventory.tracked) {
    const seenFailed = new Set<string>();
    for (const c of s.inventory.checks) {
      if (c.stage === "Retired") continue;
      // Open the form on THIS check (L3), not the asset's first check type.
      const href = `/inventory${q({ asset: c.assetId, tab: "checks", check: c.checkName })}`;
      if (c.lastResult === "Fail" && c.stage === "In service" && !seenFailed.has(c.assetId)) {
        seenFailed.add(c.assetId);
        add({
          id: `fail-${c.assetId}`,
          module: "inventory",
          clause: "8.1",
          standards: inScope(ALL),
          severity: "high",
          due: null,
          title: `${c.name} failed its ${c.checkName.toLowerCase()} and is still in service`,
          why: "Equipment that failed a check must be taken out of use until it is repaired and re-examined.",
          action: { type: "navigate", label: "Quarantine or repair", href },
          fix: {
            kind: "inventory.quarantine",
            params: { assetId: c.assetId, assetName: c.name, checkName: c.checkName },
          },
        });
        continue;
      }
      if (c.stage === "Quarantined") {
        if (seenFailed.has(c.assetId)) continue;
        seenFailed.add(c.assetId);
        add({
          id: `q-${c.assetId}`,
          module: "inventory",
          clause: "8.1",
          standards: inScope(ALL),
          severity: "med",
          due: null,
          title: `${c.name} is quarantined`,
          why: "Book repair and re-examination before returning it to use.",
          action: { type: "navigate", label: "Book re-examination", href },
          fix: {
            kind: "inventory.check",
            params: { assetId: c.assetId, assetName: c.name, checkName: c.checkName, nextDue: null, measuring: c.measuring, quarantined: true },
          },
        });
        continue;
      }
      if (!c.nextDue) {
        // v2: measuring equipment never calibrated lapses 7.1.5 on its own.
        if (c.measuring && !c.lastResult && c.stage === "In service") {
          add({
            id: `cal-never-${c.assetId}-${c.checkName}`,
            module: "inventory",
            clause: "7.1.5",
            standards: inScope(["ISO 9001"]),
            severity: "high",
            due: null,
            title: `${c.name} has never been calibrated`,
            why: "ISO 9001 7.1.5: measurements from an uncalibrated instrument cannot be relied on. Record its calibration certificate.",
            action: { type: "navigate", label: "Record calibration", href },
            fix: {
              kind: "inventory.check",
              params: { assetId: c.assetId, assetName: c.name, checkName: c.checkName, nextDue: null, measuring: true, quarantined: false },
            },
          });
        }
        continue;
      }
      const n = daysUntil(c.nextDue, s.today);
      if (n > SOON_DAYS) continue;
      add({
        id: `as-${c.assetId}-${c.checkName}-${c.nextDue}`,
        module: "inventory",
        clause: c.measuring ? "7.1.5" : "8.1",
        standards: c.measuring ? inScope(["ISO 9001"]) : inScope(ALL),
        severity: n < 0 ? "high" : "med",
        due: c.nextDue,
        title: `${c.name}: ${c.checkName} ${n < 0 ? "overdue since" : "due"} ${formatDay(c.nextDue)}`,
        why: c.measuring
          ? "ISO 9001 7.1.5: measurements made with an out-of-date instrument cannot be relied on."
          : `${c.basis || "Statutory check"}. Equipment must not be used once overdue.`,
        action: { type: "navigate", label: n < 0 ? "Record completed check" : "Record check", href },
        fix: {
          kind: "inventory.check",
          params: { assetId: c.assetId, assetName: c.name, checkName: c.checkName, nextDue: c.nextDue, measuring: c.measuring, quarantined: false },
        },
      });
    }
  }

  /* ---------------------------- Compliance ---------------------------- */
  if (s.legal.tracked) {
    if (s.legal.lastReviewedOn) {
      const due = addMonthsIso(s.legal.lastReviewedOn, s.legal.reviewIntervalMonths);
      const n = daysUntil(due, s.today);
      if (n <= SOON_DAYS) {
        add({
          id: `legal-review-${due}`,
          module: "compliance",
          clause: "6.1.3",
          standards: inScope(ENV_OHS),
          severity: n < 0 ? "high" : "med",
          due,
          title: `Legal register review ${n < 0 ? "overdue" : `due ${formatDay(due)}`}`,
          why: "ISO 14001 and 45001 6.1.3: keep your legal duties current.",
          action: { type: "execute", label: "Mark reviewed", command: "legal.review", ref: null },
          offer: { task: "legal_register_review", label: "Check my register for missing duties" },
          fix: { kind: "legal.review", params: { dutyCount: s.legal.duties.length } },
        });
      }
    } else if (s.legal.duties.length) {
      // v2: a register that has never been reviewed leaves 6.1.3 in progress.
      add({
        id: "legal-review-never",
        module: "compliance",
        clause: "6.1.3",
        standards: inScope(ENV_OHS),
        severity: "med",
        due: null,
        title: "Your legal register has never been reviewed",
        why: `${plural(s.legal.duties.length, "duty", "duties")} recorded, but no review on file. ISO 14001 and 45001 6.1.3 expect you to keep them current.`,
        action: { type: "execute", label: "Mark reviewed", command: "legal.review", ref: null },
        offer: { task: "legal_register_review", label: "Check my register for missing duties" },
        fix: { kind: "legal.review", params: { dutyCount: s.legal.duties.length } },
      });
    }
    for (const duty of s.legal.duties) {
      if (duty.hasEvidence) continue;
      add({
        id: `duty-${duty.id}`,
        module: "compliance",
        clause: "9.1.2",
        standards: inScope(ENV_OHS),
        severity: "med",
        due: null,
        title: `No evidence for: ${duty.name}`,
        why: "Evaluation of compliance needs evidence for every duty, for example waste transfer notes.",
        action: { type: "navigate", label: "Link evidence", href: `/compliance/legal-register${q({ duty: duty.id })}` },
        offer: { task: "explain_clause", label: "What evidence would satisfy this?", ref: "9.1.2" },
        fix: { kind: "legal.evidence", params: { dutyId: duty.id, dutyName: duty.name } },
      });
    }
  }

  /* ------------------------------ Audits ------------------------------ */
  if (s.audits.tracked) {
    for (const f of s.audits.findings) {
      if (!f.open) continue;
      const n = f.dueDate ? daysUntil(f.dueDate, s.today) : null;
      add({
        id: `f-${f.auditId}-${f.id}`,
        module: "audits",
        clause: "10.2",
        standards: inScope(ALL),
        // v2: an open finding with no due date has no deadline to chase it by.
        severity: n === null ? "low" : n < 0 ? "high" : n <= FINDING_SOON_DAYS ? "med" : "low",
        due: f.dueDate,
        title: `${f.reference} ${
          n === null ? "open, no due date" : n < 0 ? "overdue" : `due ${formatDay(f.dueDate!)}`
        }: ${f.text}`,
        why: f.hasEvidence ? "Evidence attached, ready to close." : "No evidence attached yet.",
        action: {
          type: "navigate",
          label: "Attach evidence and close",
          href: `/audits/internal${q({ audit: f.auditId })}`,
        },
        fix: {
          kind: "audit.finding.close",
          params: {
            auditId: f.auditId,
            findingId: f.id,
            reference: f.reference,
            text: f.text,
            findingClause: f.clause,
            hasEvidence: f.hasEvidence,
          },
        },
      });
    }
    const programme = s.audits.programme;
    const left = unauditedClauses(s);
    if (programme?.cycleEnd && left.length) {
      const n = daysUntil(programme.cycleEnd, s.today);
      add({
        id: `audit-plan-${programme.cycleEnd}`,
        module: "audits",
        clause: "9.2",
        standards: inScope(ALL),
        severity: n < 0 ? "high" : n <= AUDIT_CYCLE_WARN_DAYS ? "med" : "low",
        due: programme.cycleEnd,
        title: `${plural(left.length, "clause")} not yet audited this cycle`,
        why: `${left.slice(0, 6).join(", ")}${left.length > 6 ? "…" : ""}. Plan them before ${formatDay(programme.cycleEnd)}.`,
        action: { type: "navigate", label: "Plan audits", href: `/audits/internal${q({ create: "1" })}` },
        offer: {
          task: "audit_checklist",
          label: `Write checklists for ${left.slice(0, 2).join(" and ")}`,
          ref: left.slice(0, 6).join(","),
        },
      });
    } else if (!programme) {
      // L1 (kit internalAuditItem): booked -> "booked for", missed -> overdue
      // again, completed -> clears. Booking never leaves "Schedule audit" up.
      const { next, missed } = internalAuditBookings(s);
      const last = s.audits.lastCompletedOn;
      const due = last ? addMonthsIso(last, AUDIT_FALLBACK_MONTHS) : null;
      const n = due ? daysUntil(due, s.today) : null;
      const lastText = last
        ? `Last internal audit completed ${formatDay(last)}.`
        : "No internal audit completed yet.";
      if (missed && !next) {
        add({
          id: `audit-missed-${missed.id}`,
          module: "audits",
          clause: "9.2",
          standards: inScope(ALL),
          severity: "high",
          due: missed.date,
          title: `Internal audit ${missed.reference} was booked for ${formatDay(missed.date)} and not completed`,
          why: "A booked audit that does not happen is a finding in itself. Complete it or rebook it.",
          action: { type: "navigate", label: "Open audit", href: `/audits/internal${q({ audit: missed.id })}` },
          fix: { kind: "handoff", params: { auditId: missed.id } },
        });
      } else if (next && (n === null || n <= SOON_DAYS)) {
        add({
          id: `audit-booked-${next.id}`,
          module: "audits",
          clause: "9.2",
          standards: inScope(ALL),
          severity: n !== null && n < 0 ? "med" : "low",
          due: next.date,
          title: `Internal audit booked for ${formatDay(next.date)}`,
          why: `${lastText} Clause 9.2 stays at risk until this audit is completed.`,
          action: { type: "navigate", label: "Open audit", href: `/audits/internal${q({ audit: next.id })}` },
          fix: { kind: "handoff", params: { auditId: next.id } },
        });
      } else if (!missed && !next && !last) {
        // v2: no internal audit ever held or booked: clause 9.2 is not started.
        add({
          id: "audit-none",
          module: "audits",
          clause: "9.2",
          standards: inScope(ALL),
          severity: "med",
          due: null,
          title: "No internal audit has been held or booked",
          why: "Certification bodies expect at least one full internal audit before stage 2. Book the first one.",
          action: { type: "navigate", label: "Schedule audit", href: `/audits/internal${q({ create: "1" })}` },
          fix: {
            kind: "audit.schedule",
            params: { suggestedDate: suggestWorkday(s.today, null, 0, 14), lastCompletedOn: null },
          },
        });
      }
    }
    if (!programme && s.audits.lastCompletedOn && !(s.audits.booked ?? []).length) {
      const due = addMonthsIso(s.audits.lastCompletedOn, AUDIT_FALLBACK_MONTHS);
      const n = daysUntil(due, s.today);
      if (n <= SOON_DAYS) {
        add({
          id: `audit-due-${due}`,
          module: "audits",
          clause: "9.2",
          standards: inScope(ALL),
          severity: severityForDue(n),
          due,
          title: n < 0 ? "Internal audit overdue" : `Internal audit due by ${formatDay(due)}`,
          why: `Last internal audit completed ${formatDay(s.audits.lastCompletedOn)}. Audit at planned intervals to show the system works.`,
          action: { type: "navigate", label: "Schedule audit", href: `/audits/internal${q({ create: "1" })}` },
          fix: {
            kind: "audit.schedule",
            params: {
              suggestedDate: suggestWorkday(s.today, n >= 0 ? due : null, 7, 7),
              lastCompletedOn: s.audits.lastCompletedOn,
            },
          },
        });
      }
    }
  }

  /* ------------------------------- Risks ------------------------------ */
  if (s.risks.tracked) {
    for (const r of s.risks.items) {
      if (!r.nextReviewDate) continue;
      const n = daysUntil(r.nextReviewDate, s.today);
      if (n > SOON_DAYS) continue;
      add({
        id: `rr-${r.id}-${r.nextReviewDate}`,
        module: "risks",
        clause: "6.1",
        standards: inScope(ALL),
        severity: n < 0 ? "high" : "med",
        due: r.nextReviewDate,
        title: `${r.reference} ${r.title}: review ${n < 0 ? "overdue" : `due ${formatDay(r.nextReviewDate)}`}`,
        why: "Reviews keep controls effective. Check the scores and controls against recent incidents.",
        action: { type: "execute", label: "Mark reviewed", command: "risk.review", ref: r.id },
        offer: { task: "draft_risk_assessment", label: `Redraft ${r.reference} with recent incidents`, ref: r.id },
        fix: {
          kind: "risk.review",
          params: { riskId: r.id, reference: r.reference, title: r.title, score: r.score },
        },
      });
    }
    // v2: a high-scoring risk with no review date is never looked at again.
    for (const r of s.risks.items) {
      if (r.nextReviewDate || r.score <= HIGH_RISK_SCORE) continue;
      add({
        id: `risk-noreview-${r.id}`,
        module: "risks",
        clause: "6.1",
        standards: inScope(ALL),
        severity: "med",
        due: null,
        title: `${r.reference} ${r.title}: high risk (${r.score}) with no review date`,
        why: "High risks need regular review to show the controls still work. Reviewing it sets the next date.",
        action: { type: "execute", label: "Mark reviewed", command: "risk.review", ref: r.id },
        offer: { task: "draft_risk_assessment", label: `Redraft ${r.reference} with recent incidents`, ref: r.id },
        fix: {
          kind: "risk.review",
          params: { riskId: r.id, reference: r.reference, title: r.title, score: r.score },
        },
      });
    }
    for (const p of nearMissPatterns(s)) {
      add({
        id: `pat-${p.area}`,
        module: "risks",
        clause: "6.1.2",
        standards: inScope(ENV_OHS),
        severity: "high",
        due: null,
        title: `${p.count} near misses at ${p.area} in ${PATTERN_WINDOW_DAYS} days`,
        why: "A pattern like this usually means a control is failing. Review the linked risk now.",
        action: { type: "navigate", label: "Review hazard", href: "/risks" },
        offer: { task: "draft_risk_assessment", label: "Draft new controls for this hazard", ref: p.area },
        fix: {
          kind: "alice.approve",
          params: { task: "draft_risk_assessment", ref: p.area, subject: p.area },
        },
      });
    }
  }

  /* ----------------------------- Incidents ---------------------------- */
  if (s.incidents.tracked) {
    for (const i of s.incidents.items) {
      const age = daysUntil(i.occurredOn, s.today);
      const owners = i.ownerId ? { ownerUserIds: [i.ownerId] } : {};
      // L23 (kit incidentItems): a P1 left open for over a week is a brief item
      // in its own right, investigated or not.
      if (i.priority === "P1" && !i.resolved && age < -P1_OPEN_DAYS) {
        add({
          id: `inc-p1-${i.id}`,
          module: "incidents",
          clause: "10.2",
          standards: inScope(ALL),
          severity: "high",
          due: i.occurredOn,
          title: `${i.reference}: P1 "${i.title}" open for ${-age} days`,
          why: "Priority 1 incidents need investigation and corrective action without delay.",
          action: { type: "navigate", label: "Open incident", href: `/incidents${q({ incident: i.id })}` },
          fix: { kind: "handoff", params: { incidentId: i.id } },
          ...owners,
        });
        continue;
      }
      if (i.investigation === "in_progress" && !i.resolved) {
        // v2: an investigation left open has no root cause and no action.
        const started = i.investigationStartedOn ?? i.occurredOn;
        const open = -daysUntil(started, s.today);
        if (open > STALLED_INVESTIGATION_DAYS) {
          add({
            id: `inv-stalled-${i.id}`,
            module: "incidents",
            clause: "10.2",
            standards: inScope(ALL),
            severity: "med",
            due: null,
            ...owners,
            title: `${i.reference}: investigation open for ${open} days`,
            why: `"${i.title}". Record the root cause and corrective actions so it can be closed.`,
            action: { type: "navigate", label: "Open incident", href: `/incidents${q({ incident: i.id })}` },
            offer: { task: "incident_root_cause", label: "Run a 5 whys with ALICE", ref: i.id },
            fix: {
              kind: "alice.approve",
              params: { task: "incident_root_cause", ref: i.id, subject: `${i.reference} ${i.title}` },
            },
          });
        }
        continue;
      }
      if (i.investigation !== "not_started") continue;
      add({
        id: `inv-${i.id}`,
        module: "incidents",
        clause: "10.2",
        standards: inScope(ALL),
        severity:
          i.priority === "P1" ? "high" : age <= -INVESTIGATION_GRACE_DAYS ? "med" : "low",
        due: i.priority === "P1" ? i.occurredOn : null,
        ...owners,
        title: `${i.reference}${i.type ? ` ${i.type}` : ""}${i.area ? ` at ${i.area}` : ""}: not investigated`,
        why: `Logged ${formatDay(i.occurredOn)}. "${i.title}".`,
        action: { type: "execute", label: "Start investigation", command: "incident.investigate", ref: i.id },
        offer: { task: "incident_root_cause", label: "Run a 5 whys with ALICE", ref: i.id },
        fix: {
          kind: "incident.investigate",
          params: { incidentId: i.id, reference: i.reference, title: i.title, priority: i.priority ?? null },
        },
      });
    }
  }

  /* ------------------------- Management reviews ----------------------- */
  if (s.reviews.tracked) {
    const r = s.reviews;
    const due = r.lastHeld ? addMonthsIso(r.lastHeld, r.intervalMonths ?? 12) : null;
    const n = due ? daysUntil(due, s.today) : null;
    if (due && n !== null && n <= REVIEW_WARN_DAYS) {
      const missing = r.inputsTracked ? r.inputs.filter((i) => !i.ready) : [];
      add({
        id: `mr-${due}`,
        module: "reviews",
        clause: "9.3",
        standards: inScope(ALL),
        severity: n < 0 ? "high" : n <= SOON_DAYS ? "med" : "low",
        due,
        title: r.scheduled
          ? `Management review scheduled ${formatDay(r.scheduled.date)}`
          : `Management review due ${formatDay(due)}`,
        why: r.inputsTracked
          ? `${r.inputs.length - missing.length} of ${r.inputs.length} required inputs ready.${missing.length ? ` Missing: ${missing.map((i) => i.label).join(", ")}.` : ""}`
          : "Top management must review performance at planned intervals.",
        action: r.scheduled
          ? { type: "navigate", label: "Prepare review", href: `/management-reviews${q({ review: r.scheduled.id })}` }
          : { type: "navigate", label: "Schedule review", href: `/management-reviews${q({ create: "1" })}` },
        offer: {
          task: "management_review_pack",
          label: "Build the input pack from my modules",
          ref: r.scheduled?.id ?? null,
        },
        fix: r.scheduled
          ? {
              kind: "alice.approve",
              params: { task: "management_review_pack", ref: r.scheduled.id, subject: "the scheduled management review" },
            }
          : {
              kind: "review.schedule",
              params: { suggestedDate: suggestWorkday(s.today, n >= 0 ? due : null, 14, 7), lastHeld: r.lastHeld },
            },
      });
    } else if (!r.lastHeld && !r.scheduled && !(r.overdue ?? []).length) {
      // v2: no management review ever held or scheduled (9.3 not started).
      add({
        id: "mr-none",
        module: "reviews",
        clause: "9.3",
        standards: inScope(ALL),
        severity: "med",
        due: null,
        title: "No management review has been held or scheduled",
        why: "Top management must review the system before certification. Schedule the first review.",
        action: { type: "navigate", label: "Schedule review", href: `/management-reviews${q({ create: "1" })}` },
        fix: {
          kind: "review.schedule",
          params: { suggestedDate: suggestWorkday(s.today, null, 0, 21), lastHeld: null },
        },
      });
    }
    // L22 (kit reviewItems): overdue scheduled reviews reach the brief, as one
    // item so dozens of stale entries do not bury everything else.
    const overdue = r.overdue ?? [];
    if (overdue.length) {
      const first = overdue[0]!;
      add({
        id: overdue.length === 1 ? `mr-overdue-${first.id}` : `mr-overdue-${overdue.length}-${first.id}`,
        module: "reviews",
        clause: "9.3",
        standards: inScope(ALL),
        severity: "high",
        due: first.date,
        title:
          overdue.length === 1
            ? `Management review overdue: ${first.title}`
            : `${overdue.length} scheduled management reviews overdue`,
        why:
          overdue.length === 1
            ? `Was due ${formatDay(first.date)}. Top management must review the system at planned intervals.`
            : `Earliest was due ${formatDay(first.date)}. Hold, reschedule or cancel each one: an overdue review is a common audit finding.`,
        action: {
          type: "navigate",
          label: overdue.length === 1 ? "Hold or reschedule review" : "Open reviews",
          href: overdue.length === 1 ? `/management-reviews${q({ review: first.id })}` : "/management-reviews",
        },
        fix:
          overdue.length === 1
            ? {
                kind: "review.reschedule",
                params: {
                  reviewId: first.id,
                  title: first.title,
                  date: first.date,
                  suggestedDate: suggestWorkday(s.today, null, 0, 7),
                },
              }
            : { kind: "handoff", params: { count: overdue.length } },
      });
    }
    for (const a of r.actions) {
      if (!a.open || !a.due || daysUntil(a.due, s.today) >= 0) continue;
      add({
        id: `ra-${a.id}`,
        module: "reviews",
        clause: "10.3",
        standards: inScope(ALL),
        severity: "med",
        due: a.due,
        title: `Review action overdue: ${a.title}`,
        why: `Due ${formatDay(a.due)}. Open actions are a common audit finding.`,
        action: { type: "navigate", label: "Open action", href: `/tasks${q({ task: a.id })}` },
        fix: { kind: "task.complete", params: { taskId: a.id, name: a.title, due: a.due } },
      });
    }
  }

  /* ---------------------------- Objectives ---------------------------- */
  // v2: clause 6.2 is "not started" with no objectives at all.
  if (s.objectives.tracked && s.objectives.count === 0) {
    add({
      id: "objectives-none",
      module: "compliance",
      clause: "6.2",
      standards: inScope(ALL),
      severity: "med",
      due: null,
      title: "No objectives have been set",
      why: "ISO 6.2 needs measurable objectives with an owner and a target date. Set the first one.",
      action: { type: "navigate", label: "Set an objective", href: "/kpi-objectives" },
      fix: { kind: "objective.create", params: {} },
    });
  }

  /* ---------------------------- Tender (N4) -------------------------- */
  // v2 only (the collector leaves `tenders` untracked otherwise): a bid due
  // within a week, and a finished bid nobody has signed off.
  if (s.tenders?.tracked) {
    for (const t of s.tenders.items) {
      const href = `/tender${q({ q: t.id })}`;
      const name = `${t.buyer}: ${t.title}`;
      const n = t.due ? daysUntil(t.due, s.today) : null;
      if (n != null && n <= TENDER_SOON_DAYS) {
        const when = n < 0 ? "deadline passed" : n === 0 ? "due today" : `due in ${plural(n, "day")}`;
        const why = [
          t.blank ? `${plural(t.blank, "answer")} still blank` : "",
          t.signedOff ? "" : "not signed off",
        ]
          .filter(Boolean)
          .join(", ");
        add({
          id: `tender-due-${t.id}-${t.due}`,
          module: "tender",
          clause: "",
          standards: inScope(ALL),
          severity: n <= 2 || t.blank > 0 ? "high" : "med",
          due: t.due,
          title: `${name} ${when}`,
          why: why ? `Before it goes: ${why}.` : "Ready to send.",
          action: { type: "navigate", label: t.signedOff ? "Create submission files" : "Open bid", href },
          fix: { kind: "handoff", params: { bidId: t.id } },
        });
      } else if (t.allApproved && !t.signedOff) {
        add({
          id: `tender-signoff-${t.id}`,
          module: "tender",
          clause: "",
          standards: inScope(ALL),
          severity: "med",
          due: t.due,
          title: `${name} is waiting for director sign-off`,
          why: "Every answer is approved. A director signs it off before it can be exported or sent.",
          action: { type: "navigate", label: "Sign off", href },
          fix: { kind: "handoff", params: { bidId: t.id } },
        });
      }
      // v2: blockers that would disqualify the bid, ahead of the deadline.
      const open = n === null || n >= 0;
      if (open && (t.cannotComply ?? 0) > 0) {
        add({
          id: `tender-req-${t.id}`,
          module: "tender",
          clause: "",
          standards: inScope(ALL),
          severity: n !== null && n <= 14 ? "high" : "med",
          due: t.due,
          title: `${name}: ${plural(t.cannotComply!, "mandatory requirement")} marked cannot comply`,
          why: "A mandatory requirement you cannot meet usually fails the bid at the first sift. Close the gap or decide not to bid.",
          action: { type: "navigate", label: "Review requirements", href: `/tender${q({ q: t.id, tab: "requirements" })}` },
          fix: {
            kind: "tender.requirements",
            params: { bidId: t.id, buyer: t.buyer, title: t.title, count: t.cannotComply! },
          },
        });
      }
      for (const c of open ? t.certificatesExpiring ?? [] : []) {
        add({
          id: `tender-cert-${t.id}-${c.id}-${c.expires}`,
          module: "tender",
          clause: "",
          standards: inScope(ALL),
          severity: daysUntil(c.expires, s.today) < 0 ? "high" : "med",
          due: c.expires,
          title: `${c.name} expires ${formatDay(c.expires)}, before the ${t.buyer} deadline`,
          why: `${name} is due ${t.due ? formatDay(t.due) : "soon"}. Buyers reject bids that rely on a certificate that has lapsed.`,
          action: { type: "navigate", label: "Upload renewed certificate", href: `/tender${q({ view: "evidence" })}` },
          fix: {
            kind: "certificate.renew",
            params: { certificateId: c.entityId ?? c.id, name: c.name, expires: c.expires, bidId: t.id, buyer: t.buyer },
          },
        });
      }
    }
  }

  /* ------------------------ Improvements (OFI) ----------------------- */
  // L31: an OFI with no owner will not get done; one untouched for
  // OFI_STALE_DAYS has stalled. A few are listed one by one, more are grouped.
  if (s.ofi?.tracked) {
    const unowned = s.ofi.items.filter((o) => !o.ownerId);
    const stale = s.ofi.items.filter(
      (o) => o.ownerId && o.lastUpdated && daysUntil(o.lastUpdated, s.today) < -OFI_STALE_DAYS
    );
    const label = (o: { reference: string; title: string }) =>
      o.reference ? `${o.reference} ${o.title}`.trim() : o.title;
    if (unowned.length > 3) {
      add({
        id: `ofi-owner-${unowned.length}-${unowned[0]!.id}`,
        module: "ofi",
        clause: "10.3",
        standards: inScope(ALL),
        severity: "med",
        due: null,
        title: `${unowned.length} improvements have no owner`,
        why: "Nobody is accountable for them, so they will not be done. Give each one an owner.",
        action: { type: "navigate", label: "Assign owners", href: "/ofi" },
        fix: { kind: "handoff", params: { count: unowned.length } },
      });
    } else {
      for (const o of unowned) {
        add({
          id: `ofi-owner-${o.id}`,
          module: "ofi",
          clause: "10.3",
          standards: inScope(ALL),
          severity: "med",
          due: null,
          title: `No owner: ${label(o)}`,
          why: "Nobody is accountable for this improvement, so it will not be done.",
          action: { type: "navigate", label: "Assign an owner", href: `/ofi${q({ ofi: o.id })}` },
          fix: { kind: "ofi.assign", params: { ofiId: o.id, reference: o.reference, title: o.title } },
        });
      }
    }
    if (stale.length) {
      const first = stale[0]!;
      add({
        id: stale.length === 1 ? `ofi-stale-${first.id}` : `ofi-stale-${stale.length}-${first.id}`,
        module: "ofi",
        clause: "10.3",
        standards: inScope(ALL),
        severity: "low",
        due: null,
        title:
          stale.length === 1
            ? `Stalled improvement: ${label(first)}`
            : `${stale.length} improvements untouched for ${OFI_STALE_DAYS}+ days`,
        why: `No progress since ${first.lastUpdated ? formatDay(first.lastUpdated) : "it was raised"}. Update it, or close it if it is no longer worth doing.`,
        action: {
          type: "navigate",
          label: stale.length === 1 ? "Open improvement" : "Open improvements",
          href: stale.length === 1 ? `/ofi${q({ ofi: first.id })}` : "/ofi",
        },
        fix: { kind: "handoff", params: { ofiId: stale.length === 1 ? first.id : null } },
      });
    }
  }

  /* ------------------------------- Tasks ------------------------------ */
  // v2: overdue tasks, for the people they are assigned to. Grouped per
  // person when there are many so they do not bury compliance work.
  if (s.tasks?.tracked) {
    for (const t of s.tasks.items) {
      const late = -daysUntil(t.due, s.today);
      if (late <= 0) continue;
      add({
        id: `task-${t.id}`,
        module: "tasks",
        clause: "",
        standards: inScope(ALL),
        severity: late > 14 ? "med" : "low",
        due: t.due,
        title: `${t.reference ? `${t.reference} ` : ""}${t.name}: ${plural(late, "day")} overdue`,
        why: t.sourceModule
          ? `Raised from ${t.sourceModule}. Finish it or move the date so the record behind it can close.`
          : "Finish it or agree a new date with whoever set it.",
        action: { type: "navigate", label: "Open task", href: `/tasks${q({ task: t.id })}` },
        fix: { kind: "task.complete", params: { taskId: t.id, name: t.name, due: t.due } },
        ownerUserIds: t.assigneeIds,
      });
    }
  }

  buildRecordAdvice(s, add, inScope);

  return sortAdvice(out);
}

/** Above this a risk scores "high" (risks riskScoreBand). */
export const HIGH_RISK_SCORE = 15;

/** An investigation open longer than this has stalled (v2). */
export const STALLED_INVESTIGATION_DAYS = 30;

/** Tender bids show in the brief from a week before the deadline. */
const TENDER_SOON_DAYS = 7;

/** Company certificates warn earlier: renewal audits take time to book. */
export const CERTIFICATE_WARN_DAYS = 60;

/**
 * Phase 2.5 sources: documents due for review, supplier certificates and
 * evaluations, the organisation's own certificates, and implemented
 * clauses with no evidence.
 */
function buildRecordAdvice(
  s: ComplianceSnapshot,
  add: (item: AdviceItem) => void,
  inScope: (standards: LiveStandard[]) => LiveStandard[]
): void {
  /* ----------------------------- Documents ---------------------------- */
  if (s.documents.tracked) {
    for (const d of s.documents.items) {
      const n = daysUntil(d.reviewDate, s.today);
      if (n > SOON_DAYS) continue;
      const kind = d.purpose === "Policy" ? "Policy" : "Document";
      add({
        id: `doc-${d.id}-${d.reviewDate}`,
        module: "documents",
        clause: "7.5",
        standards: inScope(ALL),
        severity: severityForDue(n),
        due: d.reviewDate,
        title: `${kind} "${d.name}" ${n < 0 ? "review overdue since" : "due for review"} ${formatDay(d.reviewDate)}`,
        why: "Controlled documents must be reviewed on schedule. An out-of-date policy is a common audit finding.",
        action: {
          type: "navigate",
          label: "Review document",
          // R8: opens the review (no change, or a new version) directly.
          href: `/documents/repositories/${encodeURIComponent(d.repositoryId)}/nodes/${encodeURIComponent(d.id)}?action=review`,
        },
        ownerUserIds: d.ownerUserIds,
        fix: {
          kind: "document.review",
          params: { repositoryId: d.repositoryId, nodeId: d.id, name: d.name, purpose: d.purpose, reviewDate: d.reviewDate },
        },
      });
    }
  }

  /* ----------------------------- Suppliers ---------------------------- */
  if (s.suppliers.tracked) {
    for (const sup of s.suppliers.items) {
      const base = `/suppliers${q({ supplier: sup.id, tab: "documents" })}`;
      for (const issue of sup.issues) {
        const isDoc = issue.kind === "expired" || issue.kind === "soon" || issue.kind === "missing";
        const n = issue.due ? daysUntil(issue.due, s.today) : null;
        const severity: AdviceSeverity =
          issue.kind === "expired" || issue.kind === "eval"
            ? sup.approved
              ? "high"
              : "med"
            : issue.kind === "missing" || issue.kind === "score"
              ? "med"
              : n !== null
                ? severityForDue(n)
                : "low";
        const fix: AdviceItem["fix"] =
          issue.kind === "missing"
            ? { kind: "supplier.request", params: { supplierId: sup.id, supplierName: sup.name, docType: issue.docType } }
            : isDoc
              ? {
                  kind: "supplier.upload",
                  params: { supplierId: sup.id, supplierName: sup.name, docType: issue.docType, docId: issue.docId },
                }
              : issue.kind === "reqs"
                ? { kind: "handoff", params: { supplierId: sup.id } }
                : { kind: "supplier.evaluate", params: { supplierId: sup.id, supplierName: sup.name } };
        add({
          id: `sup-${sup.id}-${issue.kind}-${issue.docId ?? issue.docType ?? "eval"}`,
          module: "suppliers",
          clause: "8.4",
          standards: inScope(ALL),
          severity,
          due: issue.due,
          title: `${sup.name}: ${issue.text}`,
          why:
            issue.kind === "score"
              ? "A supplier scoring below 3.0 needs an improvement plan or a decision to keep them (ISO 9001 8.4.1)."
              : issue.kind === "reqs"
                ? "ISO 9001 8.4.3: tell the supplier in writing what you require of them, and keep the record."
                : "Approved suppliers need valid certificates and regular evaluation (ISO 9001 8.4, ISO 45001 8.1.4).",
          action: isDoc
            ? {
                type: "navigate",
                label: issue.kind === "missing" ? "Request certificate" : "Upload certificate",
                href: base,
              }
            : issue.kind === "reqs"
              ? { type: "navigate", label: "Record requirements", href: `/suppliers${q({ supplier: sup.id })}` }
              : {
                  type: "navigate",
                  label: issue.kind === "score" ? "Re-evaluate supplier" : "Evaluate supplier",
                  href: `/suppliers${q({ supplier: sup.id, tab: "evaluations" })}`,
                },
          fix,
        });
      }
    }
  }

  /* ---------------------------- Certificates -------------------------- */
  if (s.certificates.tracked) {
    for (const c of s.certificates.items) {
      if (!c.expires) continue;
      const n = daysUntil(c.expires, s.today);
      if (n > CERTIFICATE_WARN_DAYS) continue;
      const standards = c.standard && (ALL as string[]).includes(c.standard)
        ? inScope([c.standard as LiveStandard])
        : inScope(ALL);
      add({
        id: `cert-${c.id}-${c.expires}`,
        module: "certificates",
        clause: "",
        standards: standards.length ? standards : inScope(ALL),
        severity: n < 0 ? "high" : n <= SOON_DAYS ? "med" : "low",
        due: c.expires,
        title: `${c.name} certificate ${n < 0 ? "expired" : "expires"} ${formatDay(c.expires)}`,
        why: "Keep your own certificates current: customers and auditors ask for them, and an expired one can stop a tender.",
        action: { type: "navigate", label: "Upload renewed certificate", href: `/tender${q({ view: "evidence" })}` },
        fix: {
          kind: "certificate.renew",
          params: { certificateId: c.entityId ?? c.id, name: c.name, standard: c.standard, expires: c.expires },
        },
      });
    }
  }

  /* ------------------------------ Evidence ---------------------------- */
  if (s.evidence.tracked) {
    const byStandard = new Map<LiveStandard, EvidenceSnapshotMissing[]>();
    for (const m of s.evidence.missing) {
      byStandard.set(m.standard, [...(byStandard.get(m.standard) ?? []), m]);
    }
    for (const [standard, missing] of byStandard) {
      const first = [...missing].sort((a, b) =>
        a.clause.localeCompare(b.clause, undefined, { numeric: true })
      )[0]!;
      add({
        id: `evidence-${standard}`,
        module: "compliance",
        clause: first.clause,
        standards: inScope([standard]),
        severity: missing.length >= 10 ? "med" : "low",
        due: null,
        title:
          missing.length === 1
            ? `${standard} ${first.clause} ${first.title} has no evidence`
            : `${missing.length} implemented ${standard} clauses have no evidence`,
        why: `Auditors ask to see evidence for every implemented clause. Start with ${first.clause} ${first.title}.`,
        action: {
          type: "navigate",
          label: "Add evidence",
          href: `/compliance/${encodeURIComponent(standard)}${q({ control: first.id, panel: "evidence" })}`,
        },
        offer: { task: "gap_analysis", label: `Run a ${standard} gap analysis`, ref: standard },
        fix: {
          kind: "evidence.add",
          params: {
            controlId: first.id,
            standard,
            clause: first.clause,
            title: first.title,
            count: missing.length,
          },
        },
      });
    }
  }
}

type EvidenceSnapshotMissing = ComplianceSnapshot["evidence"]["missing"][number];
