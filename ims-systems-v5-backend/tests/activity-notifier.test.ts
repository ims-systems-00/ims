import { describe, expect, it, vi } from "vitest";
import { createActivityNotifier, safeHref } from "../src/modules/notifications";

// L26: completed actions notify the people who care, never the actor.
const A = "aaaaaaaaaaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbbbbbbbbbb";
const C = "cccccccccccccccccccccccc";

function setup(admins: string[] = [B, C]) {
  const createForRecipients = vi.fn(async () => []);
  const notifier = createActivityNotifier({ createForRecipients } as never, {
    admins: async () => admins,
  });
  return { notifier, createForRecipients };
}

const base = {
  organizationId: "org",
  actorId: A,
  title: "AUD-0042 completed",
  message: "3 findings",
  href: "/audits/internal?audit=x",
  referenceType: "audits",
  referenceModuleId: "x",
};

describe("activity notifier", () => {
  it("skips the actor, duplicates and non-user ids; carries the link", async () => {
    const { notifier, createForRecipients } = setup();
    await notifier.notify({ ...base, to: [A, B, B, "Jo Bloggs", null] });
    const input = (createForRecipients.mock.calls[0] as unknown as [{ recipients: Array<Record<string, unknown>> }])[0];
    expect(input.recipients).toHaveLength(1);
    expect(input.recipients[0]).toMatchObject({
      recipientUserId: B,
      screenIdentifier: "link",
      referenceType: "audits",
      params: { id: "x", href: "/audits/internal?audit=x" },
    });
  });

  it("'admins' fans out to the admins; nothing is sent when only the actor would get it", async () => {
    const { notifier, createForRecipients } = setup([A, C]);
    await notifier.notify({ ...base, to: "admins" });
    expect((createForRecipients.mock.calls[0] as unknown as [{ recipients: unknown[] }])[0].recipients).toHaveLength(1);
    createForRecipients.mockClear();
    await notifier.notify({ ...base, to: [A] });
    expect(createForRecipients).not.toHaveBeenCalled();
  });

  it("never throws, and refuses links that leave the app", async () => {
    const onError = vi.fn();
    const notifier = createActivityNotifier(
      { createForRecipients: async () => Promise.reject(new Error("db down")) } as never,
      { admins: async () => [B], onError }
    );
    await expect(notifier.notify({ ...base, to: "admins" })).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalled();
    expect(safeHref("//evil.example")).toBeNull();
    expect(safeHref("https://evil.example")).toBeNull();
    expect(safeHref("/training?person=1")).toBe("/training?person=1");
  });
});
