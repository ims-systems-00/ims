/**
 * The Compliance Passport as anyone sees it: a dark "data page" (identity,
 * rating seal, machine-readable lines) and paper visa pages carrying ink
 * stamps for certifications, insurance, policies and entries. The same view
 * renders the owner's preview, the public page, private links and the
 * saved image, so they never drift apart. Styles: styles/passport.css.
 */
import { useId, useMemo, type CSSProperties, type ReactNode, type Ref } from "react";
import { Fingerprint, Lock, ShieldCheck } from "lucide-react";
import type { PassportEntry, PassportSection, PassportStamp, PassportView as View } from "../engine-types";
import { SECTION_LABEL } from "../lib/engine-ui";
import "../styles/passport.css";


const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** 12 MAR 2027, as stamped. */
const stampDate = (d: string | null | undefined) => {
  if (!d) return "";
  const x = new Date(d);
  return Number.isNaN(+x) ? "" : `${String(x.getUTCDate()).padStart(2, "0")} ${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}`;
};
const longDate = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

const initials = (name: string) =>
  name
    .replace(/\b(ltd|limited|plc|llp)\b\.?/gi, "")
    .split(/\s+/)
    .filter((w) => /[a-z0-9]/i.test(w))
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

/** A stable small tilt per stamp, so the page looks hand-stamped but never jumps. */
const tilt = (seed: string, max = 7) => {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) | 0;
  return ((Math.abs(h) % (max * 20)) / 10 - max).toFixed(1);
};

const INKS = ["var(--pp-ink-1)", "var(--pp-ink-2)", "var(--pp-ink-3)", "var(--pp-ink-4)"];
const inkFor = (state: PassportStamp["state"], i: number) =>
  state === "lapsed" ? "var(--pp-ink-bad)" : state === "renewing" ? "var(--pp-ink-warn)" : INKS[i % INKS.length]!;

/** "ISO 9001" → ["ISO", "9001"]; "Cyber Essentials Plus" → ["", "CE+"]. */
function stampFace(label: string): [string, string] {
  const iso = /\b(ISO|BS|EN)\s*([\d-]+)/i.exec(label);
  if (iso) return [iso[1]!.toUpperCase(), iso[2]!];
  const plus = /\bplus\b|\+/i.test(label);
  const words = label.replace(/\bplus\b|\+/gi, "").split(/[\s-]+/).filter((w) => /^[a-z]/i.test(w) && !/^(and|of|the|for)$/i.test(w));
  if (words.length === 1 && words[0]!.length <= 6) return ["", words[0]!.toUpperCase()];
  return ["", words.slice(0, 3).map((w) => w[0]).join("").toUpperCase() + (plus ? "+" : "")];
}

/* --------------------------------------------------------------- pieces */

/** Security-print rosette behind the data page. */
function Guilloche() {
  const paths = useMemo(() => {
    const out: string[] = [];
    for (let k = 0; k < 3; k++) {
      const r0 = 150 + k * 46;
      const pts: string[] = [];
      for (let t = 0; t <= 720; t++) {
        const a = (t / 720) * Math.PI * 2;
        const r = r0 + 22 * Math.sin(a * (11 + k * 2)) + 10 * Math.cos(a * (23 + k));
        pts.push(`${(560 + r * Math.cos(a)).toFixed(1)},${(150 + r * Math.sin(a) * 0.62).toFixed(1)}`);
      }
      out.push(`M${pts.join("L")}Z`);
    }
    for (let k = 0; k < 9; k++) {
      const y = 40 + k * 34;
      const pts: string[] = [];
      for (let x = 0; x <= 760; x += 6) pts.push(`${x},${(y + 7 * Math.sin(x / 26 + k)).toFixed(1)}`);
      out.push(`M${pts.join("L")}`);
    }
    return out;
  }, []);
  return (
    <svg className="pp-guilloche" viewBox="0 0 760 320" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {paths.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="#e7cf8b" strokeOpacity={0.15} strokeWidth={0.6} />
      ))}
    </svg>
  );
}

function Crest({ name }: { name: string }) {
  const id = useId().replace(/[^\w-]/g, "");
  return (
    <svg className="pp-crest" viewBox="0 0 64 72" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}f`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f6e7b4" />
          <stop offset=".45" stopColor="#c9a24e" />
          <stop offset=".7" stopColor="#f2dd9c" />
          <stop offset="1" stopColor="#a47d2c" />
        </linearGradient>
      </defs>
      <path d="M32 2l27 9v22c0 18-11.5 30-27 37C16.5 63 5 51 5 33V11z" fill="none" stroke={`url(#${id}f)`} strokeWidth="2.2" />
      <path d="M32 8l21 7v18c0 14.5-9 24.5-21 30.5C20 57.5 11 47.5 11 33V15z" fill={`url(#${id}f)`} opacity=".16" />
      <text x="32" y="41" textAnchor="middle" fill={`url(#${id}f)`} fontSize="19" fontWeight="700" letterSpacing=".5">
        {initials(name) || "•"}
      </text>
    </svg>
  );
}

