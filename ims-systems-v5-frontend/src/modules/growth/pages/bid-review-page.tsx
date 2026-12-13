import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { notify } from "@/shared/lib/toast";
import * as api from "../api/engine";
import { BrowserBar, Check, Drawer, Failed, Ge, Loading, Modal, PageHead } from "../components/engine-ui";
import { copyText, geToast } from "../lib/engine-ui";
import { useBids, useReview, useReviewAction } from "../hooks/use-engine";
import { useGrowthCan } from "../hooks/use-growth-can";
import { celebrateGrowth } from "../lib/celebrate-growth";
import { absoluteLink, fmtD, plural } from "../lib/engine-format";
import type { Citation, ReviewItem, ReviewModel, ReviewPayload } from "../engine-types";

const ST: Record<ReviewItem["status"], [string, string]> = {
  approved: ["ok", "Approved"],
  draft: ["info", "To review"],
  edited: ["info", "Edited · to review"],
  "needs-you": ["warn", "Needs you"],
  "n/a": ["mute", "Completed separately"],
};
const CITE_BLOCK = ["uncited", "figure-not-in-source", "broken-ref", "missing-source"];
const PLACEHOLDER = /\[(?!\d+\])[^\]]+\]|\{\{[^}]+\}\}/;
const anchor = (ref: string) => `q-${ref.replace(/[^\w-]/g, "-")}`;
const countWords = (t: string) => (t.replace(/\[\d+\]/g, "").match(/\S+/g) ?? []).length;

/** Answer text with placeholders marked and [n] turned into citation buttons. */
function AnswerText({ it, onCite }: { it: ReviewItem; onCite: (c: Citation) => void }) {
  const parts: ReactNode[] = [];
  const re = /\s?\[(\d+)\]|\[(?!\d+\])[^\]]+\]|\{\{[^}]+\}\}/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(it.text))) {
    if (m.index > last) parts.push(it.text.slice(last, m.index));
    if (m[1]) {
      const c = it.citations.find((x) => x.n === Number(m![1]));
      parts.push(" ");
      parts.push(
        <button key={k++} type="button" className={`cite ${c && !c.usable ? "bad" : ""}`} title={c?.label ?? ""} onClick={() => c && onCite(c)}>
          {m[1]}
        </button>,
      );
    } else parts.push(<mark key={k++}>{m[0]}</mark>);
    last = re.lastIndex;
  }
  if (last < it.text.length) parts.push(it.text.slice(last));
  const inline = /\[\d+\]/.test(it.text);
  return (
    <>
      <p className="rtext">{parts}</p>
      {!inline && it.citations.length ? (
        <p className="tiny" style={{ marginTop: 4 }}>
          Sources:{" "}
          {it.citations.map((c) => (
            <button key={c.n} type="button" className={`cite ${c.usable ? "" : "bad"}`} title={c.label} onClick={() => onCite(c)}>
              {c.n}
            </button>
          ))}{" "}
          {it.citations.map((c) => c.label).join(" · ")}
        </p>
      ) : null}
    </>
  );
}

