/**
 * "Something you care about just happened" (L26, release 4 Dec 2026:
 * completed actions sent no notification). Modules depend on this type only;
 * the notifications module provides the implementation.
 *
 * `to` lists user ids (owner, assignee, auditor…); "admins" means the
 * organisation's admins, for records with no person attached. The person who
 * acted is never notified of their own action. Never throws.
 */
export type ActivityNotice = {
  organizationId: string;
  actorId: string;
  to: Array<string | null | undefined> | "admins";
  title: string;
  message: string;
  /** In-app path the notification opens, e.g. /audits/internal?audit=… */
  href: string;
  referenceType: string;
  referenceModuleId: string;
};

export type ActivityNotifier = { notify(notice: ActivityNotice): Promise<void> };

export const noopActivityNotifier: ActivityNotifier = { notify: async () => undefined };
