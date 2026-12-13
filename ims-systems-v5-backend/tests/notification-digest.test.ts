import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { loadConfig } from "../src/config";
import { createLogger } from "../src/infrastructure/logging/logger";
import { renderEmail } from "../src/infrastructure/email/templates";
import {
  createNotificationDigestService,
  createNotificationOutbox,
  localDayAndHour,
} from "../src/infrastructure/notification-digest";
import { createEmailSystem } from "../src/infrastructure/queue";
import { createMemoryMongo } from "./helpers/memory-mongo";

const TEN = new Date("2026-11-30T10:00:00Z");
const at = (minutes: number) => new Date(TEN.getTime() + minutes * 60_000);

describe("notification digest", () => {
  let server: MongoMemoryServer;

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_notification_digest");
    await mongoose.connect(server.getUri());
  });
  afterAll(async () => {
    await mongoose.disconnect();
    await server?.stop({ doCleanup: true, force: true }).catch(() => undefined);
  });
  beforeEach(async () => {
    await mongoose.connection.db!.collection("notificationemailoutbox").deleteMany({});
    await mongoose.connection.db!.collection("notificationemailslots").deleteMany({});
  });

  function setup() {
    const outbox = createNotificationOutbox();
    const send = vi.fn(async (_input: Record<string, unknown>) => ({
      mode: "direct" as const,
    }));
    const make = () =>
      createNotificationDigestService({
        outbox,
        email: { sendTransactional: send as never },
        hour: 7,
        timeZone: "Europe/London",
        settleMs: 15 * 60_000,
        resolveOrganisationName: async (id) => `Org ${id}`,
      });
    const add = (over: Record<string, unknown> = {}, now = TEN) =>
      outbox.add(
        { to: "ada@x.com", subject: "S", html: "<p>raw</p>", text: "T", organizationId: "o1", ...over },
        now
      );
    return { send, service: make(), make, add };
  }

  it("batches, waits for the settle window, and sends once per day", async () => {
    const { send, service, add } = setup();
    const { html, text } = renderEmail("document-authorisation-requested", {
      documentName: "Policy <A>",
      reference: "D-1",
      viewUrl: "https://ims.test/doc",
    });
    await add({ subject: "One", html, text });
    await add({ subject: "Two", to: "ADA@x.com" });

    expect(await service.runOnce(at(5))).toBe(0);
    expect(await service.runOnce(at(20))).toBe(1);
    const mail = send.mock.calls[0]![0] as { html: string; subject: string; category: string };
    expect(mail).toMatchObject({
      to: "ada@x.com",
      category: "digest",
      subject: "Org o1: 2 notifications",
    });
    expect(mail.html).toContain("https://ims.test/doc");
    expect(mail.html).toContain("Policy &lt;A&gt;");
    expect(mail.html.match(/<html/g)).toHaveLength(1);

    await add({ subject: "Three" }, at(30));
    expect(await service.runOnce(at(120))).toBe(0);
    expect(await service.runOnce(at(24 * 60))).toBe(1);
    expect(send.mock.calls[1]![0]).toMatchObject({ subject: "Three" });
  });

  it("caps per person and per organisation, hiding co-recipients", async () => {
    const { send, service, add } = setup();
    await add({ to: ["ada@x.com", "bob@x.com"] });
    await add({ organizationId: "o2" });
    expect(await service.runOnce(at(20))).toBe(3);
    expect(send.mock.calls.every(([m]) => typeof m.to === "string")).toBe(true);
  });

  it("sends one email when two instances flush together", async () => {
    const { send, make, add } = setup();
    await add();
    await Promise.all([make().runOnce(at(20)), make().runOnce(at(20))]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("ignores repeated dedupe keys, also after sending", async () => {
    const { send, service, add } = setup();
    await add({ dedupeKey: "k" });
    await add({ dedupeKey: "k" });
    await service.runOnce(at(20));
    await add({ dedupeKey: "k" }, at(30));
    expect(await service.runOnce(at(24 * 60))).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("retries failed delivery later and keeps the items", async () => {
    const { send, service, add } = setup();
    await add();
    send.mockRejectedValueOnce(new Error("smtp down"));
    expect(await service.runOnce(at(20))).toBe(0);
    expect(await service.runOnce(at(25))).toBe(0);
    expect(await service.runOnce(at(51))).toBe(1);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("carries attachments and holds mail until the digest hour", async () => {
    const { send, service, add } = setup();
    const early = new Date("2026-11-30T05:00:00Z");
    await add({ attachments: [{ filename: "invite.ics", contentBase64: "YQ==" }] }, early);
    expect(await service.runOnce(new Date("2026-11-30T06:30:00Z"))).toBe(0);
    expect(await service.runOnce(new Date("2026-11-30T07:00:00Z"))).toBe(1);
    expect(send.mock.calls[0]![0]).toMatchObject({
      attachments: [expect.objectContaining({ filename: "invite.ics" })],
    });
  });

  it("defers only notification mail in the email system", async () => {
    const config = loadConfig({
      NODE_ENV: "test",
      MONGODB_URI: server.getUri(),
      LOG_LEVEL: "silent",
      SECURITY_PROVIDER: "development-stub",
      EMAIL_ENABLED: "true",
      EMAIL_PROVIDER: "logging",
    });
    const email = createEmailSystem({
      config,
      logger: createLogger({ level: "silent" }),
      notificationOutbox: createNotificationOutbox(),
    });
    const base = { to: "a@x.com", subject: "S", html: "<p>x</p>" };
    const mode = async (category: "notification" | "transactional" | "system" | "digest") =>
      (await email.sendTransactional({ ...base, category })).mode;
    expect(await mode("notification")).toBe("deferred");
    expect(await mode("transactional")).toBe("direct");
    expect(await mode("system")).toBe("direct");
    expect(await mode("digest")).toBe("direct");
    expect((await email.sendBulk(base)).mode).toBe("direct");
    await email.close();
  });

  it("uses the local calendar day across DST", () => {
    expect(localDayAndHour(new Date("2026-06-30T23:30:00Z"), "Europe/London")).toEqual({
      day: "2026-07-01",
      hour: 0,
    });
  });
});
