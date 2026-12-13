/** Public Growth pages: no sign-in. Trust page, evidence proof link, investor view. */
import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useParams, useSearchParams } from "react-router-dom";
import * as api from "../api/engine";
import { Check, Modal } from "../components/engine-ui";
import { TrustPageView } from "../components/trust-page-view";
import { bandColour } from "../lib/engine-ui";
import { fmtD, gbp } from "../lib/engine-format";

const LVL = { Low: "ok", Moderate: "warn", Elevated: "bad" } as const;

function Shell({ children, wide, plain }: { children: ReactNode; wide?: boolean; plain?: boolean }) {
  return (
    <div className={`ge${plain ? " tv-page" : ""}`} style={{ minHeight: "100vh", background: "var(--bg)", padding: "40px 16px" }}>
      <main style={{ maxWidth: wide ? 1040 : 640, margin: "0 auto", position: "relative" }}>{children}</main>
      {plain ? null : (
        <p className="tiny" style={{ textAlign: "center", marginTop: 24, color: "var(--mute)" }}>
          Kept up to date in iMS OS
        </p>
      )}
    </div>
  );
}

function Gone({ message }: { message: string }) {
  return (
    <Shell>
      <section className="card" role="alert">
        <h2 style={{ marginTop: 0 }}>This link isn’t available</h2>
        <p className="muted">{message}</p>
      </section>
    </Shell>
  );
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : "The link may have expired or been withdrawn.");

/* --------------------------------------------------------------- trust page */

