/**
 * The public trust page as a buyer sees it. Used by the public route and by
 * the owner's preview in Trust Centre, so the two never drift apart.
 * Colours come from the theme tokens in growth-engine.css (.tv-*).
 */
import type { ReactNode } from "react";
import { Award, BadgeCheck, CalendarClock, FileText, Lock, ShieldCheck, Sparkles } from "lucide-react";
import type { PublicTrustItem, PublicTrustPage } from "../engine-types";
import { fmtD } from "../lib/engine-format";
import { scoreColor } from "../lib/engine-ui";
import { RingSvg } from "./engine-ui";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

function iconFor(i: PublicTrustItem) {
  const g = `${i.group} ${i.label}`.toLowerCase();
  if (/insur|liabilit|indemnit/.test(g)) return ShieldCheck;
  if (/iso|certif|accredit|scheme|cyber|chas|constructionline|safecontractor/.test(g)) return Award;
  return FileText;
}

function status(i: PublicTrustItem): { cls: "ok" | "warn"; text: string } {
  if (i.status === "renewal due") return { cls: "warn", text: "Renewal due" };
  return { cls: "ok", text: i.verified ? "Verified with issuer" : "On file" };
}

/** Groups in first-seen order, so the owner's ordering is kept. */
function grouped(items: PublicTrustItem[]) {
  const out = new Map<string, PublicTrustItem[]>();
  for (const i of items) out.set(i.group, [...(out.get(i.group) ?? []), i]);
  return [...out];
}

export function TrustPageView({
  page: p,
  updated,
  empty,
  action,
}: {
  page: PublicTrustPage;
  /** "updated 3 Dec 2026", or "updated live" in the preview. */
  updated: string;
  /** Shown when nothing is shared. */
  empty: ReactNode;
  /** The request-copies call to action, when the page allows it. */
  action?: ReactNode;
}) {
  const verified = p.items.filter((i) => i.verified).length;
  const due = p.items.filter((i) => i.status === "renewal due").length;
  const next = p.items
    .map((i) => i.validTo)
    .filter((d): d is string => !!d)
    .sort()[0];

  return (
    <div className="tv">
      <header className="tv-hero">
        <div className="tv-id">
          <span className="tv-logo" aria-hidden="true">
            {initials(p.name)}
          </span>
          <div className="tv-name">
            <span className="tv-kick">Supplier trust page</span>
            <h1>{p.name}</h1>
            <span className="tv-live">
              <i aria-hidden="true" />
              Live from iMS OS · {updated}
            </span>
          </div>
        </div>
        {p.rating !== null ? (
          <div className="tv-rating" aria-label={`Relyable rating ${p.rating} out of 1000`}>
            <div className="tv-ring">
              {/* Relyable scores run from 0 to 1000. */}
              <RingSvg pct={p.rating / 10} size={92} stroke={8} color={scoreColor(p.rating / 10)} />
              <b>{p.rating}</b>
            </div>
            <span>
              Relyable rating
              <small>out of 1000</small>
            </span>
          </div>
        ) : null}
      </header>

      {p.items.length ? (
        <>
          <div className="tv-stats">
            <div>
              <FileText aria-hidden="true" />
              <span>
                <b>{p.items.length}</b> document{p.items.length === 1 ? "" : "s"} shared
              </span>
            </div>
            <div>
              <BadgeCheck aria-hidden="true" />
              <span>
                {verified ? (
                  <>
                    <b>{verified}</b> verified with the issuer
                  </>
                ) : (
                  <>
                    <b>{p.items.length - due}</b> of {p.items.length} current
                  </>
                )}
              </span>
            </div>
            <div className={due ? "warn" : ""}>
              <CalendarClock aria-hidden="true" />
              <span>{due ? <><b>{due}</b> renewal{due === 1 ? "" : "s"} due</> : next ? <>All current · next renewal <b>{fmtD(next)}</b></> : <>All current</>}</span>
            </div>
          </div>

          {grouped(p.items).map(([group, items]) => (
            <section className="tv-group" key={group}>
              <h2>{group}</h2>
              <div className="tv-grid">
                {items.map((i) => {
                  const Icon = iconFor(i);
                  const st = status(i);
                  return (
                    <article className="tv-doc" key={i.type}>
                      <div className="tv-doc-top">
                        <span className="tv-doc-ic" aria-hidden="true">
                          <Icon />
                        </span>
                        <span className={`tv-pill ${st.cls}`}>
                          {st.cls === "ok" ? <BadgeCheck aria-hidden="true" /> : <CalendarClock aria-hidden="true" />}
                          {st.text}
                        </span>
                      </div>
                      <h3>{i.label.replace(/ certificate$/, "")}</h3>
                      {i.issuer ? <p className="tv-issuer">{i.issuer}</p> : null}
                      <dl>
                        {i.cover ? (
                          <div>
                            <dt>Cover</dt>
                            <dd>{i.cover}</dd>
                          </div>
                        ) : null}
                        <div>
                          <dt>Valid to</dt>
                          <dd>{i.validTo ? fmtD(i.validTo) : "No expiry"}</dd>
                        </div>
                      </dl>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}

          {action ? (
            <section className="tv-cta">
              <span className="tv-cta-ic" aria-hidden="true">
                <Sparkles />
              </span>
              <div>
                <h2>Need copies for due diligence?</h2>
                <p>Ask for the documents you need. They go straight to your work email once the supplier approves.</p>
              </div>
              {action}
            </section>
          ) : null}
        </>
      ) : (
        <div className="tv-empty">{empty}</div>
      )}

      <footer className="tv-foot">
        <Lock aria-hidden="true" />
        Documents are checked and kept current in iMS OS. Certificate numbers and files are never shown publicly.
      </footer>
    </div>
  );
}
