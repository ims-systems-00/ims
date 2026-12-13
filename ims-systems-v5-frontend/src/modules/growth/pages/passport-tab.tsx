/**
 * Trust Centre › Passport: the owner's view of the Compliance Passport. Choose
 * who sees which section, publish the page, send private links, save it as
 * an image (with a code anyone can check), and see who has looked. The passport itself is never edited:
 * it is rebuilt from the records every time.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import QRCode from "qrcode";
import { Copy, ExternalLink, Eye, ImageDown, Link2 } from "lucide-react";
import { loadPublicEnv } from "@/shared/lib/env";
import { notify } from "@/shared/lib/toast";
import * as api from "../api/engine";
import { Failed, Loading, Seg } from "../components/engine-ui";
import { PassportView } from "../components/passport-view";
import { engineKeys, useEngineMutation, usePassport } from "../hooks/use-engine";
import { downloadPassportImage } from "../lib/passport-image";
import { SECTION_LABEL, copyText, geToast } from "../lib/engine-ui";
import { absoluteLink, fmtD, plural } from "../lib/engine-format";
import type { PassportAudience, PassportLevel, PassportOwner, PassportSection, PassportVisibility } from "../engine-types";

const VIS: Array<[PassportVisibility, string]> = [
  ["public", "Public"],
  ["shared", "Link"],
  ["off", "Off"],
];
const DAYS = [7, 30, 90, 365] as const;
const STATE_CHIP = { active: "ok", expired: "mute", withdrawn: "mute" } as const;
const KIND_DOT = { public: "var(--primary)", shared: "var(--success)", verify: "var(--warning)" } as const;

/** Links built from where the app runs, like the trust page. */
const pageLink = (o: PassportOwner) => (o.settings.enabled && o.settings.slug ? absoluteLink(`/passport/${o.settings.slug}`) : null);
const badgeLink = (slug: string) =>
  new URL(`${loadPublicEnv().VITE_API_BASE_URL.replace(/\/+$/, "")}/public/growth/passport/${encodeURIComponent(slug)}/badge.svg`, window.location.origin).href;

/* ----------------------------------------------------------- signed copy */

async function qrFor(url: string) {
  return QRCode.toDataURL(url, { margin: 1, width: 360, errorCorrectionLevel: "M", color: { dark: "#0b1530", light: "#ffffff" } }).catch(() => null);
}

/* ------------------------------------------------------------- side cards */

function PublishCard({ o, canEdit }: { o: PassportOwner; canEdit: boolean }) {
  const save = useEngineMutation(api.updatePassportSettings);
  const [slug, setSlug] = useState(o.settings.slug ?? "");
  const [copied, setCopied] = useState(false);
  useEffect(() => setSlug(o.settings.slug ?? ""), [o.settings.slug]);
  const on = save.isPending && save.variables?.enabled !== undefined ? !!save.variables.enabled : o.settings.enabled;
  const link = o.settings.slug ? absoluteLink(`/passport/${o.settings.slug}`) : "";

  return (
    <section className="card ppx-card">
      <div className="ppx-head">
        <h2>Public passport</h2>
        {canEdit ? (
          <label className="sw" title={on ? "Switch off" : "Switch on"}>
            <input
              type="checkbox"
              checked={on}
              disabled={save.isPending}
              aria-label="Public passport on"
              onChange={(e) =>
                save.mutate(
                  { enabled: e.target.checked },
                  { onSuccess: () => geToast(e.target.checked ? "Your passport is live" : "Public passport switched off", e.target.checked ? ["Private links keep working"] : []), onError: (x) => notify.error(x) },
                )
              }
            />
            <span />
          </label>
        ) : null}
      </div>
      <p className="muted small">
        {on
          ? "Anyone with the address sees the public sections. Sections set to Link need a private link."
          : "Off. Nothing is public until you switch it on. Private links still work."}
      </p>
      {on && link ? (
        <div className="link">
          <input value={link} readOnly aria-label="Passport address" />
          <button type="button" className="btn sm pri" onClick={async () => setCopied(await copyText(link))}>
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      ) : null}
      {canEdit ? (
        <form
          className="fld"
          style={{ marginTop: 10 }}
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ slug: slug.trim().toLowerCase() }, { onSuccess: () => geToast("Passport address saved"), onError: (x) => notify.error(x) });
          }}
        >
          <span>Address</span>
          <div className="link">
            <span className="ppx-prefix">/passport/</span>
            <input value={slug} onChange={(e) => setSlug(e.target.value)} aria-label="Passport address" placeholder="your-company" />
            <button className="btn sm" disabled={save.isPending || slug === (o.settings.slug ?? "")}>
              Save
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

