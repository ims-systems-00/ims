import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { notify } from "@/shared/lib/toast";
import * as api from "../api/engine";
import { Check, Failed, Ge, Loading, Modal, PageHead } from "../components/engine-ui";
import { useEngineMutation, useWon } from "../hooks/use-engine";
import { useGrowthCan } from "../hooks/use-growth-can";
import { celebrateGrowth } from "../lib/celebrate-growth";
import { fmtD, gbp, plural, REQ_CHIPS, SHORT } from "../lib/engine-format";
import type { HowWon, WonContract, WonOverview } from "../engine-types";

/* ------------------------------------------------------------------ river */

const H = 286;
type Band = { d: string; y: number; h: number };

function bandPath(xa: number, ya: number, ha: number, xb: number, yb: number, hb: number) {
  const mx = (xa + xb) / 2;
  return `M${xa} ${ya}C${mx} ${ya},${mx} ${yb},${xb} ${yb}L${xb} ${yb + hb}C${mx} ${yb + hb},${mx} ${ya + ha},${xa} ${ya + ha}Z`;
}

/** Evidence (what won it) flows into bids, which split into won, in play and not won. */
function River({ data }: { data: WonOverview }) {
  const clip = useRef<SVGRectElement>(null);
  const evid = data.summary.wonIt.slice(0, 6).map((w) => ({ n: w.label, w: Math.max(1, w.contracts) }));
  const parts = [
    { id: "won", v: data.bids.won, c: "var(--won)", label: `Won · ${plural(data.bids.won, "contract")}` },
    { id: "inplay", v: data.bids.inPlay, c: "var(--play)", label: `In play · ${plural(data.bids.inPlay, "bid")}` },
    { id: "lost", v: data.bids.lost, c: "var(--lost)", label: `Not won · ${data.bids.lost}` },
  ].filter((p) => p.v > 0);
  const total = parts.reduce((s, p) => s + p.v, 0);
  const gap = 8;
  const sumL = evid.reduce((s, e) => s + e.w, 0);
  const k = Math.min(6.6, sumL ? (H - 30 - gap * (evid.length - 1)) / sumL : 6.6, total ? (H - 30 - 18 * (parts.length - 1)) / total : 6.6);
  const midH = Math.max(total * k, 24);
  const my = (H - midH) / 2;

  let ly = (H - (sumL * k + gap * (evid.length - 1))) / 2;
  let mcur = my;
  const left: Array<Band & { n: string }> = evid.map((e) => {
    const h = e.w * k;
    const hb = sumL ? (e.w / sumL) * midH : 0;
    const b = { n: e.n, y: ly, h, d: bandPath(140, ly, h, 336, mcur, hb) };
    ly += h + gap;
    mcur += hb;
    return b;
  });
  let ry = (H - (total * k + 18 * (parts.length - 1))) / 2;
  let m2 = my;
  const right = parts.map((p) => {
    const h = p.v * k;
    const hm = total ? (p.v / total) * midH : 0;
    const b = { ...p, y: ry, h, d: bandPath(350, m2, hm, 560, ry, h) };
    ry += h + 18;
    m2 += hm;
    return b;
  });

  useEffect(() => {
    const r = clip.current;
    if (!r) return;
    const t0 = performance.now();
    let raf = 0;
    const f = (t: number) => {
      const p = Math.max(0, Math.min(1, (t - t0) / 1700));
      r.setAttribute("width", String(720 * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(f);
    };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, []);

  if (!total && !evid.length)
    return <p style={{ color: "var(--mute)" }}>Your bids and the evidence behind them show here once you start bidding or add won work.</p>;

  return (
    <svg viewBox="0 0 720 286" role="img" aria-label={`Evidence flows into ${data.bids.total} bids and ${data.bids.won} won contracts`}>
      <defs>
        <clipPath id="ge-rv">
          <rect ref={clip} x="0" y="0" width="0" height="286" />
        </clipPath>
        <linearGradient id="ge-lg" x1="0" x2="1">
          <stop offset="0" style={{ stopColor: "var(--primary)" }} stopOpacity=".1" />
          <stop offset="1" style={{ stopColor: "var(--primary)" }} stopOpacity=".24" />
        </linearGradient>
      </defs>
      <g clipPath="url(#ge-rv)">
        {left.map((x) => (
          <path key={x.n} d={x.d} fill="url(#ge-lg)" />
        ))}
        {right.map((x) => (
          <path key={x.id} d={x.d} fill={x.c} fillOpacity=".28" />
        ))}
      </g>
      {left.map((x) => (
        <g key={x.n}>
          <rect x="132" y={x.y} width="8" height={x.h} rx="3" style={{ fill: "var(--primary)" }} />
          <text x="122" y={x.y + x.h / 2 + 4} textAnchor="end" fontSize="12.5" fontWeight="600" fill="currentColor">
            {x.n.length > 18 ? `${x.n.slice(0, 17)}…` : x.n}
          </text>
        </g>
      ))}
      <rect x="336" y={my} width="14" height={midH} rx="4" style={{ fill: "var(--primary)" }} />
      <text x="343" y={my - 10} textAnchor="middle" fontSize="12.5" fontWeight="700" style={{ fill: "var(--pri-fg)" }}>
        {plural(data.bids.total, "bid")}
      </text>
      {right.map((x) => (
        <g key={x.id}>
          <rect x="560" y={x.y} width="10" height={Math.max(x.h, 2)} rx="3" fill={x.c} />
          <text x="580" y={x.y + x.h / 2 + 4} fontSize="13" fontWeight="700" fill="currentColor">
            {x.label}
          </text>
        </g>
      ))}
    </svg>
  );
}

/* ---------------------------------------------------------- add won work */

type Prefill = Partial<{ buyer: string; title: string; how: HowWon; start: string; end: string; totalValue: string }>;

function AddWonModal({ how, onClose, prefill = {} }: { how: WonOverview["how"]; onClose: () => void; prefill?: Prefill }) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [words, setWords] = useState("");
  const [err, setErr] = useState("");
  const create = useEngineMutation(api.createContract);

  useEffect(() => {
    if (words.trim().length < 3) return;
    const t = window.setTimeout(() => {
      api
        .suggestRequirements(words)
        .then((r) => setSel((s) => new Set([...s, ...r.map((x) => x.key)])))
        .catch(() => undefined);
    }, 350);
    return () => window.clearTimeout(t);
  }, [words]);

  const toggle = (k: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (!v.buyer?.trim()) return setErr("Name the customer");
    if (!v.title?.trim()) return setErr("Say what the contract is for");
    if (!v.start || !v.end) return setErr("Add the start and end dates");
    if (v.end < v.start) return setErr("The end date is before the start date");
    if (!(Number(String(v.totalValue).replace(/[^\d.]/g, "")) > 0)) return setErr("Add the total contract value");
    setErr("");
    try {
      const c = await create.mutateAsync({
        buyer: v.buyer.trim(),
        title: v.title.trim(),
        how: v.how as HowWon,
        start: v.start,
        end: v.end,
        totalValue: String(v.totalValue),
        requires: [...sel],
        otherRequirements: v.other?.trim() ? [v.other.trim()] : [],
      });
      onClose();
      void celebrateGrowth("win", {
        kicker: "Added to Won work",
        amount: c.totalValue,
        buyer: c.buyer,
        title: c.title,
        chips: [...c.requires.slice(0, 3).map((k) => SHORT[k] ?? k), "Business value updated"],
      });
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Couldn’t save the contract");
    }
  };

  return (
    <Modal onClose={onClose} wide label="Add won work">
      <form onSubmit={submit} noValidate>
        <h2>Add won work</h2>
        <p className="muted" style={{ marginTop: -6 }}>
          A contract you won, with what the buyer asked for. It counts in Won work and in Business value.
        </p>
        <div className="two">
          <label className="fld">
            <span>Customer</span>
            <input name="buyer" defaultValue={prefill.buyer} placeholder="e.g. Greenway Housing" />
          </label>
          <label className="fld">
            <span>How you won it</span>
            <select name="how" defaultValue={prefill.how ?? "tender"}>
              {Object.entries(how).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="fld">
          <span>What is the contract for?</span>
          <input name="title" defaultValue={prefill.title} placeholder="e.g. Planned maintenance of lifting equipment" />
        </label>
        <div className="three">
          <label className="fld">
            <span>Start</span>
            <input type="date" name="start" defaultValue={prefill.start} />
          </label>
          <label className="fld">
            <span>End</span>
            <input type="date" name="end" defaultValue={prefill.end} />
          </label>
          <label className="fld">
            <span>Total value (£)</span>
            <input name="totalValue" inputMode="numeric" defaultValue={prefill.totalValue} placeholder="1,560,000" />
          </label>
        </div>
        <label className="fld">
          <span>What did the buyer ask for? Paste their wording and we’ll pick them out</span>
          <textarea
            rows={2}
            value={words}
            onChange={(e) => setWords(e.target.value)}
            placeholder="e.g. Suppliers must hold ISO 9001 and ISO 45001, CHAS, and £10m public liability"
          />
        </label>
        <div className="chips">
          {REQ_CHIPS.map((k) => (
            <button key={k} type="button" className={`chip ${sel.has(k) ? "on" : ""}`} aria-pressed={sel.has(k)} onClick={() => toggle(k)}>
              {SHORT[k]}
            </button>
          ))}
        </div>
        <label className="fld">
          <span>Anything else they required</span>
          <input name="other" placeholder="e.g. DBS checks for site staff" />
        </label>
        <p className="perr" role="alert">
          {err}
        </p>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" disabled={create.isPending}>
            {create.isPending ? "Adding…" : "Add to Won work"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* -------------------------------------------------------------- the page */

function ContractRow({ c, how }: { c: WonContract; how: WonOverview["how"] }) {
  return (
    <li>
      <div>
        <b>{c.buyer}</b>
        <span>{c.title}</span>
        <small>
          {how[c.how] ?? ""} · {fmtD(c.start)} to {fmtD(c.end)}
        </small>
      </div>
      <div className="creq">
        {c.requires.map((k) => (
          <span key={k}>{SHORT[k] ?? k}</span>
        ))}
        {c.otherRequirements.map((x) => (
          <span key={x} className="o">
            {x}
          </span>
        ))}
      </div>
      <div className="cval">
        <b>{gbp(c.totalValue)}</b>
        <small>{gbp(c.annualValue)} a year</small>
        <span className={`st-chip ${c.source === "tender" ? "ok" : "info"}`}>{c.source === "tender" ? "Won in iMS OS" : "Added by you"}</span>
      </div>
    </li>
  );
}

export function WonWorkPage() {
  const q = useWon();
  const can = useGrowthCan();
  const canEdit = can("growth:update");
  const [adding, setAdding] = useState(false);
  const fromTender = useEngineMutation(api.contractFromTender);

  const total = useMemo(() => {
    const v = q.data?.summary.thisYear.totalValue ?? 0;
    const s = gbp(v);
    return { n: s.replace(/[mk]$/, ""), u: /[mk]$/.test(s) ? s.slice(-1) : "" };
  }, [q.data]);

  if (q.isLoading) return <Ge><Loading /></Ge>;
  if (q.error || !q.data) return <Ge><Failed error={q.error} /></Ge>;
  const d = q.data;
  const s = d.summary;

  const register = async (id: string) => {
    try {
      const c = await fromTender.mutateAsync(id);
      void celebrateGrowth("win", {
        amount: c.totalValue,
        buyer: c.buyer,
        title: c.title,
        chips: [...c.requires.slice(0, 3).map((k) => SHORT[k] ?? k), "Business value updated"],
      });
    } catch (e) {
      notify.error(e);
    }
  };

  return (
    <Ge>
      <PageHead title="Won work" sub="What your compliance has won you, live from every bid, questionnaire and contract you record" />
      <section className="card hero">
        <div>
          <div className="kick">Won this year</div>
          <div className="money">
            {total.n}
            {total.u ? <small>{total.u}</small> : null}
          </div>
          <div className="heroline">
            <b>{plural(s.thisYear.count, "contract")}</b>
            {d.bids.total ? <> from {plural(d.bids.total, "bid")}</> : null}
            {d.bids.winRate !== null ? (
              <>
                {" "}
                · <b>{d.bids.winRate}% win rate</b>
              </>
            ) : null}
          </div>
          {s.thisYear.viaIMS ? (
            <span className="pill">
              <Check /> {plural(s.thisYear.viaIMS, "contract")} won through bids in iMS OS this year
            </span>
          ) : null}
        </div>
        <div className="river">
          <River data={d} />
        </div>
      </section>

      <div className="tiles">
        <div className="tile">
          <span className="tl">Live contracts</span>
          <b>{gbp(s.live.annualValue)}</b>
          <small>a year from {plural(s.live.count, "contract")}</small>
        </div>
        <div className="tile">
          <span className="tl">In play</span>
          <b>{gbp(d.bids.inPlayValue)}</b>
          <small>{plural(d.bids.inPlay, "bid")} awaiting a decision</small>
        </div>
        <div className="tile">
          <span className="tl">Questionnaires answered</span>
          <b>{d.questionnaires.answeredThisYear}</b>
          <small>
            this year{d.questionnaires.waiting ? ` · ${d.questionnaires.waiting} waiting` : ""}
          </small>
        </div>
        <div className={`tile${s.renewals.length ? " miss" : ""}`}>
          <span className="tl">Ending in the next 12 months</span>
          <b>{gbp(s.renewals.reduce((a, r) => a + r.annualValue, 0))}</b>
          <small>{s.renewals.length ? `a year across ${plural(s.renewals.length, "contract")} to renew` : "nothing ending soon"}</small>
        </div>
      </div>

      {d.unregistered.length ? (
        <section className="card wonc">
          <h2>Won bids not in your register yet</h2>
          <ul className="list">
            {d.unregistered.map((u) => (
              <li key={u.id}>
                <span className="dot" style={{ background: "var(--won)" }} />
                <div>
                  <p>
                    {u.buyer} · {u.title}
                  </p>
                  <small>
                    {u.value ? gbp(u.value) : "Value not set"}
                    {u.date ? ` · won ${fmtD(u.date)}` : ""}
                  </small>
                </div>
                {canEdit ? (
                  <button type="button" className="btn sm al" disabled={fromTender.isPending} onClick={() => register(u.id)}>
                    Add to Won work
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="card wonc">
        <div className="row sp">
          <div>
            <h2>Contracts</h2>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              {d.contracts.length} on record · {s.live.count} live · {gbp(s.live.annualValue)} a year. Add work won before iMS OS or outside a tender so it counts too.
            </p>
          </div>
          {canEdit ? (
            <button type="button" className="btn al" onClick={() => setAdding(true)}>
              Add won work
            </button>
          ) : null}
        </div>
        {d.contracts.length ? (
          <ul className="clist">
            {d.contracts.map((c) => (
              <ContractRow key={c.id} c={c} how={d.how} />
            ))}
          </ul>
        ) : (
          <p className="muted">No contracts yet. Add the work you’ve won and the requirements the buyer set.</p>
        )}
      </section>

      <div className="next">
        <section className="card">
          <h2>Do next</h2>
          <ul className="list">
            {d.open.slice(0, 3).map((b) => (
              <li key={b.id}>
                <span className="dot" style={{ background: "var(--alice)" }} />
                <div>
                  <p>
                    {b.buyer} · {b.pct}% approved
                  </p>
                  <small>
                    {[b.due ? `Due ${fmtD(b.due)}` : null, b.value ? gbp(b.value) : null, b.needs ? `${plural(b.needs, "answer")} need you` : null].filter(Boolean).join(" · ")}
                  </small>
                </div>
                <Link className="btn sm pri" to={`/growth/review/${b.id}`}>
                  Open bid
                </Link>
              </li>
            ))}
            {d.questionnaires.waiting ? (
              <li>
                <span className="dot" style={{ background: "var(--play)" }} />
                <div>
                  <p>{plural(d.questionnaires.waiting, "buyer questionnaire")} waiting</p>
                  <small>Answer from your evidence</small>
                </div>
                <Link className="btn sm" to="/growth/questionnaires">
                  Answer
                </Link>
              </li>
            ) : null}
            {s.renewals.slice(0, 2).map((r) => (
              <li key={r.id}>
                <span className="dot" style={{ background: "var(--play)" }} />
                <div>
                  <p>
                    {r.buyer} ends in {plural(r.daysLeft, "day")}
                  </p>
                  <small>
                    {r.title} · {gbp(r.annualValue)} a year
                  </small>
                </div>
              </li>
            ))}
            <li>
              <span className="dot" style={{ background: "var(--won)" }} />
              <div>
                <p>Find tenders you qualify for</p>
                <small>Matched against your live evidence</small>
              </div>
              <Link className="btn sm" to="/growth/opportunities">
                See matches
              </Link>
            </li>
          </ul>
        </section>
        <section className="card">
          <h2>What won it</h2>
          {s.wonIt.length ? (
            <ul className="list">
              {s.wonIt.slice(0, 5).map((w) => (
                <li key={w.key}>
                  <span className="dot" style={{ background: "var(--navy)" }} />
                  <div>
                    <p>{w.label}</p>
                    <small>
                      Required in {w.contracts} of {d.contracts.length} contracts
                    </small>
                  </div>
                  <b>{gbp(w.totalValue)}</b>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Record what buyers asked for on each contract to see which evidence wins you work.</p>
          )}
        </section>
      </div>
      {adding ? <AddWonModal how={d.how} onClose={() => setAdding(false)} /> : null}
    </Ge>
  );
}