function RequestModal({ slug, items, onClose }: { slug: string; items: Array<{ type: string; label: string }>; onClose: () => void }) {
  const [types, setTypes] = useState<Set<string>>(new Set());
  const [err, setErr] = useState("");
  const send = useMutation({ mutationFn: (b: Parameters<typeof api.requestTrustCopies>[1]) => api.requestTrustCopies(slug, b) });
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (!v.name?.trim() || !v.email?.trim() || !v.company?.trim()) return setErr("Add your name, work email and company");
    if (!types.size) return setErr("Choose at least one document");
    setErr("");
    try {
      await send.mutateAsync({ name: v.name.trim(), email: v.email.trim(), company: v.company.trim(), types: [...types], message: v.message?.trim() ?? "" });
    } catch (x) {
      setErr(errMsg(x));
    }
  };
  return (
    <Modal onClose={onClose} label="Request copies">
      {send.isSuccess ? (
        <>
          <h2>Request sent</h2>
          <p className="muted">The supplier has your request and will send the documents to your email.</p>
          <div className="row end">
            <button type="button" className="btn pri" onClick={onClose}>
              Close
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={submit} noValidate>
          <h2>Request copies</h2>
          <div className="two">
            <label className="fld">
              <span>Your name</span>
              <input name="name" autoComplete="name" />
            </label>
            <label className="fld">
              <span>Work email</span>
              <input name="email" type="email" autoComplete="email" />
            </label>
          </div>
          <label className="fld">
            <span>Company</span>
            <input name="company" autoComplete="organization" />
          </label>
          <div className="chips">
            {items.map((i) => (
              <button
                key={i.type}
                type="button"
                className={`chip ${types.has(i.type) ? "on" : ""}`}
                aria-pressed={types.has(i.type)}
                onClick={() =>
                  setTypes((s) => {
                    const n = new Set(s);
                    if (n.has(i.type)) n.delete(i.type);
                    else n.add(i.type);
                    return n;
                  })
                }
              >
                {i.label}
              </button>
            ))}
          </div>
          <label className="fld">
            <span>Message (optional)</span>
            <textarea name="message" rows={2} />
          </label>
          <p className="perr" role="alert">
            {err}
          </p>
          <div className="row end">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn pri" disabled={send.isPending}>
              Send request
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function PublicTrustPage() {
  const { slug = "" } = useParams();
  const [params] = useSearchParams();
  const [asking, setAsking] = useState(false);
  const q = useQuery({ queryKey: ["public", "trust", slug], queryFn: () => api.getPublicTrust(slug, params.get("ref")), retry: false });
  if (q.isLoading) return <Shell wide><p className="muted">Loading…</p></Shell>;
  if (q.error || !q.data) return <Gone message={errMsg(q.error)} />;
  const p = q.data;
  return (
    <Shell wide plain>
      <TrustPageView
        page={p}
        updated={`updated ${fmtD(p.updatedAt)}`}
        empty={<p className="muted">No documents are shared on this page yet.</p>}
        action={
          p.requestAccess ? (
            <button type="button" className="btn pri" onClick={() => setAsking(true)}>
              Request copies
            </button>
          ) : undefined
        }
      />
      {asking ? <RequestModal slug={slug} items={p.items} onClose={() => setAsking(false)} /> : null}
    </Shell>
  );
}

/* ------------------------------------------------------------- proof link */

export function PublicProofPage() {
  const { token = "" } = useParams();
  const q = useQuery({ queryKey: ["public", "proof", token], queryFn: () => api.getPublicProof(token), retry: false });
  if (q.isLoading) return <Shell><p className="muted">Loading…</p></Shell>;
  if (q.error || !q.data) return <Gone message={errMsg(q.error)} />;
  const { supplier, proof: b } = q.data;
  if (b.status === "withdrawn" || !b.label) return <Gone message={b.message ?? "This evidence is no longer held by the supplier."} />;
  const current = b.status.startsWith("current");
  return (
    <Shell>
      <section className="card">
        <small className="muted">{supplier} · evidence check</small>
        <h2 style={{ margin: "4px 0 12px" }}>{b.label}</h2>
        <p style={{ margin: "0 0 14px" }}>
          {b.issuer ? `${b.issuer} · ` : ""}
          {b.validTo ? `valid to ${fmtD(b.validTo)}` : b.reviewDate ? `next review ${fmtD(b.reviewDate)}` : "current"}
          {b.module ? ` · held in ${b.module}` : ""}
        </p>
        <ul className="rchecks">
          <li className={current ? "ok" : ""}>
            {current ? <Check /> : <span className="o" />}
            <span>{current ? (b.status === "current" ? "Current today" : "Current today, renewal due") : `Not current (${b.status})`}</span>
          </li>
          <li className={b.unchangedSinceBid ? "ok" : ""}>
            {b.unchangedSinceBid ? <Check /> : <span className="o" />}
            <span>{b.unchangedSinceBid ? "Unchanged since the bid was written" : "Updated since the bid was written"}</span>
          </li>
          <li className={b.verified ? "ok" : ""}>
            {b.verified ? <Check /> : <span className="o" />}
            <span>{b.verified ? "Verified" : "Self-declared by the supplier"}</span>
          </li>
        </ul>
        <p className="tiny" style={{ marginTop: 14 }}>
          No files or certificate numbers are shown. Ask the supplier if you need a copy.
        </p>
      </section>
    </Shell>
  );
}

/* ----------------------------------------------------------- investor view */

export function PublicValuePage() {
  const { token = "" } = useParams();
  const q = useQuery({ queryKey: ["public", "value", token], queryFn: () => api.getPublicValue(token), retry: false });
  if (q.isLoading) return <Shell wide><p className="muted">Loading…</p></Shell>;
  if (q.error || !q.data) return <Gone message={errMsg(q.error)} />;
  const v = q.data;
  return (
    <Shell wide>
      <div className="inv">
        <div className="ipage">
          <div className="row sp">
            <div>
              <small className="muted">Investor readiness report{v.recipient ? ` · prepared for ${v.recipient}` : ""}</small>
              <h2>{v.organisation}</h2>
            </div>
            {v.compliance ? (
              <div className="vscore">
                <b style={{ background: bandColour(v.compliance.band) }}>{v.compliance.band}</b>
                <span>
                  iMS Score {v.compliance.value}
                  {v.compliance.tier !== null ? <small>Tier {v.compliance.tier} · live</small> : null}
                </span>
              </div>
            ) : null}
          </div>
          <div className="istats">
            <div>
              <small>Deal risk profile</small>
              <b className={`vlvl ${LVL[v.risk.level]}`}>{v.risk.level}</b>
            </div>
            <div>
              <small>Due diligence ready</small>
              <b>{v.diligence.readiness}%</b>
            </div>
            {v.revenue ? (
              <>
                <div>
                  <small>Revenue</small>
                  <b>
                    {gbp(v.revenue.ttm)}{" "}
                    {v.revenue.growthPct !== null ? <em className="up">{v.revenue.growthPct >= 0 ? "+" : ""}{v.revenue.growthPct}%</em> : null}
                  </b>
                </div>
                <div>
                  <small>Under contract, 12 months</small>
                  <b>{v.revenue.contractedPct}%</b>
                </div>
              </>
            ) : null}
            {v.range ? (
              <div>
                <small>Indicative value range</small>
                <b>
                  {gbp(v.range.low)} to {gbp(v.range.high)}
                </b>
              </div>
            ) : null}
          </div>
          <h3>What supports and weighs on the profile</h3>
          <ul className="ifac">
            {v.risk.factors.map((f) => (
              <li key={f.key} className={f.direction === "supports" ? "p" : f.direction === "weighs on" ? "n" : ""}>
                <span>{f.label}</span>
                <b>{f.value}</b>
                <em>{f.direction}</em>
              </li>
            ))}
          </ul>
          <h3>Data room</h3>
          <div className="room">
            {v.dataroom.map((f) => (
              <section className="card" key={f.folder}>
                <div className="row sp">
                  <h2>{f.folder}</h2>
                  <span className="st-chip mute">
                    {f.items.filter((i) => i.status === "ready").length}/{f.items.length} ready
                  </span>
                </div>
                <ul className="ritems">
                  {f.items.map((i) => (
                    <li key={i.ref} className={i.status}>
                      <span className="ref">{i.ref}</span>
                      <span>{i.label}</span>
                      {i.proof ? (
                        <a className="lnk" href={i.proof}>
                          Proof
                        </a>
                      ) : (
                        <span className={`st-chip ${i.status === "ready" ? "ok" : i.status === "self" ? "warn" : "bad"}`}>{i.status === "ready" ? "Ready" : i.status === "self" ? "Self-declared" : "Open"}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <p className="disc">
            {v.disclaimer} No customer names, files or certificate numbers are shown.
            {v.expiresAt ? ` This link expires on ${fmtD(v.expiresAt)}.` : ""}
          </p>
        </div>
      </div>
    </Shell>
  );
}
