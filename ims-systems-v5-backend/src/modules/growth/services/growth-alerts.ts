/**
 * Growth Engine alerts: reminders before documents expire, ALICE tasks for the
 * work that needs someone, and notices for buyer requests and emailed packs.
 *
 * Every alert is claimed once in growth_alerts (unique per organisation and
 * key), so a restart, a missed day or several servers never repeat one.
 */
import { status as docStatus, TYPE } from "../engine/trust-documents";
import { AlertModel, TrustDocumentModel, type TrustDocumentRow } from "../repositories/engine.models";
import { toTrustDoc, type EngineContext } from "./engine-context";

const DAY = 86_400_000;
const isDup = (e: unknown) => (e as { code?: number })?.code === 11000;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Reminder stages before expiry, in days. 0 = expired. */
const STAGES = [60, 30, 7, 0] as const;
const stageFor = (daysLeft: number) => (daysLeft <= 0 ? 0 : daysLeft <= 7 ? 7 : daysLeft <= 30 ? 30 : daysLeft <= 60 ? 60 : null);

export function createGrowthAlerts(ctx: EngineContext) {
  const { deps, now } = ctx;
  const log = (o: unknown, m: string) => deps.logger?.warn(o, m);

  async function claim(organizationId: string, key: string): Promise<boolean> {
    try {
      await AlertModel().create({ organizationId, key, at: now().toISOString(), taskId: null, done: false });
      return true;
    } catch (e) {
      if (isDup(e)) return false;
      throw e;
    }
  }

  /** Tell the organisation's leads in-app and, when email is on, by email. */
  async function tell(organizationId: string, m: { title: string; body: string; link: string; linkLabel: string }) {
    const alerts = deps.alerts;
    if (!alerts) return;
    const people = await ctx.managers(organizationId);
    if (!people.length) return;
    await alerts
      .notify({ organizationId, userIds: people.map((p) => p.userId), title: m.title, body: m.body, link: m.link })
      .catch((err) => log({ err, organizationId }, "Growth in-app alert failed"));
    if (alerts.email) {
      const url = ctx.appLink(m.link);
      const html = `<p style="font:15px/1.5 Arial,sans-serif;color:#0e1a3d;margin:0 0 14px">${esc(m.body)}</p>
<p style="margin:0"><a href="${esc(url)}" style="display:inline-block;background:#002d72;color:#fff;font:600 14px Arial,sans-serif;padding:10px 16px;border-radius:10px;text-decoration:none">${esc(m.linkLabel)}</a></p>`;
      await alerts
        .email({
          organizationId,
          to: people.map((p) => p.email).filter(Boolean),
          subject: m.title,
          html,
          text: `${m.body}\n\n${m.linkLabel}: ${url}`,
        })
        .catch((err) => log({ err, organizationId }, "Growth email alert failed"));
    }
  }

  /** One task per key; returns false when it already exists. */
  async function task(
    organizationId: string,
    key: string,
    t: { title: string; description: string; dueDate: Date; sourceId: string }
  ): Promise<boolean> {
    const alerts = deps.alerts;
    if (!alerts || !(await claim(organizationId, key))) return false;
    try {
      const people = await ctx.managers(organizationId);
      const created = await alerts.createTask({ organizationId, ...t, assignees: people.slice(0, 5).map((p) => p.userId) });
      await AlertModel().updateOne({ organizationId, key }, { $set: { taskId: created.id } });
      return true;
    } catch (err) {
      // Let a later run try again.
      await AlertModel().deleteOne({ organizationId, key });
      log({ err, organizationId, key }, "Growth task could not be created");
      return false;
    }
  }

  /** Close the task made for this key, once the work is done. */
  async function closeTask(organizationId: string, key: string) {
    const row = await AlertModel().findOneAndUpdate({ organizationId, key, done: false }, { $set: { done: true } }).lean();
    if (row?.taskId && deps.alerts)
      await deps.alerts.completeTask(organizationId, row.taskId).catch((err) => log({ err, key }, "Growth task could not be closed"));
  }

  /* ---------------------------------------------------------- documents */

  async function checkDocuments(at: Date) {
    const soon = new Date(+at + 61 * DAY).toISOString().slice(0, 10);
    const docs = await TrustDocumentModel()
      .find({ archived: false, $or: [{ validTo: { $ne: null, $lte: soon } }, { validTo: null, reviewedAt: { $ne: null } }] })
      .lean<TrustDocumentRow[]>();
    let sent = 0;
    for (const d of docs) {
      const t = TYPE[d.type];
      if (!t) continue;
      const st = docStatus(toTrustDoc(d), at);
      const label = t.label;
      if (d.validTo) {
        const daysLeft = Math.ceil((+new Date(d.validTo) - +at) / DAY);
        const stage = stageFor(daysLeft);
        if (stage === null) continue;
        // Only the most urgent stage: no burst of 60/30/7 after downtime.
        if (!(await claim(d.organizationId, `doc:${d.id}:${stage}`))) continue;
        for (const s of STAGES) if (s > stage) await claim(d.organizationId, `doc:${d.id}:${s}`);
        const expired = stage === 0;
        await tell(d.organizationId, {
          title: expired ? `${label} has expired` : `${label} expires in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
          body: expired
            ? `Your ${label.toLowerCase()} expired on ${day(d.validTo)}. Bids and your trust page show it as out of date until you upload the renewal.`
            : `Your ${label.toLowerCase()}${d.issuer ? ` from ${d.issuer}` : ""} runs out on ${day(d.validTo)}. Upload the renewal to the Trust Centre so bids keep using a current document.`,
          link: `/growth/trust?upload=${d.type}`,
          linkLabel: "Upload the renewal",
        });
        sent += 1;
        if (stage <= 30)
          await task(d.organizationId, `task:doc:${d.id}`, {
            title: `Renew ${label}`,
            description: `${label} ${expired ? "expired" : "expires"} on ${day(d.validTo)}. Upload the renewal in Growth › Trust Centre.`,
            dueDate: new Date(d.validTo),
            sourceId: d.id,
          });
      } else if (st === "review-due") {
        if (!(await claim(d.organizationId, `doc:${d.id}:review`))) continue;
        await tell(d.organizationId, {
          title: `${label} is due for review`,
          body: `Your ${label.toLowerCase()} is past its review date. Review it and upload the current version so bids don’t cite an out-of-date policy.`,
          link: `/growth/trust?upload=${d.type}`,
          linkLabel: "Upload the reviewed version",
        });
        sent += 1;
        await task(d.organizationId, `task:doc:${d.id}`, {
          title: `Review ${label}`,
          description: `${label} is past its review date. Upload the reviewed version in Growth › Trust Centre.`,
          dueDate: at,
          sourceId: d.id,
        });
      }
    }
    return sent;
  }

  /** A new document replaces the old one: its reminder task is done. */
  async function documentReplaced(organizationId: string, replacedIds: string[]) {
    for (const id of replacedIds) await closeTask(organizationId, `task:doc:${id}`);
  }

  /* --------------------------------------------------------------- bids */

  async function checkBids(at: Date) {
    let made = 0;
    const orgs = await deps.tender.organisations().catch(() => []);
    for (const organizationId of orgs) {
      const identity = await ctx.actAs(organizationId);
      if (!identity) continue;
      const bids = await deps.tender.list(identity).catch(() => []);
      for (const b of bids) {
        const key = `task:bid:${b.id}`;
        const total = b.questions.length;
        const approved = b.questions.filter((q) => q.status === "approved").length;
        const finished = !!b.outcome || b.status === "submitted" || (total > 0 && approved === total);
        if (finished) {
          await closeTask(organizationId, key);
          continue;
        }
        if (!b.due) continue;
        const daysLeft = Math.ceil((+new Date(b.due) - +at) / DAY);
        if (daysLeft > 3 || daysLeft < -1) continue;
        const what = b.kind === "questionnaire" ? "questionnaire" : "bid";
        const left = total - approved;
        const ok = await task(organizationId, key, {
          title: `Finish the ${b.buyer} ${what}`,
          description: `${b.title || "Bid"} is due on ${day(b.due)}. ${left} of ${total} answer${total === 1 ? "" : "s"} still to approve. Review it in Growth › Bid review.`,
          dueDate: new Date(b.due),
          sourceId: b.id,
        });
        if (ok) {
          made += 1;
          await tell(organizationId, {
            title: `${b.buyer} ${what} is due ${daysLeft <= 0 ? "today" : `in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`}`,
            body: `${left} answer${left === 1 ? "" : "s"} still to approve before you can sign it off.`,
            link: b.kind === "questionnaire" ? "/growth/questionnaires" : `/growth/review/${b.id}`,
            linkLabel: "Open it",
          });
        }
      }
    }
    return made;
  }

  /* --------------------------------------------------- buyer requests */

  async function copyRequested(
    organizationId: string,
    r: { id: string; name: string; company: string; email: string; types: string[] }
  ): Promise<string | null> {
    const what = r.types.map((k) => TYPE[k]?.label ?? k).join(", ");
    const who = r.company || r.name;
    await tell(organizationId, {
      title: `${who} asked for copies of your documents`,
      body: `${r.name} (${r.email}) asked for: ${what}. Send them and mark the request as sent in the Trust Centre.`,
      link: "/growth/trust?tab=public",
      linkLabel: "See the request",
    });
    const key = `task:request:${r.id}`;
    await task(organizationId, key, {
      title: `Send documents to ${who}`,
      description: `${r.name} (${r.email}) asked for: ${what}. Mark the request as sent in Growth › Trust Centre › Public trust page.`,
      dueDate: new Date(+now() + 2 * DAY),
      sourceId: r.id,
    });
    const row = await AlertModel().findOne({ organizationId, key }).lean();
    return row?.taskId ?? null;
  }

  const requestDecided = (organizationId: string, requestId: string) => closeTask(organizationId, `task:request:${requestId}`);
  /** Someone asked, from the public passport, for the sections shared by link. */
  async function passportRequested(organizationId: string, r: { id: string; name: string; company: string; email: string; audience: string }) {
    const who = r.company || r.name;
    await tell(organizationId, {
      title: `${who} asked to see your full Compliance Passport`,
      body: `${r.name} (${r.email}, ${r.audience}) asked for the passport sections you share by link. Send them a private link or decline in the Trust Centre.`,
      link: "/growth/trust?tab=passport",
      linkLabel: "See the request",
    });
    await task(organizationId, `task:passport:${r.id}`, {
      title: `Answer ${who}'s passport request`,
      description: `${r.name} (${r.email}) asked to see your full Compliance Passport. Send a private link or decline in Growth › Trust Centre › Passport.`,
      dueDate: new Date(+now() + 2 * DAY),
      sourceId: r.id,
    });
  }
  const passportDecided = (organizationId: string, requestId: string) => closeTask(organizationId, `task:passport:${requestId}`);

  /** Emails a private passport link to the person who asked for it. False when not sent. */
  async function sendPassportLink(organizationId: string, m: { to: string; name: string; orgName: string; url: string; expiresAt: Date }) {
    const email = deps.alerts?.email;
    if (!email) return false;
    const until = m.expiresAt.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
    const body = `${m.orgName} shared their Compliance Passport with you. The link shows their live certifications, insurance, policies and record, and works until ${until}.`;
    const html = `<p style="font:15px/1.5 Arial,sans-serif;color:#0e1a3d;margin:0 0 14px">Hello ${esc(m.name)},</p>
<p style="font:15px/1.5 Arial,sans-serif;color:#0e1a3d;margin:0 0 14px">${esc(body)}</p>
<p style="margin:0"><a href="${esc(m.url)}" style="display:inline-block;background:#002d72;color:#fff;font:600 14px Arial,sans-serif;padding:10px 16px;border-radius:10px;text-decoration:none">Open the passport</a></p>`;
    return email({ organizationId, to: [m.to], subject: `${m.orgName}: Compliance Passport`, html, text: `Hello ${m.name},\n\n${body}\n\n${m.url}` }).catch((err) => {
      log({ err, organizationId }, "Passport link email failed");
      return false;
    });
  }


  /** Emailed tender pack received. */
  async function packReceived(organizationId: string, m: { id: string; buyer: string; title: string; questions: number }) {
    await tell(organizationId, {
      title: `Tender pack received: ${m.buyer}`,
      body: m.questions
        ? `${m.title}: ALICE read ${m.questions} question${m.questions === 1 ? "" : "s"} and started drafting from your evidence.`
        : `${m.title}: we couldn’t pick questions out of the attachment. Open the bid to add the pack or paste the questions.`,
      link: `/growth/tenders?id=${m.id}`,
      linkLabel: "Open the bid",
    });
  }

  async function runDaily() {
    const at = now();
    const docs = await checkDocuments(at).catch((err) => (log({ err }, "Growth document reminders failed"), 0));
    const bids = await checkBids(at).catch((err) => (log({ err }, "Growth bid checks failed"), 0));
    return { docs, bids };
  }

  return {
    runDaily,
    documentReplaced,
    copyRequested,
    requestDecided,
    passportRequested,
    passportDecided,
    sendPassportLink,
    packReceived,
    checkDocuments,
    checkBids,
  };
}

export type GrowthAlerts = ReturnType<typeof createGrowthAlerts>;

/** Run shortly after boot, then every 6 hours (claims stop repeats). */
export function startGrowthAlertsSchedule(alerts: GrowthAlerts, logger?: { error(o: unknown, m?: string): void }) {
  const run = () => void alerts.runDaily().catch((err) => logger?.error({ err }, "Growth alerts run failed"));
  const first = setTimeout(run, 45_000);
  const every = setInterval(run, 6 * 3600_000);
  first.unref?.();
  every.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
