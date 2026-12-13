import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { notify } from "@/shared/lib/toast";
import * as api from "../api/engine";
import { BrowserBar, Check, Failed, Ge, Loading, Modal, PageHead, RingSvg, Seg } from "../components/engine-ui";
import { bandColour, copyText, geToast } from "../lib/engine-ui";
import { useEngineMutation, useGrowthSetup, useShares, useValue } from "../hooks/use-engine";
import { useGrowthCan } from "../hooks/use-growth-can";
import { absoluteLink, fmtD, gbp } from "../lib/engine-format";
import type { AccountingProvider, Assessment, Lever, ValueOverview } from "../engine-types";

const LVL = { Low: "ok", Moderate: "warn", Elevated: "bad" } as const;
const PROVIDER_NAME: Record<AccountingProvider, string> = { xero: "Xero", quickbooks: "QuickBooks" };
/** iMS score bands: A best, E lowest. */
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Where each "Fix" goes: the upload for that document, the figures form, or the module that owns it. */
function FixButton({ l, canManage, onFigures }: { l: Lever; canManage: boolean; onFigures: () => void }) {
  const fix = l.fix ?? { kind: "link" as const, href: "/growth/trust", label: "Trust Centre" };
  if (fix.kind === "figures")
    return canManage ? (
      <button type="button" className="btn sm" onClick={onFigures}>
        Fix
      </button>
    ) : (
      <span />
    );
  const to = fix.kind === "upload" ? `/growth/trust?upload=${encodeURIComponent(fix.type)}` : fix.href;
  return (
    <Link className="btn sm" to={to} title={fix.kind === "link" ? `Open ${fix.label}` : "Upload the document"}>
      Fix
    </Link>
  );
}

const DD_LABEL = { ready: "Ready", self: "Self-declared", stale: "Out of date", gap: "Missing", issue: "Open issue" } as const;

function RangeBar({ a }: { a: Extract<Assessment["range"], { ready: true }> }) {
  const p = a.position * 100;
  return (
    <div className="vbar">
      <div className="vtrack">
        <i style={{ width: `${p}%` }} />
      </div>
      <span className="vmark" style={{ left: `${p}%` }}>
        <em>Today</em>
      </span>
      <div className="vends">
        <span>
          {gbp(a.low)}
          <small>{a.multiple.low}x</small>
        </span>
        <span>
          {gbp(a.high)}
          <small>{a.multiple.high}x</small>
        </span>
      </div>
    </div>
  );
}

