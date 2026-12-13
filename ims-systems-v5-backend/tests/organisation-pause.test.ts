import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import { createApp } from "../src/app/create-app";
import { loadConfig } from "../src/config";
import { createLogger } from "../src/infrastructure/logging/logger";
import {
  createNotificationDigestService,
  createNotificationOutbox,
} from "../src/infrastructure/notification-digest";
import { createEmailSystem } from "../src/infrastructure/queue";
import {
  filterEmailRecipients,
  isUserPaused,
  withoutPausedOrganisations,
} from "../src/modules/organisation/adapters/organisation-pause";
import { createMongoAuth0Lookups } from "../src/security/auth0/create-auth0-lookups";
import { Auth0Authenticator } from "../src/security";
import { signShareToken } from "../src/modules/supplier/lib/tokens";
import { signRsvpToken } from "../src/modules/training/lib/tokens";
import { createTestApp, type TestContext } from "./helpers/create-test-app";

const RUN = "aaaaaaaaaaaaaaaaaaaaaaa1";
const OFF = "aaaaaaaaaaaaaaaaaaaaaaa2";
const ids = {
  off: "bbbbbbbbbbbbbbbbbbbbbbb1",
  run: "bbbbbbbbbbbbbbbbbbbbbbb2",
  both: "bbbbbbbbbbbbbbbbbbbbbbb3",
  none: "bbbbbbbbbbbbbbbbbbbbbbb4",
};
type Who = keyof typeof ids;
const mail = (who: Who) => `${who}@x.com`;
const oid = (id: string) => new mongoose.Types.ObjectId(id);

