/**
 * What is switched on for Growth on this server. Screens hide anything that
 * would not work; admins see a checklist of what to set and where.
 */
import { GROWTH_RESOURCE } from "../types";
import type { AccountingService } from "./accounting";
import type { EngineContext, MaybeIdentity } from "./engine-context";
import type { Inbox } from "./inbox";

export function createSetupStatus(ctx: EngineContext, inbox: Inbox, accounting: AccountingService) {
  const { deps } = ctx;
  return async function setupStatus(identity: MaybeIdentity) {
    const { identity: id, organizationId } = await ctx.require(identity, "read");
    const canManage = await deps.authorizer
      .allow({ identity: id, action: "manage", resourceType: GROWTH_RESOURCE, organizationId })
      .catch(() => false);
    const acc = await accounting.status(identity);
    const s = deps.setup;
    const features = {
      files: !!deps.files,
      proofLinks: ctx.proofsOn,
      email: !!deps.alerts?.email,
      alerts: !!deps.alerts,
      inbound: inbox.enabled(),
      xero: acc.xero.available,
      quickbooks: acc.quickbooks.available,
      score: !!deps.score,
      feed: !!s?.feed,
    };
    const items = [
      {
        key: "files",
        label: "Document uploads",
        ok: features.files,
        detail: features.files
          ? "Trust Centre uploads are on."
          : "Set FILES_ENABLED=true and FILES_PROVIDER (s3 with AWS keys and bucket, or local), then restart the backend.",
      },
      {
        key: "proofLinks",
        label: "Buyer proof links",
        ok: features.proofLinks,
        detail: features.proofLinks
          ? "Bids carry a proof link per source. Keep PROOF_LINK_SECRET unchanged: changing it breaks links already sent."
          : "Set PROOF_LINK_SECRET to a long random value (openssl rand -base64 48) and restart the backend.",
      },
      {
        key: "email",
        label: "Reminder emails",
        ok: features.email,
        detail: features.email
          ? "Expiry reminders and alerts are emailed to Super Admins and Heads of Service."
          : "Reminders still appear in the app and as tasks. To email them too, set EMAIL_ENABLED=true with SENDGRID_API_KEY (and REDIS_URL for the queue).",
      },
      {
        key: "feed",
        label: "Tender feed (Opportunities)",
        ok: features.feed,
        detail: features.feed
          ? "Public tender notices are imported daily and matched to your evidence."
          : "Set GROWTH_FEED_ENABLED=true and restart the backend. Until then Opportunities shows no new notices.",
      },
      {
        key: "inbound",
        label: "Tender packs by email",
        ok: features.inbound,
        detail: features.inbound
          ? "Forward tender packs to your Growth address (shown in Tenders)."
          : !s?.inboundDomain
            ? "Set GROWTH_INBOUND_DOMAIN (e.g. bids.yourcompany.com), point its MX record to mx.sendgrid.net and add the webhook below in SendGrid Inbound Parse."
            : "Also needs PROOF_LINK_SECRET.",
        ...(canManage && features.inbound ? { webhookUrl: ctx.appLink(inbox.webhookPath()!) } : {}),
      },
      {
        key: "xero",
        label: "Xero",
        ok: features.xero,
        detail: features.xero
          ? "Owners can connect Xero in Business value › Update figures."
          : `Set XERO_CLIENT_ID and XERO_CLIENT_SECRET (and CLIENT_URL, PROOF_LINK_SECRET). Redirect URI: ${ctx.appLink("/growth/value/connect/xero")}`,
      },
      {
        key: "quickbooks",
        label: "QuickBooks",
        ok: features.quickbooks,
        detail: features.quickbooks
          ? `Owners can connect QuickBooks in Business value › Update figures (${s?.quickbooks?.environment ?? "sandbox"}).`
          : `Set QUICKBOOKS_CLIENT_ID, QUICKBOOKS_CLIENT_SECRET and QUICKBOOKS_ENVIRONMENT (and CLIENT_URL, PROOF_LINK_SECRET). Redirect URI: ${ctx.appLink("/growth/value/connect/quickbooks")}`,
      },
    ];
    return { canManage, features, items, accounting: acc };
  };
}
