/**
 * Live Compliance notifications.
 *
 * Routing (agreed defaults, see plan Phase 2):
 *   - Clause → Lapsed:          in-app + email (the only emailed case)
 *   - Clause → At risk:         in-app
 *   - Clause → back to Sustained (from At risk / Lapsed): in-app
 *   - New advice, high:         in-app
 *   - New advice, medium:       in-app
 *
 * Every notification is driven by a change, so it fires once: transitions are
 * diffs of stored health, and advice is "new" only the first time its id is
 * seen. The first evaluation of an organisation is a baseline and notifies
 * nobody. Recipients are the clause's responsible / accountable users,
 * falling back to Super Admins and Heads of Service.
 */

import { formatDay } from "../lib/dates";
import type {
  LiveComplianceContact,
  LiveComplianceEmailPort,
  LiveComplianceInAppNotification,
  LiveComplianceNotificationsPort,
  LiveComplianceRecipientsPort,
} from "../ports";
import {
  CLAUSE_HEALTH_LABELS,
} from "../types";
import type { ClauseTransition, RecalcResult } from "./live-compliance.service";

const MAX_TITLE = 120;
const MAX_MESSAGE = 150;
function clip(text: string, max: number): string {
  const value = text.trim();
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;
}

function standardsLabel(group: ClauseTransition[]): string {
  return `ISO ${group.map((t) => t.standard.replace("ISO ", "")).join(", ")}`;
}

export type LiveComplianceNotifierDeps = {
  notifications: LiveComplianceNotificationsPort;
  recipients: LiveComplianceRecipientsPort;
  email?: LiveComplianceEmailPort;
  /** Public frontend origin for email links (no trailing slash). */
  appUrl: string;
  logger?: { warn(obj: unknown, msg?: string): void };
};

export type NotifyOutcome = {
  inApp: number;
  emails: number;
  recipientUserIds: string[];
};

export type LiveComplianceNotifier = ReturnType<typeof createLiveComplianceNotifier>;

export function createLiveComplianceNotifier(deps: LiveComplianceNotifierDeps) {
  const overviewUrl = `${deps.appUrl}/compliance/live`;

  async function resolve(
    organizationId: string,
    ownerIds: string[],
    adminCache: { value?: LiveComplianceContact[] }
  ): Promise<LiveComplianceContact[]> {
    const unique = [...new Set(ownerIds)];
    if (unique.length) {
      const owners = await deps.recipients.contacts(organizationId, unique);
      if (owners.length) return owners;
    }
    adminCache.value ??= await deps.recipients.admins(organizationId);
    return adminCache.value;
  }

  async function sendAlert(
    organizationId: string,
    contact: LiveComplianceContact,
    dedupeKey: string,
    data: Parameters<LiveComplianceEmailPort["sendAlert"]>[0]["data"]
  ): Promise<boolean> {
    if (!deps.email || !contact.email) return false;
    try {
      await deps.email.sendAlert({ organizationId, to: contact.email, dedupeKey, data });
      return true;
    } catch (err) {
      deps.logger?.warn({ err, organizationId }, "live-compliance email failed");
      return false;
    }
  }

  return {
    /** Notify about one recalculation's transitions and new advice. */
    async handleRecalc(result: RecalcResult): Promise<NotifyOutcome> {
      const outcome: NotifyOutcome = { inApp: 0, emails: 0, recipientUserIds: [] };
      if (result.firstRun) return outcome;
      const org = result.organizationId;
      const adminCache: { value?: LiveComplianceContact[] } = {};
      const orgName = (await deps.recipients.organisationName(org)) ?? "iMS";
      const items: LiveComplianceInAppNotification[] = [];
      const alertedClauses = new Set<string>();

      // ── Clause transitions, grouped per clause + new status ──────────────
      const groups = new Map<string, ClauseTransition[]>();
      for (const t of result.transitions) {
        const key = `${t.clause}|${t.to}`;
        groups.set(key, [...(groups.get(key) ?? []), t]);
      }
      for (const group of groups.values()) {
        const t = group[0]!;
        const worsened = t.to === "risk" || t.to === "lapsed";
        const recovered =
          t.to === "sus" && (t.from === "risk" || t.from === "lapsed");
        if (!worsened && !recovered) continue;
        if (worsened) alertedClauses.add(t.clause);

        const emailIt = t.to === "lapsed";
        const headline = recovered
          ? `ISO ${t.clause} ${t.title} is back to Sustained`
          : `ISO ${t.clause} ${t.title} is now ${CLAUSE_HEALTH_LABELS[t.to]}`;
        const contacts = await resolve(
          org,
          group.flatMap((g) => g.ownerUserIds),
          adminCache
        );
        for (const contact of contacts) {
          let emailed = false;
          if (emailIt) {
            emailed = await sendAlert(org, contact, `lc:${org}:${t.clause}:lapsed:${result.evaluatedAt.toISOString().slice(0, 10)}:${contact.userId}`, {
              orgName,
              recipientName: contact.name,
              headline,
              detail: t.detail,
              clause: `${t.clause} ${t.title}`,
              standards: standardsLabel(group),
              status: CLAUSE_HEALTH_LABELS[t.to],
              ...(t.due ? { due: formatDay(t.due) } : {}),
              url: overviewUrl,
            });
          }
          if (emailed) outcome.emails += 1;
          items.push({
            recipientUserId: contact.userId,
            title: clip(headline, MAX_TITLE),
            message: clip(t.detail, MAX_MESSAGE),
            module: t.module,
            clause: t.clause,
            channels: emailed ? ["in_app", "email"] : ["in_app"],
          });
        }
      }

      // ── New advice (first time seen) ─────────────────────────────────────
      const byId = new Map(result.advice.map((a) => [a.id, a]));
      for (const id of result.newAdviceIds) {
        const advice = byId.get(id);
        if (!advice || advice.severity === "low") continue;
        // The clause alert above already covers this clause.
        if (alertedClauses.has(advice.clause)) continue;
        const contacts = await resolve(org, result.clauseOwners[advice.clause] ?? [], adminCache);
        for (const contact of contacts) {
          items.push({
            recipientUserId: contact.userId,
            title: clip(advice.title, MAX_TITLE),
            message: clip(
              `${advice.clause ? `ISO ${advice.clause} · ` : ""}${advice.action.label}. ${advice.why}`,
              MAX_MESSAGE
            ),
            module: advice.module,
            clause: advice.clause,
            channels: ["in_app"],
          });
        }
      }

      if (items.length) {
        await deps.notifications.createForRecipients({ organizationId: org, items });
      }
      outcome.inApp = items.length;
      outcome.recipientUserIds = [...new Set(items.map((i) => i.recipientUserId))];
      return outcome;
    },
  };
}
