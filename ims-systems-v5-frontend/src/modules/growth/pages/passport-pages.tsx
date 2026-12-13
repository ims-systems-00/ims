/**
 * Public Compliance Passport pages (no sign-in): the live passport, a private
 * link, and the check page for saved copies.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { BadgeCheck, CircleAlert, Copy, ImageDown, ScanLine, ShieldAlert, ShieldCheck } from "lucide-react";
import * as api from "../api/engine";
import { Modal } from "../components/engine-ui";
import { PassportView } from "../components/passport-view";
import { copyText } from "../lib/engine-ui";
import { fmtD } from "../lib/engine-format";
import { downloadPassportImage } from "../lib/passport-image";
import type { PassportAudience } from "../engine-types";
import "../styles/growth-engine.css";

const AUDIENCES: Array<[PassportAudience, string]> = [
  ["buyer", "Buyer"],
  ["partner", "Partner"],
  ["investor", "Investor"],
  ["insurer", "Insurer"],
  ["certifier", "Certification body"],
];

/** "B742" → "B · 742" */
const ratingText = (r: string | null) => (r ? r.replace(/^([A-Z])(\d+)$/, "$1 · $2") : "—");

const errMsg = (e: unknown) => (e instanceof Error ? e.message : "The link may have expired or been withdrawn.");

function useTitle(title: string | null) {
  useEffect(() => {
    if (!title) return;
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
}

/** The passport element and a handler that saves it as a PNG. */
function useSaveImage(name: string | undefined) {
  const node = useRef<HTMLElement>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!node.current || !name) return;
    setSaving(true);
    try {
      await downloadPassportImage(node.current, name);
    } finally {
      setSaving(false);
    }
  };
  return { node, save, saving };
}

function Frame({ children, share, image }: { children: ReactNode; share?: string | null; image?: { save: () => void; saving: boolean } }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="ge ppx-pub">
      <header className="ppx-pub-top">
        <span className="ppx-brand">
          <ShieldCheck size={18} aria-hidden="true" />
          <b>iMS OS</b>
          <span>Compliance Passport</span>
        </span>
        <nav>
          <Link className="btn sm" to="/passport/verify">
            <ScanLine size={14} /> Check a copy
          </Link>
          {image ? (
            <button type="button" className="btn sm" disabled={image.saving} onClick={image.save}>
              <ImageDown size={14} /> {image.saving ? "Saving…" : "Download image"}
            </button>
          ) : null}
          {share ? (
            <button type="button" className="btn sm pri" onClick={async () => setCopied(await copyText(share))}>
              <Copy size={14} /> {copied ? "Link copied" : "Copy link"}
            </button>
          ) : null}
        </nav>
      </header>
      <main className="ppx-pub-main">{children}</main>
      <footer className="ppx-pub-foot">
        Compliance Passports are built by iMS OS from each organisation’s live records: certificates, insurance, policies, audits and reviews. Nothing is typed in by hand.
      </footer>
    </div>
  );
}

function Gone({ title, message }: { title: string; message: string }) {
  return (
    <Frame>
      <section className="ppx-gone" role="alert">
        <ShieldAlert size={28} aria-hidden="true" />
        <h1>{title}</h1>
        <p>{message}</p>
      </section>
    </Frame>
  );
}

function Skeleton() {
  return (
    <Frame>
      <div className="ppx-skel" aria-busy="true" aria-label="Loading passport">
        <div />
        <div />
      </div>
    </Frame>
  );
}

/* --------------------------------------------------------- request access */