function Seal({ rating }: { rating: View["rating"] }) {
  if (!rating)
    return (
      <div className="pp-seal pending" aria-label="Relyable rating not yet available">
        <div className="pp-seal-in">
          <small>RELYABLE</small>
          <b>—</b>
          <small>PENDING</small>
        </div>
      </div>
    );
  return (
    // Relyable scores run from 0 to 1000; the ring fills to the score.
    <div className="pp-seal" aria-label={`Relyable rating ${rating.band}, ${rating.value} out of 1000`} style={{ "--v": Math.max(0, Math.min(100, rating.value / 10)) } as CSSProperties}>
      <div className="pp-seal-in">
        <small>RELYABLE</small>
        <b>{rating.band}</b>
        <span>
          {rating.value}
          <i>/1000</i>
        </span>
      </div>
    </div>
  );
}

function RoundStamp({ s, i }: { s: PassportStamp; i: number }) {
  const id = useId().replace(/[^\w-]/g, "");
  const [pre, big] = stampFace(s.label);
  const top = s.label.toUpperCase().slice(0, 30);
  const bottom = s.validTo ? `VALID TO ${stampDate(s.validTo)}` : s.reviewBy ? `REVIEW ${stampDate(s.reviewBy)}` : s.issuer?.toUpperCase().slice(0, 24) ?? "ON FILE";
  return (
    <figure
      className={`pp-stamp round ${s.state}`}
      style={{ "--ink": inkFor(s.state, i), "--tilt": `${tilt(s.id)}deg`, "--d": `${i * 70}ms` } as CSSProperties}
      title={`${s.label} · ${s.checkedLabel}${s.issuer ? ` · ${s.issuer}` : ""}`}
    >
      <svg viewBox="0 0 140 140" role="img" aria-label={`${s.label}, ${s.state}${s.validTo ? `, valid to ${longDate(s.validTo)}` : ""}`}>
        <defs>
          <path id={`${id}t`} d="M70 70 m-49 0 a49 49 0 1 1 98 0" />
          <path id={`${id}b`} d="M70 70 m-55 0 a55 55 0 0 0 110 0" />
        </defs>
        {/* Styled with attributes, not CSS, so a saved image draws it the same. */}
        <g filter="url(#pp-rough)" stroke="currentColor" fill="currentColor" fontFamily="inherit">
          <circle cx="70" cy="70" r="66" fill="none" strokeWidth="3" />
          <circle cx="70" cy="70" r="60" fill="none" strokeWidth="1" />
          <circle cx="70" cy="70" r="38" fill="none" strokeWidth="1.4" />
          <text stroke="none" fontWeight="700" letterSpacing="1.3" fontSize={top.length > 22 ? 8.2 : 9.5}>
            <textPath href={`#${id}t`} startOffset="50%" textAnchor="middle">
              {top}
            </textPath>
          </text>
          <text stroke="none" fontWeight="700" letterSpacing="1.1" fontSize="7.6">
            <textPath href={`#${id}b`} startOffset="50%" textAnchor="middle">
              {bottom}
            </textPath>
          </text>
          <text x="22" y="73" fontSize="9" textAnchor="middle" stroke="none">
            ★
          </text>
          <text x="118" y="73" fontSize="9" textAnchor="middle" stroke="none">
            ★
          </text>
          {pre ? (
            <text x="70" y="60" textAnchor="middle" fontSize="9" stroke="none" fontWeight="700" letterSpacing="2">
              {pre}
            </text>
          ) : null}
          <text x="70" y={pre ? 80 : 76} textAnchor="middle" fontSize={big.length > 4 ? 15 : 21} stroke="none" fontWeight="800" letterSpacing=".4">
            {big}
          </text>
          <text x="70" y="96" textAnchor="middle" fontSize="7" stroke="none" fontWeight="700" letterSpacing="1.5">
            {s.state === "valid" ? "CERTIFIED" : s.state === "renewing" ? "RENEWING" : ""}
          </text>
        </g>
      </svg>
      {s.state === "lapsed" ? <span className="pp-void">LAPSED</span> : null}
      <figcaption>
        <b>{s.label}</b>
        <span>{s.issuer ?? s.checkedLabel}</span>
      </figcaption>
    </figure>
  );
}

