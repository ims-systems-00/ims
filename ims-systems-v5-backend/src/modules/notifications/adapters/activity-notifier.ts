import type { ActivityNotice, ActivityNotifier } from "../../../shared/notify/activity-notifier";
import { createOrganisationMembershipRepository } from "../../organisation/repositories/organisation-membership.repository";
import { isMembershipAccessActive } from "../../organisation/types";
import type { NotificationsApplicationPort } from "../services/notifications.service";
import { NOTIFICATION_REFERENCE_TYPES, type NotificationReferenceType } from "../types";

/** Who hears about records with no person attached. */
export const ACTIVITY_ADMIN_ROLES = ["Super Admin", "Head of Service"] as const;

function clip(text: string, max = 150): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Safe in-app path only (no scheme, no protocol-relative URL). */
export function safeHref(href: string): string | null {
  return /^\/(?!\/)/.test(href) && !/[\s\\]/.test(href) ? href : null;
}

export function createActivityNotifier(
  notifications: NotificationsApplicationPort,
  options: {
    admins?: (organizationId: string) => Promise<string[]>;
    onError?: (err: unknown, notice: ActivityNotice) => void;
  } = {}
): ActivityNotifier {
  const memberships = options.admins ? null : createOrganisationMembershipRepository();
  const roles = new Set<string>(ACTIVITY_ADMIN_ROLES);
  const admins =
    options.admins ??
    (async (organizationId: string) =>
      (await memberships!.listByOrganization(organizationId))
        .filter((m) => isMembershipAccessActive(m) && roles.has(m.role))
        .map((m) => m.userId));

  return {
    async notify(notice) {
      try {
        const href = safeHref(notice.href);
        const ids = notice.to === "admins" ? await admins(notice.organizationId) : notice.to;
        const recipients = [
          ...new Set(ids.filter((id): id is string => Boolean(id && /^[a-fA-F0-9]{24}$/.test(id)))),
        ].filter((id) => id !== notice.actorId);
        if (!recipients.length) return;
        const referenceType = (NOTIFICATION_REFERENCE_TYPES as readonly string[]).includes(notice.referenceType)
          ? (notice.referenceType as NotificationReferenceType)
          : "notifications";
        await notifications.createForRecipients({
          organizationId: notice.organizationId,
          createdBy: notice.actorId || "system",
          recipients: recipients.map((recipientUserId) => ({
            recipientUserId,
            title: clip(notice.title, 120),
            message: clip(notice.message),
            referenceType,
            referenceModuleId: notice.referenceModuleId,
            // The web app opens params.href for "link" notifications (L26).
            screenIdentifier: href ? "link" : notice.referenceType,
            params: { id: notice.referenceModuleId, ...(href ? { href } : {}) },
          })),
        });
      } catch (err) {
        options.onError?.(err, notice);
      }
    },
  };
}