function SourceDrawer({ tenderId, cite, refLabel, onClose }: { tenderId: string; cite: Citation; refLabel: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ["growth", "source", tenderId, cite.id], queryFn: () => api.getSource(tenderId, cite.id) });
  const r = q.data?.record;
  const b = q.data?.buyerSees;
  return (
    <Drawer onClose={onClose} label="Source record">
      <small className="muted">
        Source [{cite.n}] · {cite.module ?? r?.module ?? "iMS OS"}
      </small>
      <h2>{cite.label}</h2>
      <ul className="checks">
        <li className={cite.usable ? "ok" : "bad"}>
          {cite.usable ? <Check size={18} /> : <span>!</span>}
          <span>{cite.note || (cite.usable ? "Current on the deadline" : "Not usable on the deadline")}</span>
        </li>
        {r?.reviewDate ? (
          <li className="ok">
            <Check size={18} />
            <span>Next review {fmtD(r.reviewDate)}</span>
          </li>
        ) : null}
        <li className={cite.verified ? "ok" : "warn"}>
          {cite.verified ? <Check size={18} /> : <span>!</span>}
          <span>{r?.verifiedBy ? `Verified: ${r.verifiedBy}` : cite.verified ? "Recorded in iMS OS, kept up to date" : "Self-declared"}</span>
        </li>
      </ul>
      <p className="muted" style={{ margin: "10px 0 4px" }}>
        Cited in {q.data?.used.length ? `answers ${q.data.used.join(", ")}` : `answer ${refLabel}`}
      </p>
      {r?.href ? (
        <Link className="btn sm" to={r.href} onClick={onClose}>
          Open in {r.module ?? "iMS OS"}
        </Link>
      ) : null}
      {q.isLoading ? <p className="muted">Loading…</p> : null}
      {b && r?.kind !== "answer" ? (
        <>
          <h3>What the buyer sees</h3>
          <div className="buyer">
            <BrowserBar url={q.data?.proof ? absoluteLink(q.data.proof).replace(/^https?:\/\//, "") : "Proof links are off (no signing secret set)"} />
            <div className="bp">
              <small>Evidence check</small>
              <b>{b.label}</b>
              <span>
                {b.issuer ? `${b.issuer} · ` : ""}
                {b.validTo ? `valid to ${fmtD(b.validTo)}` : "current"}
              </span>
              <div className="ok">
                {b.status.startsWith("current") ? `✓ ${b.status[0]!.toUpperCase()}${b.status.slice(1)}` : `⚠ Not current (${b.status})`}
                {b.unchangedSinceBid ? " · ✓ Unchanged since the bid" : ""}
                {b.verified ? " · ✓ Verified" : ""}
              </div>
              <small className="muted">No files or certificate numbers are shown</small>
            </div>
          </div>
          {q.data?.proof ? (
            <button type="button" className="btn sm" style={{ marginTop: 10 }} onClick={() => copyText(absoluteLink(q.data!.proof!)).then((ok) => ok && geToast("Proof link copied"))}>
              Copy proof link
            </button>
          ) : null}
        </>
      ) : null}
    </Drawer>
  );
}

function PortalModal({ tenderId, onlyRef, onClose }: { tenderId: string; onlyRef: string | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ["growth", "portal", tenderId], queryFn: () => api.getPortalCopy(tenderId) });
  const [copied, setCopied] = useState<string | null>(null);
  const list = (q.data ?? []).filter((x) => !onlyRef || x.ref === onlyRef);
  return (
    <Modal onClose={onClose} wide label="Answers for the portal">
      <h2>{onlyRef ? `Answer ${onlyRef} for the portal` : "Answers for the buyer’s portal"}</h2>
      <p className="muted" style={{ marginTop: -6 }}>
        Citation markers removed. Paste each answer into the matching box.
      </p>
      <div className="pcl">
        {q.isLoading ? <p className="muted">Loading…</p> : null}
        {list.map((x) => (
          <div className="pc" key={x.ref}>
            <div className="row sp">
              <b>
                {x.ref} {x.question}
              </b>
              <button
                type="button"
                className="btn sm"
                disabled={!x.text}
                onClick={async () => setCopied((await copyText(x.text)) ? x.ref : null)}
              >
                {copied === x.ref ? "Copied" : "Copy"}
              </button>
            </div>
            <p>{x.text || <em className="muted">Not answered yet</em>}</p>
            <small className="muted">
              {x.words} words{x.limit ? ` of ${x.limit.n}` : ""} · {x.chars} characters
            </small>
          </div>
        ))}
      </div>
      <div className="row end">
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}

function checksOf(m: ReviewModel): Array<[string, boolean, string]> {
  const p = m.progress;
  return [
    ["Every answer approved", p.approved === p.total, `${p.approved} of ${p.total}`],
    ["Every claim linked to a live record", !m.items.some((i) => i.issues.some((x) => CITE_BLOCK.includes(x.kind))), ""],
    ["Evidence current on the deadline", !m.items.some((i) => i.issues.some((x) => x.kind === "unusable-source")), ""],
    ["No placeholders left", !m.items.some((i) => PLACEHOLDER.test(i.text)), ""],
    ["Within every word limit", !m.items.some((i) => i.limit.state === "over"), ""],
  ];
}

function Review({ id, data }: { id: string; data: ReviewPayload }) {
  const can = useGrowthCan();
  const canEdit = can("growth:update") && can("tender:update");
  const act = useReviewAction(id);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [flash, setFlash] = useState<string | null>(null);
  const [cite, setCite] = useState<{ c: Citation; ref: string } | null>(null);
  const [portal, setPortal] = useState<{ ref: string | null } | null>(null);
  const [exporting, setExporting] = useState<"docx" | "pdf" | null>(null);
  const m = data.model;
  const p = m.progress;
  const so = m.signoff?.valid;
  const checks = checksOf(m);

  useEffect(() => {
    if (!flash) return;
    document.getElementById(anchor(flash))?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    const t = window.setTimeout(() => setFlash(null), 1700);
    return () => window.clearTimeout(t);
  }, [flash]);

  const run = async (body: { action: string; ref?: string; text?: string }) => {
    try {
      return await act.mutateAsync(body);
    } catch (e) {
      notify.error(e);
      return null;
    }
  };

  const approveAll = async () => {
    const r = await run({ action: "approveAll" });
    if (r) geToast(`${plural(r.approved?.length ?? 0, "answer")} approved`, r.skipped?.length ? [`${r.skipped.join(", ")} need you first`] : []);
  };
  const signOff = async () => {
    const r = await run({ action: "signoff" });
    if (!r) return;
    void celebrateGrowth("bid", {
      title: r.model.title,
      buyer: r.model.buyer,
      by: r.model.signoff?.by,
      checks: checksOf(r.model).map(([l]) => l),
      line: `Evidence re-checked · all ${r.model.progress.total} answers approved · ready to export`,
    });
  };
  const saveEdit = async (ref: string) => {
    const r = await run({ action: "edit", ref, text: draft });
    if (r) {
      setEditing(null);
      setFlash(ref);
    }
  };
  const doExport = async (format: "docx" | "pdf") => {
    setExporting(format);
    try {
      await api.downloadBid(id, format, `${m.buyer} ${m.title} response`);
    } catch (e) {
      notify.error(e);
    } finally {
      setExporting(null);
    }
  };

  const fixButton = (it: ReviewItem) => {
    if (!canEdit) return null;
    if (it.issues.some((x) => x.kind === "unusable-source"))
      return (
        <Link className="btn sm" to="/growth/trust">
          Upload the renewed document
        </Link>
      );
    return (
      <button type="button" className="btn sm" onClick={() => (setEditing(it.ref), setDraft(it.text))}>
        {PLACEHOLDER.test(it.text) ? "Fill it in" : it.text ? "Edit" : "Write the answer"}
      </button>
    );
  };

  return (
    <>
      <PageHead
        title={`${m.buyer} · full bid`}
        sub={[m.title, m.deadline ? `due ${fmtD(m.deadline)}` : null, m.daysLeft !== null ? plural(m.daysLeft, "day") + " left" : null, `${p.words.toLocaleString()} words`]
          .filter(Boolean)
          .join(" · ")}
      >
        <div className="row">
          <Link className="btn" to={`/growth/tenders?id=${id}`}>
            Back to the bid
          </Link>
          <button type="button" className="btn" onClick={() => setPortal({ ref: null })}>
            Copy all for portal
          </button>
        </div>
      </PageHead>
      <div className="rgrid">
        <nav className="card rout" aria-label="Bid outline">
          <div className="rprog">
            <b>
              {p.approved}/{p.total}
            </b>
            <span>
              approved{p.needsYou ? <> · <em>{p.needsYou} need you</em></> : null}
            </span>
            <i>
              <b style={{ width: `${p.total ? (p.approved / p.total) * 100 : 0}%` }} />
            </i>
          </div>
          {m.sections.map((s) => (
            <div className="rsec" key={s.key}>
              <small>{s.title}</small>
              {s.items.map((i) => (
                <a
                  key={i.ref}
                  href={`#${anchor(i.ref)}`}
                  className={i.status}
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById(anchor(i.ref))?.scrollIntoView?.({ behavior: "smooth", block: "start" });
                  }}
                >
                  <span className="dot" />
                  {i.ref} {i.question.length > 38 ? `${i.question.slice(0, 36)}…` : i.question}
                </a>
              ))}
            </div>
          ))}
        </nav>

        <div className="paper">
          <div className="ptitle">
            <small>Response to invitation to tender</small>
            <h2>{m.title}</h2>
            <p>{m.buyer}</p>
          </div>
          {m.sections.map((s) => (
            <section key={s.key}>
              <h2 className="psec">{s.title}</h2>
              {s.items.map((it) => {
                const [cls, lbl] = ST[it.status];
                return (
                  <article key={it.ref} id={anchor(it.ref)} className={`rq ${it.status}${flash === it.ref ? " flash" : ""}`}>
                    <header>
                      <span className="ref">{it.ref}</span>
                      <h3>{it.question}</h3>
                      <span className={`st-chip ${cls}`}>{lbl}</span>
                    </header>
                    <div className="meta">
                      {it.mandatory ? <span>Pass/fail</span> : it.weight ? <span>{it.weight}% weighting</span> : null}
                      {it.limit.state !== "none" ? (
                        <>
                          <span className={`lim ${it.limit.state}`}>
                            <i style={{ width: `${Math.min(100, (it.limit.used / it.limit.max) * 100)}%` }} />
                          </span>
                          <small>
                            {it.limit.used} / {it.limit.max} {it.limit.kind}
                          </small>
                        </>
                      ) : null}
                      {it.engine ? <span className="eng">{it.engine === "library" ? "From your approved library" : "Drafted by ALICE"}</span> : null}
                    </div>
                    {editing === it.ref ? (
                      <form
                        className="redit"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void saveEdit(it.ref);
                        }}
                      >
                        <textarea autoFocus value={draft} rows={Math.max(4, Math.ceil(draft.length / 95))} onChange={(e) => setDraft(e.target.value)} />
                        <div className="row end">
                          <span className="muted wc">{countWords(draft)} words</span>
                          <button type="button" className="btn sm" onClick={() => setEditing(null)}>
                            Cancel
                          </button>
                          <button className="btn sm pri" disabled={act.isPending}>
                            Save
                          </button>
                        </div>
                      </form>
                    ) : it.text ? (
                      <AnswerText it={it} onCite={(c) => setCite({ c, ref: it.ref })} />
                    ) : (
                      <p className="rempty">{it.why || "Not answered yet"}</p>
                    )}
                    {it.status === "needs-you" ? (
                      <div className="need">
                        <span>!</span>
                        <span>{it.why}</span>
                        {fixButton(it)}
                      </div>
                    ) : null}
                    {it.status !== "n/a" && editing !== it.ref ? (
                      <footer>
                        {it.status === "approved" ? (
                          <>
                            <span className="okby">
                              <Check /> Approved{it.approvedBy ? ` by ${it.approvedBy}` : ""}
                            </span>
                            {canEdit ? (
                              <button type="button" className="lnk" disabled={act.isPending} onClick={() => run({ action: "unapprove", ref: it.ref })}>
                                Undo
                              </button>
                            ) : null}
                          </>
                        ) : it.status !== "needs-you" && canEdit ? (
                          <button type="button" className="btn sm pri" disabled={act.isPending} onClick={() => run({ action: "approve", ref: it.ref })}>
                            Approve
                          </button>
                        ) : null}
                        {canEdit ? (
                          <button type="button" className="lnk" onClick={() => (setEditing(it.ref), setDraft(it.text))}>
                            Edit
                          </button>
                        ) : null}
                        {it.text ? (
                          <button type="button" className="lnk" onClick={() => setPortal({ ref: it.ref })}>
                            Copy for portal
                          </button>
                        ) : null}
                      </footer>
                    ) : null}
                  </article>
                );
              })}
            </section>
          ))}
          {data.appendix.length ? (
            <section className="refs">
              <h2 className="psec">Evidence references</h2>
              <ol>
                {data.appendix.map((r) => (
                  <li key={r.key}>
                    <b>{r.label}</b> · {r.status} · {r.verified} <small>{r.answers.join(", ")}</small>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
        </div>

        <aside className="card rside">
          <h2>Sign off</h2>
          <ul className="rchecks">
            {checks.map(([l, ok, dtl]) => (
              <li key={l} className={ok ? "ok" : ""}>
                {ok ? <Check /> : <span className="o" />}
                <span>
                  {l}
                  {dtl ? <small> {dtl}</small> : null}
                </span>
              </li>
            ))}
          </ul>
          {so && m.signoff ? (
            <>
              <div className="signed">
                <Check />
                <div>
                  <b>Signed off by {m.signoff.by}</b>
                  <small>
                    {new Date(m.signoff.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })} · content {m.contentHash}
                  </small>
                </div>
              </div>
              {canEdit ? (
                <button type="button" className="lnk" disabled={act.isPending} onClick={() => run({ action: "reopen" })}>
                  Withdraw sign-off
                </button>
              ) : null}
            </>
          ) : canEdit ? (
            <>
              {p.approved < p.total - p.needsYou ? (
                <button type="button" className="btn" style={{ width: "100%" }} disabled={act.isPending} onClick={approveAll}>
                  Approve all ready answers ({p.total - p.needsYou - p.approved})
                </button>
              ) : null}
              <button type="button" className="btn al" style={{ width: "100%", marginTop: 8 }} disabled={!m.canSignOff || act.isPending} onClick={signOff}>
                Sign off bid
              </button>
              <p className="tiny">
                {m.canSignOff ? "Evidence is re-checked as you sign." : `${plural(m.blockers.length, "thing")} to finish first`}
              </p>
              {!m.canSignOff && m.blockers.length ? (
                <ul className="tiny" style={{ paddingLeft: 16, margin: "4px 0 0" }}>
                  {m.blockers.slice(0, 4).map((b, i) => (
                    <li key={i}>
                      {b.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : null}
          <h3 className="vh3">Export</h3>
          <div className="exports">
            {so ? (
              <>
                {(
                  [
                    ["docx", "W", "Word document, ready to edit or upload"],
                    ["pdf", "PDF", "PDF, ready to submit"],
                  ] as const
                ).map(([fmt, icon, label]) => (
                  <button
                    key={fmt}
                    type="button"
                    className="file"
                    onClick={() => doExport(fmt)}
                    disabled={!!exporting}
                    style={{ textAlign: "left", background: "none" }}
                  >
                    <i className={fmt === "pdf" ? "p" : "w"}>{icon}</i>
                    {m.buyer} response · {label}
                    <em>{exporting === fmt ? "Preparing…" : "Download"}</em>
                  </button>
                ))}
              </>
            ) : (
              <p className="tiny">The full response with evidence references unlocks once the bid is signed off. You can copy answers for a portal at any time.</p>
            )}
          </div>
        </aside>
      </div>
      {cite ? <SourceDrawer tenderId={id} cite={cite.c} refLabel={cite.ref} onClose={() => setCite(null)} /> : null}
      {portal ? <PortalModal tenderId={id} onlyRef={portal.ref} onClose={() => setPortal(null)} /> : null}
    </>
  );
}

function Picker() {
  const bids = useBids();
  if (bids.isLoading) return <Loading />;
  if (bids.error) return <Failed error={bids.error} />;
  return (
    <>
      <PageHead title="Bid review" sub="Read the whole bid as the buyer will, check every claim against its source, then sign off" />
      <section className="card">
        {bids.data?.length ? (
          <ul className="list">
            {bids.data.map((b) => (
              <li key={b.id}>
                <span className="dot" style={{ background: b.signedOff ? "var(--won)" : b.progress.needsYou ? "var(--play)" : "var(--alice)" }} />
                <div>
                  <p>
                    {b.buyer} · {b.title}
                  </p>
                  <small>
                    {b.signedOff ? "Signed off" : `${b.progress.approved} of ${b.progress.total} approved`}
                    {b.progress.needsYou ? ` · ${b.progress.needsYou} need you` : ""}
                    {b.due ? ` · due ${fmtD(b.due)}` : ""}
                  </small>
                </div>
                <Link className="btn sm pri" to={`/growth/review/${b.id}`}>
                  Review
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">
            No bids to review yet. Add a tender pack in <Link to="/growth/tenders">Tenders</Link>.
          </p>
        )}
      </section>
    </>
  );
}

export function BidReviewPage() {
  const { id } = useParams<{ id: string }>();
  const q = useReview(id);
  return (
    <Ge>
      {!id ? <Picker /> : q.isLoading ? <Loading /> : q.error || !q.data ? <Failed error={q.error} /> : <Review id={id} data={q.data} />}
    </Ge>
  );
}