function RevChart({ years }: { years: Assessment["quality"]["years"] }) {
  if (!years.length) return null;
  const max = Math.max(...years.map((y) => y.revenue)) * 1.22 || 1;
  const W = 360;
  const Hh = 120;
  const bw = 56;
  const gap = (W - bw * years.length) / (years.length + 1);
  return (
    <svg className="rchart" viewBox={`0 0 ${W} ${Hh + 34}`} role="img" aria-label="Revenue and EBITDA by year">
      {years.map((y, i) => {
        const x = gap + i * (bw + gap);
        const h = (y.revenue / max) * Hh;
        const he = ((y.ebitda ?? 0) / max) * Hh;
        return (
          <g key={y.year}>
            <rect x={x} y={Hh - h} width={bw} height={h} rx="7" style={{ fill: "var(--pri-bg2)" }} />
            <rect x={x + 10} y={Hh - he} width={bw - 20} height={he} rx="5" style={{ fill: "var(--primary)" }} />
            <text x={x + bw / 2} y={Hh - h - 6} textAnchor="middle" className="rv">
              {gbp(y.revenue)}
            </text>
            <text x={x + bw / 2} y={Hh + 16} textAnchor="middle" className="ry">
              {y.year}
            </text>
            {y.ebitda !== null ? (
              <text x={x + bw / 2} y={Hh + 30} textAnchor="middle" className="re">
                EBITDA {gbp(y.ebitda)}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

/* ---------------------------------------------------------------- overview */

function Overview({ v, canManage, onFigures }: { v: ValueOverview; canManage: boolean; onFigures: () => void }) {
  const a = v.assessment;
  const q = a.quality;
  const dd = a.dd;
  const L = v.levers;
  const gain = L.reduce((s, l) => s + (l.valueMove ?? 0), 0);
  const last = q.years.at(-1);
  return (
    <>
      <div className="vgrid">
        <section className="card vhero">
          <small className="muted">Indicative enterprise value</small>
          {a.range.ready ? (
            <>
              <div className="vbig">{gbp(a.range.indicative)}</div>
              <p className="muted">
                {a.range.impliedMultiple}x EBITDA of {gbp(a.range.ebitda)}, inside the {a.range.multiple.low}x to {a.range.multiple.high}x range{" "}
                {a.range.multiple.source.toLowerCase()}
              </p>
              <RangeBar a={a.range} />
              {v.source && v.source !== "manual" ? (
                <p className="tiny">
                  <Check /> Revenue and EBITDA from {PROVIDER_NAME[v.source]}, unchanged
                </p>
              ) : null}
              {L.length ? (
                gain > 0 ? (
                  <p className="vnote">
                    Fixing the {L.length} items below points to around <b>{gbp(a.range.indicative + gain)}</b>, {gbp(gain)} higher.
                  </p>
                ) : null
              ) : (
                <p className="vnote ok">
                  <Check /> Every fix done. Your evidence points to the top end of your adviser’s range.
                </p>
              )}
            </>
          ) : (
            <>
              <div className="vbig">–</div>
              <p className="muted">{a.range.message}</p>
            </>
          )}
          <h3 className="vh3">Fix first</h3>
          {L.length ? (
            <ul className="levers">
              {L.map((l, i) => (
                <li key={l.key}>
                  <span className="n">{i + 1}</span>
                  <span className="t">
                    {l.label}
                    <small>
                      {l.kind === "dependency"
                        ? l.removes.replace(" contracted revenue no longer at risk", " contracted revenue protected")
                        : `Buyer would ask for: ${l.removes.toLowerCase()}${l.protects ? ` · protects ${gbp(l.protects)} a year` : ""}`}
                    </small>
                  </span>
                  {l.valueMove ? <b className="up">+{gbp(l.valueMove)}</b> : <b />}
                  <FixButton l={l} canManage={canManage} onFigures={onFigures} />
                </li>
              ))}
            </ul>
          ) : !a.range.ready ? (
            <p className="vnote">
              {dd.findings.length
                ? `${dd.findings.length} item${dd.findings.length === 1 ? "" : "s"} a buyer would ask about. Add your figures to see which fixes move your value most.`
                : "Add your figures to see which fixes move your value most."}
            </p>
          ) : (
            <p className="vnote ok">Nothing left to fix.</p>
          )}
          <p className="tiny">Value moves are indicative, on your adviser’s range. A buyer would usually handle an open item through the treatment shown.</p>
        </section>
        <section className="card vrisk">
          <div className="row sp">
            <div>
              <small className="muted">Deal risk profile</small>
              <div className={`vlvl ${LVL[a.profile.level]}`}>{a.profile.level}</div>
            </div>
            {v.score ? (
              <div className="vscore">
                <b style={{ background: bandColour(v.score.band) }}>{v.score.band}</b>
                <span>
                  iMS Score {v.score.value}
                  <small>{v.score.tier !== null ? `Tier ${v.score.tier} · ` : ""}live</small>
                </span>
              </div>
            ) : null}
          </div>
          <ul className="factors">
            {a.profile.factors.map((x) => (
              <li key={x.key}>
                <span className="fl">
                  {x.label}
                  <small>{x.value}</small>
                </span>
                <span className="fb">
                  <i
                    className={x.effect >= 0 ? "p" : "n"}
                    style={{ ...(x.effect >= 0 ? { left: "50%" } : { right: "50%" }), width: `${Math.min(50, (Math.abs(x.effect) / 0.15) * 50)}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
          <div className="treat">
            <small className="muted">If a buyer started due diligence today</small>
            <div>
              {["condition", "price", "indemnity", "fix"].map((k) => {
                const n = dd.findings.filter((f) => f.deal === k).length;
                return (
                  <span key={k} className={n ? "on" : ""}>
                    <b>{n}</b>
                    {v.deal[k] ?? k}
                  </span>
                );
              })}
            </div>
          </div>
          <p className="tiny">Bars show what supports (right) or weighs on (left) your position. Published weights, {v.model.replace("iMS OS ", "")}.</p>
        </section>
      </div>
      <div className="vgrid3">
        <section className="card">
          <h2>Revenue quality</h2>
          {v.hasFigures && last ? (
            <>
              <div className="vstats">
                <div>
                  <b>{gbp(q.ttm)}</b>
                  <span>
                    Revenue {last.year}
                    {q.growthPct !== null ? <em className={q.growthPct >= 0 ? "up" : "dn"}>{q.growthPct >= 0 ? "+" : ""}{q.growthPct}%</em> : null}
                  </span>
                </div>
                <div>
                  <b>{q.margin ?? "–"}%</b>
                  <span>EBITDA margin</span>
                </div>
                <div>
                  <b>{q.recurringPct}%</b>
                  <span>Recurring revenue</span>
                </div>
                <div>
                  <b>{gbp(q.backlog.m12)}</b>
                  <span>Under contract, next 12 months ({q.contractedPct}%)</span>
                </div>
                {q.topCustomer ? (
                  <div>
                    <b>{q.topCustomer.pct}%</b>
                    <span>
                      Largest customer{q.topCustomer.pct > 20 ? <em className="dn">above 20%</em> : null}
                    </span>
                  </div>
                ) : null}
                <div>
                  <b>{gbp(q.fromGrowthEngine.annualValue)}</b>
                  <span>A year from {q.fromGrowthEngine.contracts} contracts in Won work</span>
                </div>
              </div>
              <RevChart years={q.years} />
            </>
          ) : (
            <p className="muted">Add your revenue and EBITDA with Update figures to see revenue quality and an indicative value.</p>
          )}
        </section>
        <section className="card">
          <h2>Revenue resting on your compliance</h2>
          {q.atRisk.length ? (
            <p className="vwarn">{gbp(q.atRiskValue)} a year of contracted revenue depends on evidence that has expired, is missing, or lapses within 90 days.</p>
          ) : q.depends.length ? (
            <p className="vnote ok">
              <Check /> All contracted revenue rests on current evidence.
            </p>
          ) : (
            <p className="muted">Record what buyers required on each contract in Won work to see this.</p>
          )}
          <ul className="deps">
            {q.depends.slice(0, 7).map((x) => {
              const r = q.atRisk.find((y) => y.key === x.key);
              return (
                <li key={x.key} className={r ? "bad" : ""}>
                  <span>
                    {x.label}
                    <small>
                      {r ? r.why : "Current"} · {x.contracts.length} contract{x.contracts.length > 1 ? "s" : ""}
                    </small>
                  </span>
                  <b>{gbp(x.annualValue)}</b>
                </li>
              );
            })}
          </ul>
        </section>
        <section className="card">
          <h2>Due diligence readiness</h2>
          <div className="row" style={{ gap: 18, alignItems: "center" }}>
            <div className="ring sm">
              <RingSvg pct={dd.readiness} size={120} stroke={12} color={dd.readiness >= 90 ? "var(--won)" : "var(--alice)"} />
              <div className="c">
                <div>
                  <b>{dd.readiness}%</b>
                  <span>ready</span>
                </div>
              </div>
            </div>
            <div className="muted" style={{ fontSize: 13.5 }}>
              {dd.counts.ready} of {dd.counts.items} items a buyer’s lawyers and accountants ask for are answered from live iMS OS records.
            </div>
          </div>
          <ul className="areas">
            {dd.areas.map((x) => (
              <li key={x.key}>
                <span>{x.label}</span>
                <i>
                  <b style={{ width: `${x.readiness}%`, background: x.readiness === 100 ? "var(--won)" : x.readiness >= 70 ? "var(--alice)" : "var(--play)" }} />
                </i>
                <em>{x.readiness}%</em>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <p className="disc">{v.disclaimer}</p>
    </>
  );
}

function DataRoom({ dd }: { dd: Assessment["dd"] }) {
  return (
    <>
      <div className="room">
        {dd.dataroom.map((f) => {
          const ok = f.items.filter((i) => i.status === "ready").length;
          return (
            <section className="card" key={f.folder}>
              <div className="row sp">
                <h2>{f.folder}</h2>
                <span className={`st-chip ${ok === f.items.length ? "ok" : "warn"}`}>
                  {ok} of {f.items.length}
                </span>
              </div>
              <ul className="ritems">
                {f.items.map((i) => (
                  <li key={i.ref} className={i.status}>
                    <span className="ref">{i.ref}</span>
                    <span>
                      {i.label}
                      <small>{i.record ? `${i.record.label}${i.record.module ? ` · ${i.record.module}` : ""}` : "Not in iMS OS yet"}</small>
                    </span>
                    <span className={`st-chip ${i.status === "ready" ? "ok" : i.status === "self" ? "warn" : "bad"}`}>{DD_LABEL[i.status]}</span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <p className="disc">Built and kept up to date from your iMS OS records. Buyers see each item’s status and a proof link, never the files, until you grant access.</p>
    </>
  );
}

/** What a shared link shows, built from the same assessment (the server builds the real one). */
function InvestorPreview({ v, canManage }: { v: ValueOverview; canManage: boolean }) {
  const a = v.assessment;
  const shares = useShares();
  const revoke = useEngineMutation(api.revokeShare);
  const [copied, setCopied] = useState<string | null>(null);
  const live = (shares.data ?? []).filter((s) => s.active);
  return (
    <>
      <div className="inv">
        <BrowserBar url={`${window.location.host}/share/value/… · read-only · expires automatically`} />
        <div className="ipage">
          <div className="row sp">
            <div>
              <small className="muted">Investor readiness report</small>
              <h2>Your organisation</h2>
            </div>
          </div>
          <div className="istats">
            <div>
              <small>Deal risk profile</small>
              <b className={`vlvl ${LVL[a.profile.level]}`}>{a.profile.level}</b>
            </div>
            <div>
              <small>Due diligence ready</small>
              <b>{a.dd.readiness}%</b>
            </div>
            {v.hasFigures ? (
              <>
                <div>
                  <small>Revenue</small>
                  <b>
                    {gbp(a.quality.ttm)}{" "}
                    {a.quality.growthPct !== null ? <em className="up">{a.quality.growthPct >= 0 ? "+" : ""}{a.quality.growthPct}%</em> : null}
                  </b>
                </div>
                <div>
                  <small>Under contract, 12 months</small>
                  <b>{a.quality.contractedPct}%</b>
                </div>
              </>
            ) : null}
          </div>
          <h3>What supports and weighs on the profile</h3>
          <ul className="ifac">
            {a.profile.factors.map((f) => {
              const dir = f.effect > 0 ? "supports" : f.effect < 0 ? "weighs on" : "neutral";
              return (
                <li key={f.key} className={dir === "supports" ? "p" : dir === "weighs on" ? "n" : ""}>
                  <span>{f.label}</span>
                  <b>{f.value}</b>
                  <em>{dir}</em>
                </li>
              );
            })}
          </ul>
          <h3>Data room</h3>
          <div className="iroom">
            {a.dd.dataroom.map((f) => (
              <div key={f.folder}>
                <b>{f.folder}</b>
                <span>
                  {f.items.filter((i) => i.status === "ready").length}/{f.items.length} ready · proof links
                </span>
              </div>
            ))}
          </div>
          <p className="disc">
            {v.disclaimer} No customer names, files or certificate numbers are shown. Revenue and the value range appear only if you choose to share them.
          </p>
        </div>
      </div>
      <section className="card" style={{ marginTop: 16 }}>
        <h2>Shared links</h2>
        {live.length ? (
          <ul className="list">
            {live.map((s) => (
              <li key={s.id}>
                <span className="dot" style={{ background: "var(--won)" }} />
                <div>
                  <p>{s.recipient}</p>
                  <small>
                    {[s.financials ? "with revenue" : "no revenue", s.range ? "with value range" : null, `expires ${fmtD(s.expiresAt)}`, s.views ? `opened ${s.views} time${s.views === 1 ? "" : "s"}, last ${fmtD(s.lastViewedAt)}` : "not opened yet"]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </div>
                {s.path ? (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={async () => {
                      if (await copyText(absoluteLink(s.path!))) setCopied(s.id);
                    }}
                  >
                    {copied === s.id ? "Copied" : "Copy link"}
                  </button>
                ) : null}
                {canManage ? (
                  <button type="button" className="lnk" disabled={revoke.isPending} onClick={() => revoke.mutate(s.id, { onSuccess: () => geToast("Link withdrawn", [`${s.recipient} can no longer open it`]), onError: (e) => notify.error(e) })}>
                    Withdraw
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No live links. Share with an investor to create one.</p>
        )}
      </section>
    </>
  );
}

/* ----------------------------------------------------------------- modals */

type YearRow = { year: string; revenue: string; ebitda: string };
type CustRow = { name: string; revenue: string; recurring: boolean };

/** Connect, import and disconnect Xero or QuickBooks. Only shown when the server has them set up. */
function AccountsImport({ yearEndMonth, onYears }: { yearEndMonth: number; onYears: (years: Array<{ year: string; revenue: number; ebitda: number | null }>, from: string) => void }) {
  const setup = useGrowthSetup();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const disconnect = useEngineMutation(api.disconnectAccounting);
  const s = setup.data;
  if (!s) return null;
  const providers = (["xero", "quickbooks"] as const).filter((p) => s.features[p]);
  if (!providers.length) return null;

  const connect = async (p: AccountingProvider) => {
    setBusy(p);
    setMsg("");
    try {
      const { url } = await api.startAccounting(p);
      window.location.assign(url);
    } catch (e) {
      setBusy(null);
      setMsg(e instanceof Error ? e.message : "Couldn’t start the connection");
    }
  };
  const pull = async (p: AccountingProvider) => {
    setBusy(p);
    setMsg("");
    try {
      const r = await api.importAccounting(p, { yearEndMonth, years: 3 });
      onYears(r.years, `${PROVIDER_NAME[p]}${r.name ? ` (${r.name})` : ""}`);
      setMsg(`Filled ${r.years.length} year${r.years.length === 1 ? "" : "s"} from ${PROVIDER_NAME[p]}. Check them, then save.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Couldn’t read the figures");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="acc">
      {providers.map((p) => {
        const st = s.accounting[p];
        return (
          <div className="acc-row" key={p}>
            <b>{PROVIDER_NAME[p]}</b>
            <span className="muted">{st.connected ? `Connected${st.name ? ` to ${st.name}` : ""}` : "Fill revenue and EBITDA from your accounts"}</span>
            {st.connected ? (
              <>
                <button type="button" className="btn sm pri" disabled={!!busy} onClick={() => pull(p)}>
                  {busy === p ? "Reading…" : "Import figures"}
                </button>
                <button
                  type="button"
                  className="lnk"
                  disabled={!!busy || disconnect.isPending}
                  onClick={() => disconnect.mutate(p, { onError: (e) => notify.error(e) })}
                >
                  Disconnect
                </button>
              </>
            ) : (
              <button type="button" className="btn sm" disabled={!!busy} onClick={() => connect(p)}>
                {busy === p ? "Opening…" : `Connect ${PROVIDER_NAME[p]}`}
              </button>
            )}
          </div>
        );
      })}
      {msg ? (
        <p className="tiny" role="status">
          {msg}
        </p>
      ) : null}
    </div>
  );
}

function FiguresModal({ v, onClose }: { v: ValueOverview; onClose: () => void }) {
  const f = v.financials;
  const [yem, setYem] = useState(v.yearEndMonth ?? f.yearEndMonth ?? 3);
  const thisYear = new Date().getUTCFullYear();
  const [years, setYears] = useState<YearRow[]>(
    f.years.length
      ? f.years.map((y) => ({ year: y.year, revenue: String(y.revenue), ebitda: y.ebitda === null ? "" : String(y.ebitda) }))
      : [2, 1, 0].map((i) => ({ year: `${thisYear - i - 1}/${String(thisYear - i).slice(2)}`, revenue: "", ebitda: "" })),
  );
  const [customers, setCustomers] = useState<CustRow[]>(
    f.customers.length ? f.customers.map((c) => ({ name: c.name, revenue: String(c.revenue), recurring: !!c.recurring })) : [{ name: "", revenue: "", recurring: true }],
  );
  const [ml, setMl] = useState(f.multiple ? String(f.multiple.low) : "");
  const [mh, setMh] = useState(f.multiple ? String(f.multiple.high) : "");
  const [src, setSrc] = useState(f.multiple?.source ?? "Set by your adviser");
  const [applies, setApplies] = useState(new Set(f.applies));
  const [err, setErr] = useState("");
  const save = useEngineMutation(api.updateFinancials);
  const n = (x: string) => Number(String(x).replace(/[^\d.-]/g, ""));
  const labelOf = (k: string) => v.assessment.dd.dataroom.flatMap((x) => x.items).find((i) => i.key === k)?.label ?? k;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ys = years.filter((y) => y.year.trim() && y.revenue.trim());
    if (new Set(ys.map((y) => y.year.trim())).size !== ys.length) return setErr("Each year can appear once");
    const lo = ml ? n(ml) : null;
    const hi = mh ? n(mh) : null;
    if ((lo !== null || hi !== null) && !(lo! > 0 && hi! >= lo!)) return setErr("Enter a low and a high multiple, low first");
    setErr("");
    const before = v.assessment.range.ready ? v.assessment.range.indicative : null;
    try {
      const next = await save.mutateAsync({
        years: ys.map((y) => ({ year: y.year.trim(), revenue: n(y.revenue), ebitda: y.ebitda.trim() ? n(y.ebitda) : null })),
        customers: customers.filter((c) => c.name.trim() && c.revenue.trim()).map((c) => ({ name: c.name.trim(), revenue: n(c.revenue), recurring: c.recurring })),
        multiple: lo !== null && hi !== null ? { low: lo, high: hi, source: src.trim() || "Set by your adviser" } : null,
        applies: [...applies],
        yearEndMonth: yem,
      });
      onClose();
      const after = next.assessment.range.ready ? next.assessment.range.indicative : null;
      geToast("Figures saved", after !== null ? [before !== null ? `Indicative value ${gbp(before)} → ${gbp(after)}` : `Indicative value ${gbp(after)}`] : [next.assessment.range.ready ? "" : next.assessment.range.message].filter(Boolean));
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Couldn’t save the figures");
    }
  };

  return (
    <Modal onClose={onClose} wide label="Your figures">
      <form onSubmit={submit} noValidate>
        <h2>Your figures</h2>
        <p className="muted" style={{ marginTop: -6 }}>
          Only you see these unless you choose to share them.
        </p>
        <label className="fld" style={{ maxWidth: 260 }}>
          <span>Financial year ends in</span>
          <select value={yem} onChange={(e) => setYem(Number(e.target.value))}>
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <AccountsImport
          yearEndMonth={yem}
          onYears={(ys) => setYears(ys.map((y) => ({ year: y.year, revenue: String(y.revenue), ebitda: y.ebitda === null ? "" : String(y.ebitda) })))}
        />
        <table className="ftab">
          <thead>
            <tr>
              <th>Year</th>
              <th>Revenue (£)</th>
              <th>EBITDA (£)</th>
            </tr>
          </thead>
          <tbody>
            {years.map((y, i) => (
              <tr key={i}>
                {(["year", "revenue", "ebitda"] as const).map((k) => (
                  <td key={k}>
                    <input
                      aria-label={`${k} ${i + 1}`}
                      inputMode={k === "year" ? "text" : "numeric"}
                      value={y[k]}
                      onChange={(e) => setYears((r) => r.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {years.length < 10 ? (
          <button type="button" className="lnk" onClick={() => setYears((r) => [...r, { year: "", revenue: "", ebitda: "" }])}>
            Add a year
          </button>
        ) : null}
        <h3 className="vh3">Largest customers</h3>
        <table className="ftab">
          <thead>
            <tr>
              <th>Customer</th>
              <th>Revenue last year (£)</th>
              <th>Recurring</th>
            </tr>
          </thead>
          <tbody>
            {customers.map((c, i) => (
              <tr key={i}>
                <td>
                  <input aria-label={`Customer ${i + 1}`} value={c.name} onChange={(e) => setCustomers((r) => r.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                </td>
                <td>
                  <input aria-label={`Customer ${i + 1} revenue`} inputMode="numeric" value={c.revenue} onChange={(e) => setCustomers((r) => r.map((x, j) => (j === i ? { ...x, revenue: e.target.value } : x)))} />
                </td>
                <td>
                  <input type="checkbox" aria-label={`Customer ${i + 1} recurring`} checked={c.recurring} onChange={(e) => setCustomers((r) => r.map((x, j) => (j === i ? { ...x, recurring: e.target.checked } : x)))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="lnk" onClick={() => setCustomers((r) => [...r, { name: "", revenue: "", recurring: false }])}>
          Add a customer
        </button>
        <div className="three">
          <label className="fld">
            <span>Multiple range, low</span>
            <input inputMode="decimal" value={ml} onChange={(e) => setMl(e.target.value)} />
          </label>
          <label className="fld">
            <span>High</span>
            <input inputMode="decimal" value={mh} onChange={(e) => setMh(e.target.value)} />
          </label>
          <label className="fld">
            <span>Source</span>
            <input value={src} onChange={(e) => setSrc(e.target.value)} />
          </label>
        </div>
        <small className="muted">Ask your accountant or corporate finance adviser for the range buyers pay in your sector. iMS OS never sets it.</small>
        {v.optionalKeys.length ? (
          <>
            <h3 className="vh3">Also applies to your business</h3>
            <div className="chips">
              {v.optionalKeys.map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`chip ${applies.has(k) ? "on" : ""}`}
                  aria-pressed={applies.has(k)}
                  onClick={() =>
                    setApplies((s) => {
                      const x = new Set(s);
                      if (x.has(k)) x.delete(k);
                      else x.add(k);
                      return x;
                    })
                  }
                >
                  {labelOf(k)}
                </button>
              ))}
            </div>
          </>
        ) : null}
        <p className="perr" role="alert">
          {err}
        </p>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Save figures"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ShareModal({ onClose, onShared }: { onClose: () => void; onShared: () => void }) {
  const [err, setErr] = useState("");
  const [made, setMade] = useState<{ url: string; who: string; days: number; copied: boolean } | null>(null);
  const create = useEngineMutation(api.createShare);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const who = String(fd.get("who") ?? "").trim();
    if (!who) return setErr("Name the investor, buyer or adviser");
    const days = Number(fd.get("days")) as 14 | 30 | 90;
    try {
      const s = await create.mutateAsync({ recipient: who, financials: fd.get("fin") === "on", range: fd.get("rng") === "on", days });
      const url = absoluteLink(s.path);
      // The link can only be shown now (it is stored as a hash), so keep it on screen.
      setMade({ url, who, days, copied: await copyText(url) });
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Couldn’t create the link");
    }
  };
  const finish = () => {
    onClose();
    onShared();
  };
  if (made)
    return (
      <Modal onClose={finish} label="Investor link created">
        <h2>Investor link created</h2>
        <p className="muted">
          For {made.who} · expires in {made.days} days. Copy it now: for security it can’t be shown again. If you lose it, withdraw it and create a new one.
        </p>
        <div className="row">
          <input className="lnkfield" value={made.url} readOnly aria-label="Investor link" onFocus={(e) => e.currentTarget.select()} />
          <button
            type="button"
            className="btn al"
            onClick={async () => {
              const ok = await copyText(made.url);
              setMade({ ...made, copied: ok });
              if (!ok) notify.error("Couldn’t copy. Select the link and copy it yourself.");
            }}
          >
            {made.copied ? "Copied" : "Copy link"}
          </button>
        </div>
        <div className="row end" style={{ marginTop: 16 }}>
          <button type="button" className="btn" onClick={finish}>
            Done
          </button>
        </div>
      </Modal>
    );
  return (
    <Modal onClose={onClose} label="Share with an investor or buyer">
      <form onSubmit={submit} noValidate>
        <h2>Share with an investor or buyer</h2>
        <label className="fld">
          <span>Who is it for?</span>
          <input name="who" placeholder="e.g. Midlands Growth Capital" />
        </label>
        <label className="chk">
          <input type="checkbox" name="fin" defaultChecked /> Include revenue, margin and contracted revenue
        </label>
        <label className="chk">
          <input type="checkbox" name="rng" /> Include the indicative value range
        </label>
        <label className="fld">
          <span>Link expires after</span>
          <select name="days" defaultValue="30">
            <option value="14">14 days</option>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
          </select>
        </label>
        <small className="muted">Read-only. You can withdraw it at any time and you’ll see when it’s opened. Customer names and files are never shown.</small>
        <p className="perr" role="alert">
          {err}
        </p>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn al" disabled={create.isPending}>
            Create link
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* -------------------------------------------------------------- the page */

export function BusinessValuePage() {
  const q = useValue();
  const can = useGrowthCan();
  const canManage = can("growth:manage");
  const [tab, setTab] = useState<"overview" | "room" | "investor">("overview");
  const [params, setParams] = useSearchParams();
  const [modal, setModal] = useState<"figures" | "share" | null>(canManage && params.get("figures") ? "figures" : null);

  // Back from Xero/QuickBooks: reopen the figures form.
  useEffect(() => {
    if (!params.get("figures")) return;
    if (canManage) setModal("figures");
    setParams(
      (p) => {
        p.delete("figures");
        return p;
      },
      { replace: true }
    );
  }, [params, canManage, setParams]);

  if (q.isLoading) return <Ge><Loading /></Ge>;
  if (q.error || !q.data) return <Ge><Failed error={q.error} /></Ge>;
  const v = q.data;

  return (
    <Ge>
      <PageHead title="Business value" sub="How your live compliance, contracts and revenue look to an investor or a buyer">
        {canManage ? (
          <div className="row">
            <button type="button" className="btn" onClick={() => setModal("figures")}>
              Update figures
            </button>
            <button type="button" className="btn al" onClick={() => setModal("share")}>
              Share with an investor
            </button>
          </div>
        ) : null}
      </PageHead>
      <Seg
        className="vtabs"
        value={tab}
        onChange={setTab}
        options={[
          ["overview", "Overview"],
          ["room", "Data room"],
          ["investor", "What an investor sees"],
        ]}
      />
      {tab === "room" ? <DataRoom dd={v.assessment.dd} /> : tab === "investor" ? <InvestorPreview v={v} canManage={canManage} /> : <Overview v={v} canManage={canManage} onFigures={() => setModal("figures")} />}
      {modal === "figures" ? <FiguresModal v={v} onClose={() => setModal(null)} /> : null}
      {modal === "share" ? <ShareModal onClose={() => setModal(null)} onShared={() => setTab("investor")} /> : null}
    </Ge>
  );
}


/** One request per sign-in code: the code works once, and effects may run twice. */
const finishing = new Map<string, Promise<unknown>>();

/** Return address for Xero and QuickBooks sign-in: finishes the connection, then back to the figures. */
export function AccountingConnectPage() {
  const { provider } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const p = provider === "xero" || provider === "quickbooks" ? provider : null;
  const code = params.get("code");
  const state = params.get("state");
  const realmId = params.get("realmId") ?? undefined;
  const denied = params.get("error");
  const early = !p
    ? "Unknown accounting system."
    : denied || !code || !state
      ? denied === "access_denied"
        ? "The connection was cancelled."
        : "The sign-in didn’t finish. Try connecting again."
      : "";
  const [failed, setErr] = useState("");
  const err = early || failed;

  useEffect(() => {
    let live = true;
    if (!p || early || !code || !state) return;
    if (!finishing.has(code)) finishing.set(code, api.finishAccounting(p, { code, state, ...(realmId ? { realmId } : {}) }));
    finishing
      .get(code)!
      .then(() => {
        if (!live) return;
        geToast(`${PROVIDER_NAME[p]} connected`, ["Choose Import figures to fill your revenue and EBITDA."]);
        navigate("/growth/value?figures=1", { replace: true });
      })
      .catch((e: unknown) => live && setErr(e instanceof Error ? e.message : "Couldn’t finish the connection"));
    return () => {
      live = false;
    };
  }, [p, code, state, realmId, early, navigate]);

  return (
    <Ge>
      <section className="card" style={{ maxWidth: 520, margin: "40px auto", textAlign: "center" }}>
        {err ? (
          <>
            <h2>{p ? `${PROVIDER_NAME[p]} not connected` : "Not connected"}</h2>
            <p className="muted">{err}</p>
            <Link className="btn pri" to="/growth/value?figures=1">
              Back to Business value
            </Link>
          </>
        ) : (
          <>
            <h2>Connecting {p ? PROVIDER_NAME[p] : ""}…</h2>
            <Loading />
          </>
        )}
      </section>
    </Ge>
  );
}