function RequestAccess({ slug, name, onClose }: { slug: string; name: string; onClose: () => void }) {
  const [err, setErr] = useState("");
  const send = useMutation({ mutationFn: (b: Parameters<typeof api.requestPassportAccess>[1]) => api.requestPassportAccess(slug, b) });
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (!v.name?.trim() || !v.email?.trim() || !v.company?.trim()) return setErr("Add your name, work email and organisation");
    setErr("");
    try {
      await send.mutateAsync({ name: v.name.trim(), email: v.email.trim(), company: v.company.trim(), audience: v.audience as PassportAudience, message: v.message?.trim() ?? "" });
    } catch (x) {
      setErr(errMsg(x));
    }
  };
  return (
    <Modal onClose={onClose} label="Request access">
      {send.isSuccess ? (
        <>
          <h2>Request sent</h2>
          <p className="muted">{name} has your request. If they agree, a private link arrives by email.</p>
          <div className="row end">
            <button type="button" className="btn pri" onClick={onClose}>
              Close
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={submit} noValidate>
          <h2>Request the full passport</h2>
          <p className="muted">Some sections, such as insurance cover and recent entries, are shared by private link. Ask {name} for one.</p>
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
          <div className="two">
            <label className="fld">
              <span>Organisation</span>
              <input name="company" autoComplete="organization" />
            </label>
            <label className="fld">
              <span>You are a</span>
              <select name="audience" defaultValue="buyer">
                {AUDIENCES.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="fld">
            <span>Message (optional)</span>
            <textarea name="message" rows={2} maxLength={1000} />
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

/* ------------------------------------------------------------------ pages */

export function PublicPassportPage() {
  const { slug = "" } = useParams();
  const q = useQuery({ queryKey: ["public-passport", slug], queryFn: () => api.getPublicPassport(slug), retry: false });
  const [asking, setAsking] = useState(false);
  useTitle(q.data ? `${q.data.view.identity.name} · Compliance Passport` : null);
  const image = useSaveImage(q.data?.view.identity.name);
  if (q.isLoading) return <Skeleton />;
  if (q.error || !q.data) return <Gone title="This passport isn’t available" message="The organisation may have switched it off, or the address may have changed." />;
  const { view } = q.data;
  return (
    <Frame share={window.location.href} image={image}>
      <PassportView ref={image.node} view={view} onRequestAccess={q.data.requestAccess ? () => setAsking(true) : undefined} />
      {asking ? <RequestAccess slug={slug} name={view.identity.name} onClose={() => setAsking(false)} /> : null}
    </Frame>
  );
}

export function SharedPassportPage() {
  const { token = "" } = useParams();
  const q = useQuery({ queryKey: ["shared-passport", token], queryFn: () => api.getSharedPassport(token), retry: false });
  useTitle(q.data ? `${q.data.view.identity.name} · Compliance Passport` : null);
  const image = useSaveImage(q.data?.view.identity.name);
  if (q.isLoading) return <Skeleton />;
  if (q.error || !q.data) return <Gone title="This link isn’t available" message={errMsg(q.error)} />;
  const { view, share } = q.data;
  return (
    <Frame image={image}>
      <PassportView
        ref={image.node}
        view={view}
        note={
          <>
            <BadgeCheck size={16} aria-hidden="true" /> Shared privately with <b>{share.name}</b> ({share.audience.toLowerCase()}). This link works until {fmtD(share.expiresAt)}.
          </>
        }
      />
    </Frame>
  );
}

/** A copied link, or just the code at its end. */
const tokenFrom = (text: string) => text.trim().replace(/^.*\/passport\/verify\//, "").replace(/[?#].*$/, "");

export function VerifyPassportPage() {
  const { token = "" } = useParams();
  const nav = useNavigate();
  const [paste, setPaste] = useState("");
  const q = useQuery({ queryKey: ["verify-passport", token], queryFn: () => api.verifyPassport(token), enabled: !!token, retry: false });
  useTitle("Check a Compliance Passport");

  const form = (
    <form
      className="ppx-paste"
      onSubmit={(e) => {
        e.preventDefault();
        const t = tokenFrom(paste);
        if (t) nav(`/passport/verify/${t}`);
      }}
    >
      <label className="fld">
        <span>Paste the link or code shown beside the QR code</span>
        <div className="link">
          <input value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="https://…/passport/verify/…" aria-label="Verification link or code" />
          <button className="btn pri" disabled={!tokenFrom(paste)}>
            Check
          </button>
        </div>
      </label>
    </form>
  );

  let result: ReactNode = null;
  if (token && q.isLoading) result = <div className="ppx-skel small" aria-busy="true" />;
  else if (token && (q.error || !q.data)) result = <Verdict tone="bad" title="Couldn’t check this copy" body={errMsg(q.error)} />;
  else if (q.data && !q.data.genuine) result = <Verdict tone="bad" title="Not genuine" body={q.data.message} />;
  else if (q.data && q.data.genuine)
    result = (
      <Verdict tone={q.data.current ? "ok" : "warn"} title={q.data.current ? "Genuine and current" : "Genuine, but out of date"} body={q.data.message}>
        <dl className="ppx-facts">
          <div>
            <dt>Organisation</dt>
            <dd>{q.data.name}</dd>
          </div>
          <div>
            <dt>Passport no.</dt>
            <dd className="mono">{q.data.passportNo}</dd>
          </div>
          <div>
            <dt>Copy made</dt>
            <dd>{fmtD(q.data.issuedAt)}</dd>
          </div>
          {q.data.ratingThen || q.data.ratingNow ? (
            <div>
              <dt>Relyable rating</dt>
              <dd>
                {ratingText(q.data.ratingThen)} then, {ratingText(q.data.ratingNow)} now
              </dd>
            </div>
          ) : null}
        </dl>
        {q.data.slug ? (
          <Link className="btn pri" to={`/passport/${q.data.slug}`}>
            See the live passport
          </Link>
        ) : null}
      </Verdict>
    );

  return (
    <Frame>
      <section className="ppx-check">
        <h1>Check a Compliance Passport</h1>
        <p className="muted">Saved passport images carry a QR code. Scan it, or paste its link here, to confirm the copy came from iMS OS and whether it still matches the live passport.</p>
        {result}
        {form}
      </section>
    </Frame>
  );
}

function Verdict({ tone, title, body, children }: { tone: "ok" | "warn" | "bad"; title: string; body: string; children?: ReactNode }) {
  const Icon = tone === "ok" ? ShieldCheck : tone === "warn" ? CircleAlert : ShieldAlert;
  return (
    <div className={`ppx-verdict ${tone}`} role="status">
      <span className="ppx-verdict-ic">
        <Icon size={30} aria-hidden="true" />
      </span>
      <div>
        <h2>{title}</h2>
        <p>{body}</p>
        {children}
      </div>
    </div>
  );
}
