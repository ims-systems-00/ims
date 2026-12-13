import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { notify } from "@/shared/lib/toast";
import * as api from "../api/engine";
import { BrowserBar, Failed, Ge, Loading, Modal, PageHead, RingSvg, Seg } from "../components/engine-ui";
import { copyText, geToast, scoreColor } from "../lib/engine-ui";
import { useEngineMutation, useGrowthSetup, useTrust, useTrustActivity } from "../hooks/use-engine";
import { useGrowthCan } from "../hooks/use-growth-can";
import { celebrateGrowth } from "../lib/celebrate-growth";
import { TrustPageView } from "../components/trust-page-view";
import { PassportTab } from "./passport-tab";
import { GrowthSetupBanner } from "./growth-setup-page";
import { absoluteLink, fileExt, fmtD, money } from "../lib/engine-format";
import type { TrustDocument, TrustOverview, TrustType } from "../engine-types";

const ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg";

/** Best guess at the document type from its file name (the server re-checks everything). */
const ALIASES: Array<[RegExp, string]> = [
  [/\b9001\b/, "iso9001"],
  [/\b14001\b/, "iso14001"],
  [/\b45001\b/, "iso45001"],
  [/\b27001\b/, "iso27001"],
  [/cyber\s*essentials\s*(plus|\+)/, "cyberEssentialsPlus"],
  [/cyber\s*essentials/, "cyberEssentials"],
  [/\b(chas|safecontractor|constructionline|ssip|smas)\b/, "ssip"],
  [/public\s*liab|\bpl\b/, "publicLiability"],
  [/employer'?s?\s*liab|\bel\b/, "employersLiability"],
  [/professional\s*indemn|\bpi\b/, "professionalIndemnity"],
  [/carbon\s*reduction|\bcrp\b/, "carbonReductionPlan"],
  [/modern\s*slavery/, "modernSlavery"],
];
function guessType(name: string, types: TrustType[]): string | null {
  const n = name.toLowerCase().replace(/[_.-]+/g, " ");
  for (const [re, key] of ALIASES) if (re.test(n) && types.some((t) => t.key === key)) return key;
  const hit = types.find((t) => n.includes(t.label.toLowerCase().replace(/ (certificate|insurance|policy|statement)$/, "")));
  return hit?.key ?? null;
}

const STATUS_CHIP = (d: TrustDocument): [string, string] => {
  switch (d.status) {
    case "valid":
      return ["ok", d.validTo ? `Valid to ${fmtD(d.validTo)}` : "Current"];
    case "expiring":
      return ["warn", `Expires in ${d.daysLeft ?? "?"} days`];
    case "expired":
      return ["bad", `Expired ${fmtD(d.validTo)}`];
    case "review-due":
      return ["bad", "Review overdue"];
    case "review-soon":
      return ["warn", "Review due soon"];
    default:
      return ["mute", "Archived"];
  }
};

/* ---------------------------------------------------------- upload modal */

function UploadModal({ trust, file, type, onDone }: { trust: TrustOverview; file: File | null; type: string | null; onDone: () => void }) {
  const guess = file ? guessType(file.name, trust.types) : null;
  const [key, setKey] = useState(type ?? guess ?? "publicLiability");
  const [picked, setPicked] = useState<File | null>(file);
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = useEngineMutation(api.createTrustDocument);
  const t = trust.types.find((x) => x.key === key)!;
  const shared = trust.settings.share[key] ?? t.share;

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const errors: Record<string, string> = {};
    const amount = v.amount ? Number(String(v.amount).replace(/[^\d.]/g, "")) : null;
    if (!picked) errors.file = "Upload the document";
    if (t.expires && !v.validTo) errors.validTo = "Add the expiry date so we can remind you before it runs out";
    if (t.amount && !(Number(amount) > 0)) errors.amount = "Add the level of cover, e.g. 10000000 for £10m";
    if (t.issuer && !v.issuer?.trim()) errors.issuer = "Add who issued it (certification body or scheme)";
    if (v.validFrom && v.validTo && v.validTo < v.validFrom) errors.validTo = "Expiry is before the start date";
    setErr(errors);
    if (Object.keys(errors).length || !picked) return;
    setBusy(true);
    try {
      const up = await api.uploadTrustFile(picked);
      const r = await save.mutateAsync({
        type: key,
        fileName: picked.name,
        fileMeta: up.fileMeta,
        issuer: v.issuer?.trim() || null,
        amount,
        validFrom: v.validFrom || null,
        validTo: v.validTo || null,
        reviewedAt: v.reviewedAt || null,
        share: v.share === "on",
      });
      onDone();
      const line = `Tender-ready ${r.readiness.before}% → ${r.readiness.after}%`;
      if (t.group === "certification")
        void celebrateGrowth("cert", {
          label: t.label,
          issuer: r.document.issuer,
          validTo: r.document.validTo,
          before: r.readiness.before,
          after: r.readiness.after,
          chips: [line, "Used in every bid"],
        });
      else geToast(`${t.label} saved`, [line]);
    } catch (x) {
      setErr({ form: x instanceof Error ? x.message : "Couldn’t save the document" });
    } finally {
      setBusy(false);
    }
  };

  const ferr = (k: string) => (err[k] ? <small className="ferr">{err[k]}</small> : null);
  return (
    <Modal onClose={onDone} label={file ? "Add document" : `Upload ${t.label}`}>
      <form onSubmit={submit} noValidate>
        <h2>{file ? "Add document" : `Upload ${t.label}`}</h2>
        {file ? (
          <p className="fline">
            <span className="dicon">{fileExt(file.name)}</span>
            {file.name}
            {guess ? <span className="st-chip ok">Recognised as {trust.types.find((x) => x.key === guess)?.label}</span> : null}
          </p>
        ) : (
          <label className="fld">
            <span>File</span>
            <input type="file" accept={ACCEPT} onChange={(e) => setPicked(e.target.files?.[0] ?? null)} />
            {ferr("file")}
          </label>
        )}
        <label className="fld">
          <span>What is it?</span>
          <select value={key} onChange={(e) => setKey(e.target.value)}>
            {Object.entries(trust.groups).map(([g, gl]) => (
              <optgroup key={g} label={gl}>
                {trust.types
                  .filter((x) => x.group === g)
                  .map((x) => (
                    <option key={x.key} value={x.key}>
                      {x.label}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <div key={key}>
          {t.issuer || t.amount ? (
            <label className="fld">
              <span>{t.amount ? "Insurer" : "Issued by"}</span>
              <input name="issuer" placeholder={t.amount ? "e.g. Aviva" : "e.g. BSI, IASME, CHAS"} />
              {ferr("issuer")}
            </label>
          ) : null}
          {t.amount ? (
            <label className="fld">
              <span>Level of cover (£)</span>
              <input name="amount" inputMode="numeric" placeholder="10000000" />
              {t.hint ? <small>{t.hint}</small> : null}
              {ferr("amount")}
            </label>
          ) : null}
          {t.expires ? (
            <div className="two">
              <label className="fld">
                <span>Valid from</span>
                <input type="date" name="validFrom" />
              </label>
              <label className="fld">
                <span>Expires</span>
                <input type="date" name="validTo" />
                <small>We remind you 60, 30 and 7 days before</small>
                {ferr("validTo")}
              </label>
            </div>
          ) : (
            <label className="fld">
              <span>Last reviewed</span>
              <input type="date" name="reviewedAt" defaultValue={new Date().toISOString().slice(0, 10)} />
              <small>{t.review ? `Reviewed every ${t.review} months` : "No expiry"}</small>
            </label>
          )}
          <label className="chk">
            <input type="checkbox" name="share" defaultChecked={shared} /> Show on my public trust page
          </label>
        </div>
        <p className="perr" role="alert">
          {err.form}
        </p>
        <div className="row end">
          <button type="button" className="btn" onClick={onDone}>
            Cancel
          </button>
          <button className="btn pri" disabled={busy}>
            {busy ? "Saving…" : "Save to Trust Centre"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------------------------------------------------------- documents tab */

function DocumentsTab({
  trust,
  canEdit,
  canUpload,
  focus,
  upload,
}: {
  trust: TrustOverview;
  canEdit: boolean;
  /** Uploads are on for this server and the user may make them. */
  canUpload: boolean;
  focus: string | null;
  upload: (o: { type?: string; files?: File[] }) => void;
}) {
  const r = trust.readiness;
  const [over, setOver] = useState(false);
  const settings = useEngineMutation(api.updateTrustSettings);
  const typeOf = useMemo(() => Object.fromEntries(trust.types.map((t) => [t.key, t])), [trust.types]);

  const open = async (id: string) => {
    try {
      const { url } = await api.openTrustFile(id);
      window.open(url, "_blank", "noopener");
    } catch (e) {
      notify.error(e);
    }
  };
  // Show the switch moved while it saves.
  const share = { ...trust.settings.share, ...(settings.isPending ? settings.variables?.share : {}) };
  const setShare = (type: string, on: boolean) =>
    settings.mutate({ share: { ...share, [type]: on } }, { onError: (e) => notify.error(e) });
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (canUpload && e.dataTransfer.files.length) upload({ files: [...e.dataTransfer.files] });
  };

  return (
    <>
      <div className="tc-top">
        <section className="card ready">
          <div className="ring big2">
            <RingSvg pct={r.score} size={120} stroke={11} color={scoreColor(r.score)} />
            <b>{r.score}%</b>
          </div>
          <div>
            <h2>Tender-ready pack</h2>
            <p className="muted">
              {r.have.length} of {r.have.length + r.missing.length} documents buyers usually ask for
              {r.attention.length ? ` · ${r.attention.length} need attention` : ""}
            </p>
            <ul className="miss">
              {r.attention.slice(0, 2).map((a) => (
                <li key={a.docId}>
                  <span className={`st-chip ${a.status === "expired" || a.status === "review-due" ? "bad" : "warn"}`}>
                    {a.status === "expired" ? "Expired" : a.status === "expiring" ? "Expiring" : "Review"}
                  </span>
                  {a.label}
                  {canUpload ? (
                    <button type="button" className="lnk" onClick={() => upload({ type: a.key })}>
                      Update
                    </button>
                  ) : null}
                </li>
              ))}
              {r.missing.slice(0, 4).map((m) => (
                <li key={m.key}>
                  <span className={`st-chip ${m.pack === "core" ? "bad" : "mute"}`}>{m.pack === "core" ? "Missing" : "Recommended"}</span>
                  {m.label}
                  {canUpload ? (
                    <button type="button" className="lnk" onClick={() => upload({ type: m.key })}>
                      Upload
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        </section>
        {canUpload ? (
          <label
            className={`card dropz${over ? " over" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={drop}
          >
            <input
              type="file"
              multiple
              accept={ACCEPT}
              hidden
              onChange={(e) => {
                if (e.target.files?.length) upload({ files: [...e.target.files] });
                e.target.value = "";
              }}
            />
            <span className="dz-ic">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 16V4M6 10l6-6 6 6M4 20h16" />
              </svg>
            </span>
            <b>Drop documents here</b>
            <span className="muted">
              Insurance certificates, ISO and scheme certificates, policies, accounts. We recognise the type and remind you before anything expires.
            </span>
            <span className="btn sm pri">Choose files</span>
          </label>
        ) : canEdit ? (
          <section className="card dropz off" role="note">
            <b>Document uploads are switched off on this server</b>
            <span className="muted">
              Ask your administrator to turn on file storage.{" "}
              <Link to="/growth/setup">See what’s needed</Link>
            </span>
          </section>
        ) : null}
      </div>
      <section className="card">
        {trust.documents.length === 0 ? <p className="muted">Nothing here yet. Add your insurance and certificates to start your tender-ready pack.</p> : null}
        {Object.entries(trust.groups).map(([g, gl]) => {
          const items = trust.documents.filter((d) => d.group === g);
          if (!items.length) return null;
          return (
            <div key={g}>
              <h3 className="grp-h">{gl}</h3>
              {items.map((d) => {
                const [cls, label] = STATUS_CHIP(d);
                const t = typeOf[d.type];
                return (
                  <div className={`docrow${focus === d.id ? " focus" : ""}`} key={d.id} id={`doc-${d.id}`}>
                    <span className="dicon">{fileExt(d.fileName)}</span>
                    <div className="dmain">
                      <b>{d.label}</b>
                      <small>{[d.issuer, d.amount ? `${money(d.amount)} cover` : null, d.fileName].filter(Boolean).join(" · ")}</small>
                    </div>
                    <span className={`st-chip ${cls}`}>{label}</span>
                    <label className="sw" title="Show on your public trust page">
                      <input
                        type="checkbox"
                        aria-label={`Show ${d.label} on your public trust page`}
                        checked={share[d.type] ?? t?.share ?? true}
                        disabled={!canEdit || settings.isPending}
                        onChange={(e) => setShare(d.type, e.target.checked)}
                      />
                      <span />
                    </label>
                    {d.fileMeta ? (
                      <button type="button" className="btn sm" onClick={() => open(d.id)}>
                        View
                      </button>
                    ) : null}
                    {canUpload ? (
                      <button type="button" className="btn sm" onClick={() => upload({ type: d.type })}>
                        {d.status === "valid" ? "Replace" : "Upload new"}
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          );
        })}
      </section>
    </>
  );
}

/* ---------------------------------------------------------- public tab */

function PublicTab({ trust, canEdit, canManage }: { trust: TrustOverview; canEdit: boolean; canManage: boolean }) {
  const save = useEngineMutation(api.updateTrustSettings);
  // Show a change straight away while it saves.
  const s = { ...trust.settings, ...(save.isPending ? save.variables : {}) };
  const live = trust.settings.enabled && !!trust.settings.slug;
  // The owner's preview does not count as a buyer view.
  const page = useQuery({ queryKey: ["growth", "trust", "preview", trust.settings.slug], queryFn: api.getTrustPreview, enabled: live });
  const activity = useTrustActivity();
  const decide = useEngineMutation(({ id, d }: { id: string; d: "sent" | "declined" }) => api.decideTrustRequest(id, d));
  const [slug, setSlug] = useState(s.slug ?? "");
  const [copied, setCopied] = useState(false);
  useEffect(() => setSlug(trust.settings.slug ?? ""), [trust.settings.slug]);
  const link = s.slug ? absoluteLink(`/trust/${s.slug}`) : "";

  const update = (patch: Parameters<typeof api.updateTrustSettings>[0], done?: string) =>
    save.mutate(patch, { onSuccess: () => done && geToast(done), onError: (e) => notify.error(e) });

  const p = page.data;
  return (
    <div className="tgrid">
      <div className="browser">
        <BrowserBar url={link.replace(/^https?:\/\//, "") || "Your public trust page"} />
        <div className="tp tv-page">
          {!live ? (
            <p className="muted">
              Your public trust page is off. Turn it on to give buyers one link that always shows your current certificates and insurance.
            </p>
          ) : page.isLoading ? (
            <p className="muted">Loading…</p>
          ) : p ? (
            <TrustPageView
              page={p}
              updated="updated live"
              empty={<p className="muted">No documents are shared yet. Turn documents on in Documents.</p>}
              action={
                p.requestAccess ? (
                  <button type="button" className="btn pri" disabled title="Buyers use this on the live page">
                    Request copies
                  </button>
                ) : undefined
              }
            />
          ) : (
            <p className="muted">Couldn’t load the preview.</p>
          )}
        </div>
      </div>
      <aside className="card">
        <h2>Share</h2>
        {canEdit ? (
          <label className="chk">
            <input type="checkbox" checked={s.enabled} disabled={save.isPending} onChange={(e) => update({ enabled: e.target.checked }, e.target.checked ? "Public trust page is live" : "Public trust page turned off")} />{" "}
            Public trust page on
          </label>
        ) : null}
        {link ? (
          <div className="link">
            <input value={link} aria-label="Trust page link" readOnly />
            <button
              type="button"
              className="btn sm pri"
              onClick={async () => {
                setCopied(await copyText(link));
              }}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        ) : null}
        <small className="muted">Added to every bid and questionnaire automatically. Turn any document off in Documents.</small>
        {canEdit ? (
          <form
            className="fld"
            style={{ marginTop: 12 }}
            onSubmit={(e) => {
              e.preventDefault();
              update({ slug: slug.trim() || null }, "Page address saved");
            }}
          >
            <span>Page address</span>
            <div className="link">
              <input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="your-company" aria-label="Page address" />
              <button className="btn sm" disabled={save.isPending}>
                Save
              </button>
            </div>
          </form>
        ) : null}
        {canEdit ? (
          <>
            <label className="chk">
              <input type="checkbox" checked={s.requestAccess} onChange={(e) => update({ requestAccess: e.target.checked })} /> Let buyers request copies
            </label>
            <label className="chk">
              <input type="checkbox" checked={s.showRating} onChange={(e) => update({ showRating: e.target.checked })} /> Show my Relyable rating
            </label>
          </>
        ) : null}

        <h2 style={{ marginTop: 20 }}>Who’s looking</h2>
        {activity.data?.viewers.length ? (
          <ul className="list views">
            {activity.data.viewers.slice(0, 8).map((v) => (
              <li key={`${v.kind}-${v.ref}`}>
                <span className="dot" style={{ background: v.kind === "investor" ? "var(--won)" : v.kind === "proof" ? "var(--alice)" : "var(--navy)" }} />
                {v.ref || "Direct visit"}
                <time>
                  {v.views} view{v.views === 1 ? "" : "s"} · {fmtD(v.last)}
                </time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No views yet. Views from bid links and your page show here.</p>
        )}

        <h2 style={{ marginTop: 20 }}>Requests</h2>
        {activity.data?.requests.filter((r) => r.status === "open").length ? (
          <ul className="list">
            {activity.data.requests
              .filter((r) => r.status === "open")
              .map((r) => (
                <li key={r.id}>
                  <div>
                    <p>{r.company || r.name}</p>
                    <small>
                      {r.name} · {r.email} · asked for: {r.types.map((k) => trust.types.find((t) => t.key === k)?.label ?? k).join(", ").toLowerCase()}
                    </small>
                  </div>
                  {canManage ? (
                    <>
                      <button type="button" className="btn sm pri" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, d: "sent" }, { onSuccess: () => geToast("Marked as sent", [`Send the files to ${r.email}`]), onError: (e) => notify.error(e) })}>
                        Sent
                      </button>
                      <button type="button" className="lnk" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, d: "declined" }, { onError: (e) => notify.error(e) })}>
                        Decline
                      </button>
                    </>
                  ) : null}
                </li>
              ))}
          </ul>
        ) : (
          <p className="muted">No open requests.</p>
        )}
      </aside>
    </div>
  );
}

/* -------------------------------------------------------------- the page */

export function TrustCentrePage() {
  const q = useTrust();
  const can = useGrowthCan();
  const canEdit = can("growth:update");
  const setup = useGrowthSetup();
  // Until the server answers, assume uploads work; hide them only when it says they are off.
  const canUpload = canEdit && setup.data?.features.files !== false;
  const [params, setParams] = useSearchParams();
  const wantedTab = params.get("tab");
  const [tab, setTab] = useState<"docs" | "public" | "passport">(wantedTab === "public" || wantedTab === "passport" ? wantedTab : "docs");
  const [queue, setQueue] = useState<Array<{ file: File | null; type: string | null }>>([]);
  const focus = params.get("doc");
  const wanted = params.get("upload");
  // Act on each ?upload= link once: the URL can still carry it for a moment after saving.
  const handled = useRef<string | null>(null);

  // Links from reminders and Business value: ?upload=<type> opens the upload for that document.
  useEffect(() => {
    if (!wanted || !q.data || setup.isLoading || handled.current === wanted) return;
    handled.current = wanted;
    if (canUpload && q.data.types.some((t) => t.key === wanted)) setQueue([{ file: null, type: wanted }]);
    setParams(
      (p) => {
        p.delete("upload");
        return p;
      },
      { replace: true }
    );
  }, [wanted, q.data, canUpload, setup.isLoading, setParams]);

  useEffect(() => {
    if (focus && q.data) document.getElementById(`doc-${focus}`)?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [focus, q.data]);

  if (q.isLoading) return <Ge><Loading /></Ge>;
  if (q.error || !q.data) return <Ge><Failed error={q.error} /></Ge>;

  const upload = ({ type, files }: { type?: string; files?: File[] }) =>
    setQueue(files?.length ? files.map((f) => ({ file: f, type: null })) : [{ file: null, type: type ?? null }]);
  const head = queue[0];

  return (
    <Ge>
      <PageHead
        title="Trust Centre"
        sub="Your insurance, certificates, policies and company documents in one place. Used in every bid, questionnaire and your public trust page."
      />
      <Seg
        className="vtabs"
        value={tab}
        onChange={setTab}
        options={[
          ["docs", "Documents"],
          ["public", "Public trust page"],
          ["passport", "Passport"],
        ]}
      />
      <GrowthSetupBanner />
      {tab === "docs" ? (
        <DocumentsTab trust={q.data} canEdit={canEdit} canUpload={canUpload} focus={focus} upload={upload} />
      ) : tab === "public" ? (
        <PublicTab trust={q.data} canEdit={canEdit} canManage={can("growth:manage")} />
      ) : (
        <PassportTab canEdit={canEdit} canManage={can("growth:manage")} />
      )}
      {head ? (
        <UploadModal
          key={`${queue.length}-${head.file?.name ?? head.type}`}
          trust={q.data}
          file={head.file}
          type={head.type}
          onDone={() => setQueue((x) => x.slice(1))}
        />
      ) : null}
    </Ge>
  );
}