function RectStamp({ head, title, line, note, state = "valid", i, seed, label }: { head: string; title: string; line: string; note?: string | null; state?: PassportStamp["state"]; i: number; seed: string; label: string }) {
  return (
    <figure className={`pp-stamp rect ${state}`} style={{ "--ink": inkFor(state, i), "--tilt": `${tilt(seed, 4)}deg`, "--d": `${i * 70}ms` } as CSSProperties} aria-label={label}>
      <div className="pp-rect" style={{ filter: "url(#pp-rough)" }}>
        <span className="h">{head}</span>
        <b>{title}</b>
        <span className="l">{line}</span>
        {note ? <small>{note}</small> : null}
      </div>
      {state === "lapsed" ? <span className="pp-void">LAPSED</span> : null}
    </figure>
  );
}

const policyStamp = (s: PassportStamp, i: number) => (
  <RectStamp
    key={s.id}
    i={i + 1}
    seed={s.id}
    state={s.state}
    head={s.kind === "insurance" ? "INSURED" : "IN FORCE"}
    title={s.label}
    line={s.validTo ? `TO ${stampDate(s.validTo)}` : s.reviewBy ? `REVIEW BY ${stampDate(s.reviewBy)}` : "CURRENT"}
    note={[s.cover ? `${s.cover} cover` : null, s.issuer].filter(Boolean).join(" · ") || s.checkedLabel}
    label={`${s.label}, ${s.state}`}
  />
);

const entryStamp = (e: PassportEntry, i: number) => (
  <RectStamp key={e.id} i={i} seed={e.id} head={e.head} title={e.title} line={stampDate(e.date)} note={e.note} label={`${e.head}: ${e.title}, ${longDate(e.date)}`} />
);

function Locked({ section, onRequest }: { section: PassportSection; onRequest?: () => void }) {
  return (
    <div className="pp-locked">
      <Lock size={16} aria-hidden="true" />
      <div>
        <b>{SECTION_LABEL[section]}</b>
        <span>Shared by private link only</span>
      </div>
      {onRequest ? (
        <button type="button" className="btn sm" onClick={onRequest}>
          Request access
        </button>
      ) : null}
    </div>
  );
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="pp-sec">
      <header>
        <h3>{title}</h3>
        {aside ? <span>{aside}</span> : null}
      </header>
      {children}
    </section>
  );
}

/* ----------------------------------------------------------------- view */

