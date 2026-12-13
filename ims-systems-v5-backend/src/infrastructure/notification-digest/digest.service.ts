/**
 * Sends pending notification email: at most one message per recipient, per
 * organisation, per calendar day (in the configured timezone).
 */

import {
  DEFAULT_IMS_EMAIL_BRANDING,
  popEmailBranding,
  pushEmailBranding,
  type EmailBranding,
} from "../email/templates/branding";
import { renderEmailLayout } from "../email/templates/layout";
import { escapeHtml, nl2br, renderDivider } from "../email/templates/primitives";
import type { RenderedEmail } from "../email/templates/types";
import type { Logger } from "../logging/logger";
import type { EmailSystem } from "../queue/create-email-system";
import {
  NO_ORGANISATION,
  type NotificationOutbox,
  type OutboxItem,
  type OutboxRecipient,
} from "./outbox";

/** Beyond this, items are listed by subject so inboxes do not clip the email. */
const MAX_FULL_ITEMS = 25;
/** Job schema allows 20 attachments; one is reserved for the inline logo. */
const MAX_ATTACHMENTS = 19;
const CHECK_INTERVAL_MS = 5 * 60 * 1000;

export function localDayAndHour(
  now: Date,
  timeZone: string
): { day: string; hour: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value])
  );
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
  };
}

export function renderNotificationDigest(input: {
  items: OutboxItem[];
  organisationName?: string | null;
  branding: EmailBranding;
  timeZone: string;
}): RenderedEmail {
  const { items, branding } = input;
  const full = items.slice(0, MAX_FULL_ITEMS);
  const rest = items.slice(MAX_FULL_ITEMS);
  const name = input.organisationName?.trim() || branding.brandName;
  const raised = new Intl.DateTimeFormat("en-GB", {
    timeZone: input.timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  const sections = full.map((item) => {
    const body =
      item.bodyHtml ??
      `<p style="margin:0 0 14px;font-size:15px;line-height:1.65;">${nl2br(item.text || item.subject)}</p>`;
    return `<p style="margin:0 0 8px;font-size:12px;color:#64748b;">${raised.format(item.createdAt)}</p>${body}`;
  });
  if (rest.length) {
    sections.push(
      `<p style="margin:0 0 8px;font-size:15px;">Also waiting for you in iMS:</p><ul>${rest
        .map((item) => `<li>${escapeHtml(item.subject)}</li>`)
        .join("")}</ul>`
    );
  }

  const single = items.length === 1;
  const subject = single
    ? items[0]!.subject
    : `${name}: ${items.length} notifications`;

  pushEmailBranding(branding);
  try {
    const rendered = renderEmailLayout(subject, {
      title: single ? "Your notification" : `You have ${items.length} notifications`,
      eyebrow: name,
      preheader: items
        .slice(0, 3)
        .map((item) => item.subject)
        .join(" · "),
      safeHtmlBlock: sections.join(renderDivider()),
    });
    const text = [
      ...full.map(
        (item) =>
          `${item.subject} (${raised.format(item.createdAt)})\n\n${item.text ?? ""}`
      ),
      ...rest.map((item) => `- ${item.subject}`),
    ].join("\n\n----------\n\n");
    return { subject, html: rendered.html, text };
  } finally {
    popEmailBranding();
  }
}

export function createNotificationDigestService(deps: {
  outbox: NotificationOutbox;
  email: Pick<EmailSystem, "sendTransactional">;
  hour: number;
  timeZone: string;
  settleMs: number;
  resolveBranding?: (organizationId: string) => Promise<EmailBranding>;
  resolveOrganisationName?: (organizationId: string) => Promise<string | null>;
  logger?: Logger;
}) {
  const { outbox, email, logger, timeZone } = deps;

  async function sendFor(
    day: string,
    recipient: OutboxRecipient,
    now: Date
  ): Promise<boolean> {
    if (!(await outbox.claimSlot(day, recipient, now))) return false;

    let ids: string[];
    try {
      const items = await outbox.listPending(recipient);
      if (!items.length) {
        await outbox.releaseSlot(day, recipient, now);
        return false;
      }
      ids = items.map((item) => item._id);
      const hasOrg = recipient.organizationId !== NO_ORGANISATION;
      let branding = DEFAULT_IMS_EMAIL_BRANDING;
      let organisationName: string | null = null;
      if (hasOrg) {
        branding =
          (await deps.resolveBranding?.(recipient.organizationId).catch(() => null)) ??
          branding;
        organisationName =
          (await deps
            .resolveOrganisationName?.(recipient.organizationId)
            .catch(() => null)) ?? null;
      }
      const rendered = renderNotificationDigest({
        items,
        organisationName,
        branding,
        timeZone,
      });
      const attachments = items
        .flatMap((item) => item.attachments)
        .slice(0, MAX_ATTACHMENTS);
      const result = await email.sendTransactional({
        to: recipient.email,
        ...rendered,
        category: "digest",
        ...(attachments.length ? { attachments } : {}),
        ...(hasOrg ? { organizationId: recipient.organizationId } : {}),
      });
      if (result.mode === "disabled") {
        await outbox.releaseSlot(day, recipient, now);
        return false;
      }
    } catch (error) {
      await outbox.releaseSlot(day, recipient, now);
      throw error;
    }

    // Suppressed (paused organisation) items are closed too, so they are not
    // delivered late if the organisation is switched back on.
    // Past this point the email is out: never release the slot.
    await outbox.markSent(day, recipient, ids, now);
    return true;
  }

  async function runOnce(now = new Date()): Promise<number> {
    const { day, hour } = localDayAndHour(now, timeZone);
    if (hour < deps.hour) return 0;
    const due = await outbox.listDueRecipients(
      day,
      new Date(now.getTime() - deps.settleMs)
    );
    let sent = 0;
    for (const recipient of due) {
      try {
        if (await sendFor(day, recipient, now)) sent += 1;
      } catch (error) {
        logger?.error(
          { err: error, organizationId: recipient.organizationId },
          "Notification digest failed"
        );
      }
    }
    if (sent) logger?.info({ sent, day }, "Notification digests sent");
    return sent;
  }

  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;

  return {
    runOnce,
    start() {
      if (timer) return;
      timer = setInterval(() => {
        if (running) return;
        running = true;
        void runOnce()
          .catch((error) =>
            logger?.error({ err: error }, "Notification digest run failed")
          )
          .finally(() => {
            running = false;
          });
      }, CHECK_INTERVAL_MS);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
