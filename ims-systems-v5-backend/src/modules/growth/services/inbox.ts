/**
 * Tender packs by email: each organisation gets <name>-<code>@GROWTH_INBOUND_DOMAIN.
 * SendGrid Inbound Parse posts each message to a secret webhook; the first
 * readable attachment (or the message text) becomes a bid, drafted by ALICE.
 */
import { randomBytes } from "node:crypto";
import { ForbiddenError } from "../../../shared";
import { InboxModel, type InboxRow } from "../repositories/engine.models";
import type { EngineContext, MaybeIdentity } from "./engine-context";
import type { GrowthAlerts } from "./growth-alerts";

const READABLE = /\.(xlsx|xlsm|xls|docx|pdf|csv|txt)$/i;
const MAX_BYTES = 25 * 1024 * 1024;
const PER_DAY = 30;

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24) || "bids";

/** "Jo Bloggs <jo@buyer.gov.uk>" → { name, email } */
export function parseAddress(raw: string) {
  const m = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  const email = (m ? m[2]! : raw).trim().toLowerCase();
  return { name: (m?.[1] ?? "").trim(), email };
}

export function createInbox(ctx: EngineContext, alerts: GrowthAlerts) {
  const { deps, now } = ctx;
  const domain = () => (deps.setup?.inboundDomain || "").trim().toLowerCase();
  const enabled = () => !!domain() && ctx.proofsOn && !!deps.alerts;
  const token = () => ctx.derive("inbound").toString("base64url").slice(0, 32);

  async function ensure(organizationId: string): Promise<InboxRow> {
    const found = await InboxModel().findOne({ organizationId }).lean<InboxRow>();
    if (found) return found;
    const base = slug(await deps.orgName(organizationId));
    for (let i = 0; i < 5; i++) {
      const local = `${base}-${randomBytes(3).toString("hex")}`;
      try {
        await InboxModel().create({ organizationId, local });
        return (await InboxModel().findOne({ organizationId }).lean<InboxRow>())!;
      } catch (e) {
        if ((e as { code?: number }).code !== 11000) throw e;
        const again = await InboxModel().findOne({ organizationId }).lean<InboxRow>();
        if (again) return again;
      }
    }
    throw new Error("Could not create an inbox address");
  }

  /** The organisation's forwarding address, or null when inbound email is off. */
  async function address(identity: MaybeIdentity) {
    const { organizationId } = await ctx.require(identity, "read");
    if (!enabled()) return { enabled: false as const, address: null };
    const row = await ensure(organizationId);
    return { enabled: true as const, address: `${row.local}@${domain()}`, received: row.received };
  }

  /** Path for SendGrid Inbound Parse (secret; shown to admins in Growth setup). */
  const webhookPath = () => (enabled() ? `/api/v1/public/growth/inbound/${token()}` : null);

  /** Checks the webhook secret before the message body is read. */
  function authorize(secret: string) {
    if (!enabled() || !ctx.safeEqual(secret, token())) throw new ForbiddenError("Not allowed");
  }

  async function receive(secret: string, form: FormData) {
    authorize(secret);
    const field = (k: string) => {
      const v = form.get(k);
      return typeof v === "string" ? v : "";
    };
    let envelopeTo: string[] = [];
    try {
      envelopeTo = (JSON.parse(field("envelope") || "{}") as { to?: string[] }).to ?? [];
    } catch {
      envelopeTo = [];
    }
    const recipients = [...envelopeTo, ...field("to").split(",")].map((x) => parseAddress(x).email).filter((e) => e.endsWith(`@${domain()}`));
    const locals = [...new Set(recipients.map((e) => e.split("@")[0]!))];
    const from = parseAddress(field("from"));
    const subject = field("subject").replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, "").trim() || "Tender pack";

    // Attachments: SendGrid names them attachment1..N, with attachment-info for names.
    let info: Record<string, { filename?: string; name?: string; type?: string }> = {};
    try {
      info = JSON.parse(field("attachment-info") || "{}");
    } catch {
      info = {};
    }
    const files: Array<{ name: string; file: File }> = [];
    for (const [k, v] of form.entries()) {
      if (typeof v === "string" || !/^attachment\d+$/.test(k)) continue;
      files.push({ name: info[k]?.filename || info[k]?.name || v.name || k, file: v });
    }
    const pick = files.find((f) => READABLE.test(f.name) && f.file.size <= MAX_BYTES) ?? null;

    let accepted = 0;
    for (const local of locals) {
      const row = await InboxModel().findOne({ local }).lean<InboxRow>();
      if (!row) continue;
      const today = now().toISOString().slice(0, 10);
      const count = row.day === today ? row.dayCount : 0;
      if (count >= PER_DAY) {
        deps.logger?.warn({ organizationId: row.organizationId }, "Growth inbox daily limit reached");
        continue;
      }
      await InboxModel().updateOne({ local }, { $set: { day: today, dayCount: count + 1 }, $inc: { received: 1 } });
      const identity = await ctx.actAs(row.organizationId);
      if (!identity) continue;
      const buyer = from.name || from.email.split("@")[1]?.split(".")[0] || "Buyer";
      try {
        const created = await deps.tender.importPack(identity, {
          fileName: pick?.name ?? null,
          base64: pick ? Buffer.from(await pick.file.arrayBuffer()).toString("base64") : null,
          text: pick ? null : field("text").slice(0, 200_000) || null,
          meta: { buyer, title: subject, buyerContact: from.email, source: "email" },
        });
        await alerts.packReceived(row.organizationId, { id: created.id, buyer, title: subject, questions: created.questions });
        accepted += 1;
      } catch (err) {
        deps.logger?.warn({ err, organizationId: row.organizationId }, "Emailed tender pack could not be imported");
      }
    }
    return { accepted };
  }

  return { address, webhookPath, authorize, receive, enabled };
}

export type Inbox = ReturnType<typeof createInbox>;