export function PassportView({
  view: v,
  onRequestAccess,
  verify,
  note,
  ref,
}: {
  view: View;
  /** The whole passport, for saving it as an image. */
  ref?: Ref<HTMLElement>;
  /** Shown on locked sections of the public page. */
  onRequestAccess?: () => void;
  /** Signed copies: the verification link and its QR code. */
  verify?: { url: string; qr: string | null };
  /** A line under the data page, e.g. who a private link is for. */
  note?: ReactNode;
}) {
  const s = v.summary;
  const hiddenNow = (k: PassportSection) => v.hidden.includes(k);
  const lockedOrNothing = (k: PassportSection) => (v.sharedOnly.includes(k) ? <Locked key={k} section={k} onRequest={onRequestAccess} /> : null);
  const fingerprint = v.contentHash.slice(0, 16).toUpperCase().match(/.{4}/g)!.join(" · ");
  const issued = new Date(v.issuedAt);

  const certs = v.certifications ?? [];
  const insurance = v.insurance ?? [];
  const policies = v.policies ?? [];
  const entries = v.entries ?? [];

  const left = (
    <>
      {hiddenNow("compliance") ? lockedOrNothing("compliance") : v.compliance?.length ? (
        <Section title="Live compliance" aside="audit readiness, today">
          <ul className="pp-bars">
            {v.compliance.map((c) => (
              <li key={c.standard}>
                <span>{c.standard}</span>
                <i style={{ "--w": `${c.auditReady}%` } as CSSProperties} />
                <b>{c.auditReady}%</b>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {hiddenNow("certifications") ? lockedOrNothing("certifications") : (
        <Section title="Certifications and schemes" aside={certs.length ? `${certs.filter((c) => c.state !== "lapsed").length} current` : undefined}>
          {certs.length ? <div className="pp-stamps">{certs.map((c, i) => <RoundStamp key={c.id} s={c} i={i} />)}</div> : <p className="pp-empty">No certificates on file yet.</p>}
        </Section>
      )}
    </>
  );
  const right = (
    <>
      {hiddenNow("insurance") ? lockedOrNothing("insurance") : (
        <Section title="Insurance" aside={v.level === "public" && insurance.length ? "cover amounts by private link" : undefined}>
          {insurance.length ? <div className="pp-rects">{insurance.map(policyStamp)}</div> : <p className="pp-empty">No insurance on file yet.</p>}
        </Section>
      )}
      {hiddenNow("policies") ? lockedOrNothing("policies") : (
        <Section title="Policies and statements">
          {policies.length ? <div className="pp-rects">{policies.map(policyStamp)}</div> : <p className="pp-empty">No policies on file yet.</p>}
        </Section>
      )}
    </>
  );

  return (
    <article ref={ref} className="pp" aria-label={`${v.identity.name} compliance passport`}>
      {/* Ink texture shared by every stamp on the page. */}
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
        <filter id="pp-rough" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" seed="7" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="1.4" result="d" />
          <feComponentTransfer in="n" result="m">
            <feFuncA type="table" tableValues="1 1 .85 .25 1" />
          </feComponentTransfer>
          <feComposite in="d" in2="m" operator="in" />
        </filter>
      </svg>

      <section className="pp-cover">
        <Guilloche />
        <div className="pp-cover-in">
          <header className="pp-top">
            <Crest name={v.identity.name} />
            <div className="pp-title">
              <span className="pp-kicker">Compliance Passport</span>
              <h2>{v.identity.name}</h2>
              <span className="pp-live">
                <i aria-hidden="true" /> Live · rebuilt from records {issued.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
              </span>
            </div>
            {hiddenNow("rating") ? null : <Seal rating={v.rating ?? null} />}
          </header>
          <dl className="pp-fields">
            <div>
              <dt>Passport no.</dt>
              <dd className="mono">{v.identity.passportNo}</dd>
            </div>
            {v.identity.companyNumber ? (
              <div>
                <dt>Company no.</dt>
                <dd className="mono">{v.identity.companyNumber}</dd>
              </div>
            ) : null}
            {v.identity.sector ? (
              <div>
                <dt>Sector</dt>
                <dd>{v.identity.sector}</dd>
              </div>
            ) : null}
            <div>
              <dt>Stamps</dt>
              <dd>
                {s.valid} valid{s.renewing ? ` · ${s.renewing} renewing` : ""}
                {s.lapsed ? ` · ${s.lapsed} lapsed` : ""}
              </dd>
            </div>
            {!hiddenNow("rating") && v.rating?.tierLabel ? (
              <div>
                <dt>Evidence</dt>
                <dd>{v.rating.tierLabel}</dd>
              </div>
            ) : null}
            {s.nextRenewal ? (
              <div>
                <dt>Next renewal</dt>
                <dd>
                  {s.nextRenewal.label} · {stampDate(s.nextRenewal.validTo).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>Issued by</dt>
              <dd>{v.identity.issuer}</dd>
            </div>
          </dl>
        </div>
        <div className="pp-mrz" aria-label="Machine-readable lines">
          <code>{v.mrz[0]}</code>
          <code>{v.mrz[1]}</code>
        </div>
      </section>

      {note ? <div className="pp-note">{note}</div> : null}

      <div className="pp-spread">
        <div className="pp-page">
          {left}
          <span className="pp-folio">— 2 —</span>
        </div>
        <div className="pp-page">
          {right}
          <span className="pp-folio">— 3 —</span>
        </div>
      </div>

      {hiddenNow("entries") ? (
        v.sharedOnly.includes("entries") ? <div className="pp-page pp-entries locked">{lockedOrNothing("entries")}</div> : null
      ) : entries.length ? (
        <div className="pp-page pp-entries">
          <Section title="Entries" aside="from the records, newest first">
            <div className="pp-rects entries">{entries.map(entryStamp)}</div>
          </Section>
          <span className="pp-folio">— 4 —</span>
        </div>
      ) : null}

      <footer className="pp-foot">
        <div className="pp-foot-l">
          <ShieldCheck size={18} aria-hidden="true" />
          <div>
            <b>Built from live records. Nothing on this passport is typed in by hand.</b>
            <span>
              <Fingerprint size={12} aria-hidden="true" /> Fingerprint {fingerprint} · {v.version}
            </span>
          </div>
        </div>
        {verify ? (
          <div className="pp-verify">
            <div>
              <b>Check this copy</b>
              <span>Scan, or open the link, to confirm it is genuine and still current.</span>
              <a href={verify.url}>{verify.url.replace(/^https?:\/\//, "").replace(/(\/verify\/.{12}).+/, "$1…")}</a>
            </div>
            {verify.qr ? <img src={verify.qr} alt="QR code to verify this passport" width={96} height={96} /> : null}
          </div>
        ) : null}
      </footer>
    </article>
  );
}