describe("paused organisations", () => {
  let ctx: TestContext;
  const requestPasswordChange = vi.fn(async (_email: string) => undefined);
  const jwt = (sub: string) =>
    `h.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.s`;

  const col = (name: string) => mongoose.connection.db!.collection(name);
  const setStatus = (status: string) =>
    col("organisations").updateOne({ _id: oid(OFF) }, { $set: { status } });

  const authenticator = () =>
    new Auth0Authenticator({
      verifier: {
        verify: async (token: string) => {
          const [sub, orgId] = token.split("|");
          return { sub: `auth0|${sub}`, email: `${sub}@x.com`, payload: {}, ...(orgId ? { orgId } : {}) };
        },
      } as never,
      lookups: createMongoAuth0Lookups(),
    });
  const auth = (who: Who, opts: { org?: string; bound?: string } = {}) =>
    authenticator().authenticate({
      headers: {
        authorization: `Bearer ${who}${opts.bound ? `|${opts.bound}` : ""}`,
        ...(opts.org ? { "x-org-id": opts.org } : {}),
      },
    } as never);

  function emailSystem(outbox = false) {
    const email = createEmailSystem({
      config: loadConfig({
        NODE_ENV: "test",
        MONGODB_URI: ctx.config.MONGODB_URI,
        LOG_LEVEL: "silent",
        SECURITY_PROVIDER: "development-stub",
        EMAIL_ENABLED: "true",
        EMAIL_PROVIDER: "logging",
      }),
      logger: createLogger({ level: "silent" }),
      filterRecipients: filterEmailRecipients,
      ...(outbox ? { notificationOutbox: createNotificationOutbox() } : {}),
    });
    return { email, send: vi.spyOn(email.transport, "send") };
  }
  const msg = (to: string | string[], organizationId?: string) => ({
    to,
    subject: "S",
    html: "<p>x</p>",
    ...(organizationId ? { organizationId } : {}),
  });

  beforeAll(async () => {
    ctx = await createTestApp({
      AUTH0_DOMAIN: "example.auth0.com",
      AUTH0_AUDIENCE: "https://api.example.local",
      AUTH0_DB_CONNECTION: "db",
      AUTH0_SPA_CLIENT_ID: "spa",
      AUTH0_ROPG_CLIENT_ID: "ropg",
      AUTH0_ROPG_CLIENT_SECRET: "s",
    });
    const logger = createLogger({ level: "silent" });
    ctx.app = createApp({
      config: ctx.config,
      logger,
      mongo: ctx.mongo,
      email: createEmailSystem({ config: ctx.config, logger }),
      auth0Api: {
        requestPasswordChange,
        loginWithPassword: async (email: string) => ({
          accessToken: jwt(`auth0|${email.split("@")[0]}`),
          expiresIn: 1,
          tokenType: "Bearer",
        }),
      } as never,
    }).app;
    await col("organisations").insertMany([
      { _id: oid(RUN), reference: "R", name: "Run", status: "Running", auth0OrganizationId: "org_run" },
      { _id: oid(OFF), reference: "O", name: "Off", status: "Paused", auth0OrganizationId: "org_off" },
    ] as never);
    await col("users").insertMany(
      (Object.keys(ids) as Who[]).map((who) => ({
        _id: oid(ids[who]),
        reference: who,
        firstName: who,
        lastName: "U",
        email: mail(who),
        auth0SubjectId: `auth0|${who}`,
        systemAccess: { status: "Active" },
        deletedAt: null,
      })) as never
    );
    const { getOrganisationMembershipModel } = await import(
      "../src/modules/organisation/repositories/organisation-membership.model"
    );
    await getOrganisationMembershipModel().collection.insertMany(
      [
        [OFF, ids.off],
        [RUN, ids.run],
        [OFF, ids.both],
        [RUN, ids.both],
      ].map(([organizationId, userId]) => ({
        organizationId,
        userId,
        role: "Super Admin",
        accessStatus: "Active",
        createdOn: new Date(),
      })) as never
    );
  });
  afterAll(async () => {
    await ctx?.cleanup();
  });
  beforeEach(async () => {
    await setStatus("Paused");
  });

  describe("email", () => {
    it.each(["notification", "transactional", "customer-communication", "bulk", "digest"] as const)(
      "sends no %s mail for a paused organisation",
      async (category) => {
        const { email, send } = emailSystem();
        const input = { ...msg("stranger@x.com", OFF), category };
        expect((await email.sendTransactional(input)).mode).toBe("suppressed");
        expect((await email.sendBulk(input)).mode).toBe("suppressed");
        expect(send).not.toHaveBeenCalled();
      }
    );

    it("drops its users from mail without an organisation or from another one", async () => {
      const { email, send } = emailSystem();
      expect((await email.sendTransactional(msg("OFF@x.com"))).mode).toBe("suppressed");
      expect((await email.sendTransactional(msg([mail("off")], RUN))).mode).toBe("suppressed");
      await email.sendTransactional(msg([mail("off"), mail("run"), mail("both")], RUN));
      expect(send.mock.calls.map(([m]) => m.to)).toEqual([[mail("run"), mail("both")]]);
    });

    it("still emails other organisations, new users and the iMS team", async () => {
      const { email, send } = emailSystem();
      await email.sendTransactional(msg(mail("run"), RUN));
      await email.sendTransactional(msg(mail("none")));
      await email.sendTransactional(msg(mail("run"), "public"));
      await email.sendTransactional({ ...msg("support@ims.test", OFF), category: "system" });
      expect(send).toHaveBeenCalledTimes(4);
    });

    it("discards mail queued before the pause, also after switching back on", async () => {
      await setStatus("Running");
      const { email, send } = emailSystem(true);
      expect((await email.sendTransactional({ ...msg(mail("off"), OFF), category: "notification" })).mode).toBe("deferred");
      await setStatus("Paused");
      const digest = createNotificationDigestService({
        outbox: createNotificationOutbox(),
        email,
        hour: 0,
        timeZone: "UTC",
        settleMs: 0,
      });
      await digest.runOnce(new Date(Date.now() + 1000));
      await setStatus("Running");
      await digest.runOnce(new Date(Date.now() + 25 * 3600_000));
      expect(send).not.toHaveBeenCalled();
    });

    it("sends no password reset email to its users", async () => {
      requestPasswordChange.mockClear();
      for (const who of ["off", "run"] as const) {
        const res = await request(ctx.app).post("/api/v1/auth/forgot-password").send({ email: mail(who) });
        expect(res.status).toBe(200);
      }
      expect(requestPasswordChange.mock.calls).toEqual([[mail("run")]]);
    });
  });

  describe("access", () => {
    it("blocks every way in for its users", async () => {
      const blocked = { code: "ACCOUNT_BLOCKED" };
      await expect(auth("off")).rejects.toMatchObject(blocked);
      await expect(auth("off", { org: OFF })).rejects.toMatchObject(blocked);
      await expect(auth("off", { bound: "org_off" })).rejects.toMatchObject(blocked);
      await expect(auth("off", { bound: "org_off", org: OFF })).rejects.toMatchObject(blocked);
      const login = await request(ctx.app).post("/api/v1/auth/login").send({ email: mail("off"), password: "p" });
      expect([login.status, login.body.error?.code]).toEqual([403, "ACCOUNT_BLOCKED"]);
    });

    it("lets members of several organisations into the running one only", async () => {
      expect(await auth("both", { org: RUN })).toMatchObject({ organizationId: RUN });
      expect((await auth("both", { org: OFF }))?.organizationId).toBeUndefined();
      expect((await auth("both", { bound: "org_off" }))?.organizationId).toBeUndefined();
      expect(await auth("run", { bound: "org_run" })).toMatchObject({ organizationId: RUN });
      expect(await auth("none")).toMatchObject({ subjectId: ids.none });
      const login = await request(ctx.app).post("/api/v1/auth/login").send({ email: mail("both"), password: "p" });
      expect(login.status).toBe(200);
    });

    it("rejects requests bound to it, its id in the path, and public links", async () => {
      const get = (path: string, org = RUN) => request(ctx.app).get(`/api/v1${path}`).set("x-org-id", org);
      expect((await get("/risks", OFF)).body.error?.code).toBe("ACCOUNT_BLOCKED");
      expect((await get(`/organisations/${OFF}`)).body.error?.code).toBe("ACCOUNT_BLOCKED");
      expect((await get(`/organisations/${OFF}/billing-session`)).body.error?.code).toBe("ACCOUNT_BLOCKED");
      expect((await get("/risks")).body.error?.code).not.toBe("ACCOUNT_BLOCKED");

      const share = await signShareToken("x", { organizationId: OFF } as never, new Date(Date.now() + 60_000));
      const rsvp = await signRsvpToken("x", { organizationId: OFF, sessionId: "s", personId: "p" } as never, new Date(Date.now() + 60_000));
      const codes = [];
      for (const [prefix, token] of [["/training/public/rsvp", rsvp], ["/supplier/public", share]]) {
        codes.push((await get(`${prefix}/${token}`)).body.error?.code);
      }
      expect(codes).toEqual(["ACCOUNT_BLOCKED", "ACCOUNT_BLOCKED"]);
    });

    it("hides its document and invitation links", async () => {
      const { createDocumentAccessTokenStore } = await import(
        "../src/modules/document-management/repositories/document-access-token.repository"
      );
      const { createInvitationRepository } = await import(
        "../src/modules/invitations/repositories/invitation.repository"
      );
      const { getInvitationModel } = await import(
        "../src/modules/invitations/repositories/invitation.model"
      );
      const { hashInvitationToken } = await import("../src/modules/invitations/repositories/invitation.repository");
      const links = createDocumentAccessTokenStore();
      await links.create({
        organizationId: OFF,
        documentNodeId: "n",
        purpose: "signature",
        rawToken: "raw",
        createdBy: "u",
        expiresAt: new Date(Date.now() + 60_000),
      });
      await getInvitationModel().collection.insertOne({
        organizationId: OFF,
        tokenHash: hashInvitationToken("raw"),
      } as never);
      const invitations = createInvitationRepository();
      expect(await links.findByRawToken("raw")).toBeNull();
      expect(await invitations.findByRawToken("raw")).toBeNull();
      await setStatus("Running");
      expect(await links.findByRawToken("raw")).not.toBeNull();
      expect(await invitations.findByRawToken("raw")).not.toBeNull();
    });

    it("skips it in background jobs", async () => {
      expect(await withoutPausedOrganisations([RUN, OFF])).toEqual([RUN]);
    });

    it("switches back on immediately, and treats any other status as off", async () => {
      await setStatus("Running");
      expect(await auth("off", { org: OFF })).toMatchObject({ organizationId: OFF });
      expect(await isUserPaused(ids.off)).toBe(false);
      await setStatus("Stopped");
      expect(await isUserPaused(ids.off)).toBe(true);
    });
  });
});
