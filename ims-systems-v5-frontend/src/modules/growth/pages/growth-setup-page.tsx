import { useState } from "react";
import { Link } from "react-router-dom";
import { Failed, Ge, Loading, PageHead } from "../components/engine-ui";
import { useGrowthSetup } from "../hooks/use-engine";
import { useGrowthCan } from "../hooks/use-growth-can";
import { copyText } from "../lib/engine-ui";

/** Needed for Growth to work at all; the rest are optional extras. */
const CORE = ["files", "proofLinks"];

/** Checklist for admins: what Growth uses on this server and how to switch each part on. */
export function GrowthSetupPage() {
  const q = useGrowthSetup();
  const can = useGrowthCan();
  const [copied, setCopied] = useState<string | null>(null);

  if (q.isLoading) return <Ge><Loading /></Ge>;
  if (q.error || !q.data) return <Ge><Failed error={q.error} /></Ge>;
  const s = q.data;
  const show = s.canManage || can("growth:manage");
  const groups = [
    ["Needed", s.items.filter((i) => CORE.includes(i.key))],
    ["Optional", s.items.filter((i) => !CORE.includes(i.key))],
  ] as const;

  return (
    <Ge>
      <PageHead
        title="Growth setup"
        sub="What Growth uses on this server. Anything not set up stays hidden from your team, so nobody sees a button that doesn’t work."
      />
      {!show ? (
        <section className="card">
          <p className="muted">Only Super Admins can see the setup. Ask one of them if something in Growth is missing.</p>
        </section>
      ) : (
        groups.map(([title, items]) => (
          <section className="card" key={title}>
            <h2>{title}</h2>
            <div className="setup-list">
              {items.map((i) => (
                <div className="setup-item" key={i.key}>
                  <span className={`ic ${i.ok ? "ok" : "no"}`} aria-label={i.ok ? "On" : "Not set up"}>
                    {i.ok ? "✓" : "!"}
                  </span>
                  <div>
                    <b>{i.label}</b>
                    <span className="muted"> · {i.ok ? "On" : "Not set up"}</span>
                    <p className="muted" style={{ margin: "4px 0 0" }}>
                      {i.detail}
                    </p>
                    {i.webhookUrl ? (
                      <>
                        <code>{i.webhookUrl}</code>
                        <button
                          type="button"
                          className="lnk"
                          onClick={async () => {
                            await copyText(i.webhookUrl!);
                            setCopied(i.key);
                            setTimeout(() => setCopied(null), 1500);
                          }}
                        >
                          {copied === i.key ? "Copied" : "Copy webhook URL"}
                        </button>
                        <p className="tiny">Keep this URL private: anyone with it can send packs to your bids.</p>
                      </>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))
      )}
    </Ge>
  );
}

/** Tells admins when something Growth needs is not set up. Nobody else sees it. */
export function GrowthSetupBanner({ need = CORE }: { need?: string[] }) {
  const q = useGrowthSetup();
  const s = q.data;
  if (!s?.canManage) return null;
  const missing = s.items.filter((i) => need.includes(i.key) && !i.ok);
  if (!missing.length) return null;
  return (
    <div className="setup-banner" role="status">
      <span>
        {missing.map((m) => m.label).join(" and ")} {missing.length === 1 ? "is" : "are"} not set up on this server, so your team can’t use{" "}
        {missing.length === 1 ? "it" : "them"} yet.
      </span>
      <Link className="btn sm" to="/growth/setup">
        See what’s needed
      </Link>
    </div>
  );
}
