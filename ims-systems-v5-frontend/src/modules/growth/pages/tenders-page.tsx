import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { TenderImportDialog } from "@/modules/tender/components/tender-import-dialog";
import { Failed, Ge, Loading, PageHead, RingSvg } from "../components/engine-ui";
import { engineKeys, useBids, useGrowthInbox, useReview } from "../hooks/use-engine";
import { copyText } from "../lib/engine-ui";
import { GrowthSetupBanner } from "./growth-setup-page";
import { useGrowthCan } from "../hooks/use-growth-can";
import { fmtD, gbp, plural } from "../lib/engine-format";
import type { BidSummary } from "../engine-types";

/** Verdict label with its theme tint (background, text). */
const VERDICT: Record<BidSummary["verdict"], [string, string, string]> = {
  bid: ["Bid · strong fit", "var(--ok-bg)", "var(--ok-fg)"],
  review: ["Review before bidding", "var(--warn-bg)", "var(--warn-fg)"],
  "no-bid-risk": ["Risk: a mandatory requirement fails", "var(--bad-bg)", "var(--bad-fg)"],
};
const REQ_STATE = { comply: ["done", "✓"], partial: ["need", "!"], no: ["need", "✗"], unassessed: ["work", "?"] } as const;

/** The organisation's address for forwarding tender packs (only when inbound email is on). */
function InboxAddress() {
  const q = useGrowthInbox();
  const [copied, setCopied] = useState(false);
  if (!q.data?.enabled) return null;
  const address = q.data.address;
  return (
    <p className="inbox-addr muted">
      Or forward a tender pack by email to <code>{address}</code>
      <button
        type="button"
        className="lnk"
        onClick={async () => {
          await copyText(address);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
      <span>ALICE reads the attachment and starts the draft.</span>
    </p>
  );
}

function BidDetail({ id }: { id: string }) {
  const r = useReview(id);
  if (r.isLoading) return <Loading />;
  if (r.error || !r.data) return <Failed error={r.error} />;
  const { bid, model, coverage } = r.data;
  const p = model.progress;
  const pct = p.total ? Math.round((p.approved / p.total) * 100) : 0;
  const failing = bid.requirements.filter((x) => x.level === "mandatory" && x.status === "no").length;
  const verdict = failing ? "no-bid-risk" : p.needsYou || bid.requirements.some((x) => x.status === "unassessed") ? "review" : "bid";
  return (
    <>
      <PageHead
        title={bid.buyer}
        sub={[bid.title, bid.contractValue ? gbp(bid.contractValue) : null, bid.due ? `due ${fmtD(bid.due)}` : null].filter(Boolean).join(" · ")}
      >
        <div className="row">
          {bid.portalUrl ? (
            <a className="btn" href={bid.portalUrl} target="_blank" rel="noreferrer">
              Open the buyer’s portal
            </a>
          ) : null}
          <Link className="btn" to={`/tender?q=${bid.id}`}>
            Open in the bid workspace
          </Link>
        </div>
      </PageHead>
      <div className="bidgrid">
        <section className="card">
          <h2>Requirements, matched to your evidence</h2>
          {bid.requirements.length ? (
            bid.requirements.map((q) => {
              const [cls, mark] = REQ_STATE[q.status];
              return (
                <div key={q.ref} className={`req ${cls}`}>
                  <span className="st">{mark}</span>
                  <div>
                    <p>{q.text}</p>
                    <small>
                      {q.level === "mandatory" ? "Mandatory" : "Desirable"}
                      {q.note ? ` · ${q.note}` : ""}
                    </small>
                    {q.evidence.length ? (
                      <div className="srcs">
                        {q.evidence.slice(0, 3).map((e) => (
                          <span key={`${e.kind}-${e.id}`} className="src">
                            {e.label ?? e.kind}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })
          ) : (
            <p className="muted">No requirements were picked out of this pack. Add them in the bid workspace to check them against your evidence.</p>
          )}
          <p className="citeline">
            {coverage.claims
              ? `${coverage.cited} of ${coverage.claims} claims link to a live record (${coverage.pct}%) · ${plural(coverage.sources, "source")}`
              : "Every answer links each claim to the record behind it."}
          </p>
        </section>
        <aside className="card">
          <div className="bigring">
            <RingSvg pct={pct} size={200} stroke={16} color="var(--alice)" />
            <div className="c">
              <div>
                <b>{pct}%</b>
                <span>approved</span>
              </div>
            </div>
          </div>
          <div className="verdict">
            <span className="v on" style={{ background: VERDICT[verdict][1], color: VERDICT[verdict][2] }}>
              {VERDICT[verdict][0]}
            </span>
          </div>
          <div className="kv">
            <span>Answers approved</span>
            <b>
              {p.approved} of {p.total}
            </b>
            <span>Need you</span>
            <b>{p.needsYou || "—"}</b>
            <span>Requirements met</span>
            <b>
              {bid.requirements.filter((x) => x.status === "comply").length} of {bid.requirements.length}
            </b>
            <span>Words</span>
            <b>{p.words.toLocaleString()}</b>
            {model.daysLeft !== null ? (
              <>
                <span>Days left</span>
                <b>{model.daysLeft}</b>
              </>
            ) : null}
          </div>
          {model.signoff?.valid ? (
            <p className="tiny">Signed off by {model.signoff.by} · ready to export</p>
          ) : null}
          <Link className="btn al" style={{ display: "flex", width: "100%" }} to={`/growth/review/${bid.id}`}>
            Review the full bid
          </Link>
        </aside>
      </div>
    </>
  );
}

export function TendersPage() {
  const bids = useBids();
  const can = useGrowthCan();
  const [params, setParams] = useSearchParams();
  const [importing, setImporting] = useState(false);
  const client = useQueryClient();
  const list = bids.data ?? [];
  const id = params.get("id") ?? list.find((b) => !b.outcome && b.status !== "submitted")?.id ?? list[0]?.id;

  if (bids.isLoading) return <Ge><Loading /></Ge>;
  if (bids.error) return <Ge><Failed error={bids.error} /></Ge>;

  return (
    <Ge>
      <GrowthSetupBanner need={["proofLinks"]} />
      {!list.length ? (
        <PageHead title="Tenders" sub="Invitations to tender you’re bidding for, checked against your evidence">
          <div className="row">
            <Link className="btn" to="/tender">
              Tender Autopilot
            </Link>
            {can("tender:create") ? (
              <button type="button" className="btn al" onClick={() => setImporting(true)}>
                Add a tender pack
              </button>
            ) : null}
          </div>
        </PageHead>
      ) : null}
      {list.length ? (
        <>
          <div className="chips" role="tablist" aria-label="Bids">
            {list.map((b) => (
              <button key={b.id} type="button" role="tab" aria-selected={b.id === id} className={`chip ${b.id === id ? "on" : ""}`} onClick={() => setParams({ id: b.id })}>
                {b.buyer}
                {b.outcome ? ` · ${b.outcome.result}` : b.signedOff ? " · signed off" : ` · ${b.progress.approved}/${b.progress.total}`}
              </button>
            ))}
            {can("tender:create") ? (
              <button type="button" className="chip" onClick={() => setImporting(true)}>
                + Add a tender pack
              </button>
            ) : null}
            <Link className="chip" style={{ marginLeft: "auto", textDecoration: "none" }} to="/tender">
              Tender Autopilot
            </Link>
          </div>
          {can("tender:create") ? <InboxAddress /> : null}
          {id ? <BidDetail id={id} /> : null}
        </>
      ) : (
        <section className="card">
          <p className="muted">
            No tenders yet. Add a tender pack and ALICE will draft the answers from your evidence, or find tenders you qualify for in{" "}
            <Link to="/growth/opportunities">Opportunities</Link>.
          </p>
          {can("tender:create") ? <InboxAddress /> : null}
        </section>
      )}
      <TenderImportDialog kind="tender" open={importing} onOpenChange={setImporting} onCreated={(newId) => {
          // The dialog refreshes Tender data; Growth lists the bid too.
          void client.invalidateQueries({ queryKey: engineKeys.all });
          setParams({ id: newId });
        }}
      />
    </Ge>
  );
}