function LinksCard({ o, canManage }: { o: PassportOwner; canManage: boolean }) {
  const create = useEngineMutation(api.createPassportShare);
  const revoke = useEngineMutation(api.revokePassportShare);
  const [made, setMade] = useState<string | null>(null);
  const [err, setErr] = useState("");

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget;
    const v = Object.fromEntries(new FormData(f)) as Record<string, string>;
    if (!v.name?.trim()) return setErr("Who is this link for?");
    setErr("");
    create.mutate(
      { name: v.name.trim(), audience: v.audience as PassportAudience, days: Number(v.days) as (typeof DAYS)[number] },
      {
        onSuccess: async (r) => {
          setMade(r.url);
          f.reset();
          const ok = await copyText(r.url);
          geToast("Private link created", [ok ? "Copied to your clipboard" : "Copy it from the list"]);
        },
        onError: (x) => setErr(x instanceof Error ? x.message : "Couldn’t create the link"),
      },
    );
  };

  const active = o.shares.filter((s) => s.state === "active");
  const past = o.shares.filter((s) => s.state !== "active").slice(0, 5);
  return (
    <section className="card ppx-card">
      <div className="ppx-head">
        <h2>Private links</h2>
        <span className="tiny muted">{plural(active.length, "active link")}</span>
      </div>
      <p className="muted small">One link per person. It shows the Link sections too, with insurance cover amounts, and stops on the date you choose.</p>
      {!o.linksOn ? (
        <p className="ppx-warn">Private links need PROOF_LINK_SECRET set on the server.</p>
      ) : canManage ? (
        <form className="ppx-form" onSubmit={submit} noValidate>
          <input name="name" placeholder="Who is it for? e.g. Leeds City Council" aria-label="Who is it for" maxLength={80} />
          <div className="ppx-row">
            <select name="audience" aria-label="Audience" defaultValue="buyer">
              {Object.entries(o.audiences).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
            <select name="days" aria-label="Expires after" defaultValue="30">
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  {d === 365 ? "1 year" : `${d} days`}
                </option>
              ))}
            </select>
            <button className="btn sm pri" disabled={create.isPending}>
              <Link2 size={14} /> Create
            </button>
          </div>
          {err ? <small className="ferr">{err}</small> : null}
          {made ? (
            <div className="link">
              <input value={made} readOnly aria-label="New private link" />
              <button type="button" className="btn sm" onClick={() => void copyText(made)}>
                Copy
              </button>
            </div>
          ) : null}
        </form>
      ) : null}
      {o.shares.length ? (
        <ul className="ppx-list">
          {[...active, ...past].map((s) => (
            <li key={s.id}>
              <div>
                <b>{s.name}</b>
                <small>
                  {s.audienceLabel} · {plural(s.views, "view")} · {s.state === "active" ? `until ${fmtD(s.expiresAt)}` : s.state}
                </small>
              </div>
              <span className={`st-chip ${STATE_CHIP[s.state]}`}>{s.state === "active" ? "Active" : s.state === "expired" ? "Expired" : "Withdrawn"}</span>
              {s.url ? (
                <button type="button" className="ppx-icon" title="Copy link" aria-label={`Copy link for ${s.name}`} onClick={async () => (await copyText(s.url!)) && geToast("Link copied")}>
                  <Copy size={14} />
                </button>
              ) : null}
              {s.state === "active" && canManage ? (
                <button
                  type="button"
                  className="lnk"
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate(s.id, { onSuccess: () => geToast(`Link for ${s.name} withdrawn`), onError: (x) => notify.error(x) })}
                >
                  Withdraw
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function RequestsCard({ o, canManage }: { o: PassportOwner; canManage: boolean }) {
  const decide = useEngineMutation(({ id, d }: { id: string; d: "sent" | "declined" }) => api.decidePassportRequest(id, d));
  const open = o.requests.filter((r) => r.status === "open");
  if (!open.length) return null;
  return (
    <section className="card ppx-card">
      <div className="ppx-head">
        <h2>Requests</h2>
        <span className="st-chip warn">{open.length} waiting</span>
      </div>
      <ul className="ppx-list">
        {open.map((r) => (
          <li key={r.id} className="ppx-req">
            <div>
              <b>{r.company || r.name}</b>
              <small>
                {r.name} · {r.email} · {o.audiences[r.audience] ?? r.audience}
              </small>
              {r.message ? <small className="msg">“{r.message}”</small> : null}
            </div>
            {canManage ? (
              <div className="ppx-row">
                <button
                  type="button"
                  className="btn sm pri"
                  disabled={decide.isPending || !o.linksOn}
                  onClick={() =>
                    decide.mutate(
                      { id: r.id, d: "sent" },
                      {
                        onSuccess: async (x) => {
                          if (x.link?.emailed) geToast(`Private link emailed to ${r.email}`, ["Valid for 30 days"]);
                          else if (x.link) geToast("Private link created", [(await copyText(x.link.url)) ? `Copied. Send it to ${r.email}` : `Send it to ${r.email}`]);
                        },
                        onError: (x) => notify.error(x),
                      },
                    )
                  }
                >
                  Send link
                </button>
                <button type="button" className="lnk" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, d: "declined" }, { onError: (x) => notify.error(x) })}>
                  Decline
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Spark({ weeks }: { weeks: number[] }) {
  const max = Math.max(1, ...weeks);
  const w = 240;
  const h = 44;
  const pts = weeks.map((n, i) => [(i / (weeks.length - 1)) * w, h - 4 - (n / max) * (h - 10)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  return (
    <svg className="ppx-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label="Views per week, last 13 weeks">
      <path d={`${line}L${w},${h}L0,${h}Z`} className="a" />
      <path d={line} className="l" />
    </svg>
  );
}

function LookingCard({ o }: { o: PassportOwner }) {
  const a = o.activity;
  return (
    <section className="card ppx-card">
      <div className="ppx-head">
        <h2>Who’s looking</h2>
        <span className="tiny muted">last 90 days</span>
      </div>
      <div className="ppx-stats">
        <div>
          <b>{a.counts.public}</b>
          <span>Public views</span>
        </div>
        <div>
          <b>{a.counts.shared}</b>
          <span>Link views</span>
        </div>
        <div>
          <b>{a.counts.verify}</b>
          <span>Copies checked</span>
        </div>
        <div>
          <b>{a.visitors}</b>
          <span>Visitors</span>
        </div>
      </div>
      {a.total ? <Spark weeks={a.weeks} /> : null}
      {a.who.length ? (
        <ul className="ppx-list who">
          {a.who.slice(0, 8).map((w) => (
            <li key={`${w.kind}-${w.name}`}>
              <i className="dot" style={{ background: KIND_DOT[w.kind] }} />
              <div>
                <b>{w.name}</b>
                <small>
                  {w.audience ? `${o.audiences[w.audience as PassportAudience] ?? w.audience} · ` : ""}
                  {plural(w.views, "view")} · {fmtD(w.last)}
                </small>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">No views yet. Opens of your page, private links and checked copies show here.</p>
      )}
    </section>
  );
}

/* ---------------------------------------------------- below the passport */

function VisibilityCard({ o, canEdit }: { o: PassportOwner; canEdit: boolean }) {
  const save = useEngineMutation(api.updatePassportSettings);
  const pending = save.isPending ? save.variables : undefined;
  const sections = { ...o.settings.sections, ...(pending?.sections ?? {}) };
  const entryTypes = { ...o.settings.entryTypes, ...(pending?.entryTypes ?? {}) };
  const set = (patch: Parameters<typeof api.updatePassportSettings>[0]) => save.mutate(patch, { onError: (x) => notify.error(x) });

  return (
    <section className="card ppx-card">
      <div className="ppx-head">
        <h2>Who sees what</h2>
        <span className="tiny muted">Public · private Link · Off</span>
      </div>
      <ul className="ppx-vis">
        {Object.entries(o.sections).map(([k, sec]) => (
          <li key={k}>
            <span>{sec.label}</span>
            {sec.fixed ? (
              <span className="st-chip mute">Always public</span>
            ) : (
              <div className="ppx-tri" role="radiogroup" aria-label={sec.label}>
                {VIS.map(([v, l]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={sections[k] === v}
                    className={sections[k] === v ? `on ${v}` : ""}
                    disabled={!canEdit}
                    onClick={() => sections[k] !== v && set({ sections: { [k]: v } })}
                  >
                    {l}
                  </button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
      <label className="chk" style={{ marginTop: 12 }}>
        <input type="checkbox" checked={pending?.showCompanyNumber ?? o.settings.showCompanyNumber} disabled={!canEdit} onChange={(e) => set({ showCompanyNumber: e.target.checked })} /> Show the company number
      </label>
      <h3 className="ppx-sub">Entries to include</h3>
      <div className="chips">
        {Object.entries(o.entryTypes).map(([k, t]) => (
          <button key={k} type="button" className={`chip ${entryTypes[k] ? "on" : ""}`} aria-pressed={!!entryTypes[k]} disabled={!canEdit} onClick={() => set({ entryTypes: { [k]: !entryTypes[k] } })}>
            {t.label}
          </button>
        ))}
      </div>
      <label className="fld ppx-inline">
        <span>Most recent entries shown</span>
        <select value={pending?.maxEntries ?? o.settings.maxEntries} disabled={!canEdit} onChange={(e) => set({ maxEntries: Number(e.target.value) })}>
          {[0, 6, 12, 24].map((n) => (
            <option key={n} value={n}>
              {n === 0 ? "None" : n}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}

function BadgeCard({ o }: { o: PassportOwner }) {
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [copied, setCopied] = useState(false);
  const url = pageLink(o);
  if (!url || !o.settings.slug) return null;
  const src = `${badgeLink(o.settings.slug)}${theme === "light" ? "?theme=light" : ""}`;
  const name = o.views.public.identity.name.replace(/"/g, "&quot;");
  const code = `<a href="${url}" target="_blank" rel="noopener"><img src="${src}" alt="${name} compliance passport" width="320" height="72"></a>`;
  return (
    <section className="card ppx-card">
      <div className="ppx-head">
        <h2>Badge for your website</h2>
        <Seg value={theme} onChange={setTheme} options={[["dark", "Dark"], ["light", "Light"]]} />
      </div>
      <p className="muted small">Always shows your live passport. Add it to your website or email signature.</p>
      <div className={`ppx-badge ${theme}`}>
        <img src={src} alt="Your passport badge" width={320} height={72} />
      </div>
      <div className="ppx-code">
        <code>{code}</code>
        <button type="button" className="btn sm" onClick={async () => setCopied(await copyText(code))}>
          {copied ? "Copied" : "Copy code"}
        </button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------- tab */

export function PassportTab({ canEdit, canManage }: { canEdit: boolean; canManage: boolean }) {
  const q = usePassport();
  const [level, setLevel] = useState<PassportLevel>("public");
  const enable = useEngineMutation(api.updatePassportSettings);
  const node = useRef<HTMLElement>(null);
  const [saving, setSaving] = useState(false);
  // Public and private-link views carry a signed code, so a saved image can be checked.
  // Re-signed whenever the passport reloads.
  const signed = useQuery({
    queryKey: [...engineKeys.passport, "signed", level, q.dataUpdatedAt],
    queryFn: async () => {
      const r = await api.passportReport(level === "owner" ? "shared" : level);
      return { url: r.verifyUrl, qr: await qrFor(r.verifyUrl) };
    },
    enabled: !!q.data?.linksOn && level !== "owner",
    staleTime: Infinity,
  });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <Failed error={q.error} />;
  const o = q.data;
  const view = o.views[level];
  const hiddenHere = level === "owner" ? (Object.entries(o.settings.sections).filter(([, v]) => v === "off").map(([k]) => k) as PassportSection[]) : [];

  const verify = level !== "owner" ? signed.data : undefined;
  const saveImage = async () => {
    if (!node.current) return;
    setSaving(true);
    try {
      await downloadPassportImage(node.current, view.identity.name);
      geToast("Passport saved as an image", verify ? ["Its QR code lets anyone check it is genuine"] : []);
    } catch (x) {
      notify.error(x instanceof Error ? x : new Error("Couldn’t save the image"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ppx">
      <div className="ppx-main">
        <div className="ppx-bar">
          <Seg
            value={level}
            onChange={setLevel}
            options={[
              ["public", "Public view"],
              ["shared", "Private link view"],
              ["owner", "Everything"],
            ]}
          />
          <div className="ppx-actions">
            {pageLink(o) ? (
              <a className="btn sm" href={pageLink(o)!} target="_blank" rel="noreferrer">
                <ExternalLink size={14} /> Open
              </a>
            ) : null}
            <button type="button" className="btn sm pri" disabled={saving || signed.isFetching} title="Save this passport as a PNG image" onClick={saveImage}>
              <ImageDown size={14} /> {saving ? "Saving…" : "Download image"}
            </button>
          </div>
        </div>

        {!o.settings.enabled ? (
          <div className="ppx-off">
            <Eye size={18} aria-hidden="true" />
            <div>
              <b>Your passport is private</b>
              <span>This is a preview. Switch it on to give anyone one link to your live compliance record.</span>
            </div>
            {canEdit ? (
              <button type="button" className="btn sm pri" disabled={enable.isPending} onClick={() => enable.mutate({ enabled: true }, { onSuccess: () => geToast("Your passport is live"), onError: (x) => notify.error(x) })}>
                Switch on
              </button>
            ) : null}
          </div>
        ) : null}

        <PassportView
          ref={node}
          view={view}
          verify={verify}
          note={
            level === "owner" && hiddenHere.length ? (
              <>Only you see {hiddenHere.map((k) => SECTION_LABEL[k]).join(", ").toLowerCase()}: switched off for everyone else.</>
            ) : level === "shared" ? (
              <>What someone with a private link sees, including insurance cover amounts.</>
            ) : undefined
          }
        />

        <div className="ppx-below">
          <VisibilityCard o={o} canEdit={canEdit} />
          <BadgeCard o={o} />
        </div>
      </div>
      <aside className="ppx-side">
        <PublishCard o={o} canEdit={canEdit} />
        <RequestsCard o={o} canManage={canManage} />
        <LinksCard o={o} canManage={canManage} />
        <LookingCard o={o} />
      </aside>
    </div>
  );
}
