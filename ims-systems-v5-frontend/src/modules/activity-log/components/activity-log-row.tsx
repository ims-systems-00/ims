import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { useUserQuery } from "@/modules/users/hooks/use-users";
import { useFunctionalUnitQuery } from "@/modules/functional-units/hooks/use-functional-units";
import { initials, isAutomatic, moduleMeta, recordHref, SOURCE_LABELS, timeLabel } from "../lib/format";
import { describeValue, fieldLabel, formatWhen, timeAgo } from "../lib/field-format";
import type { ActivityEntry } from "../types";

function UserName({ id }: { id: string }) {
  const query = useUserQuery(id);
  if (query.isLoading) return <span className="text-muted-foreground">…</span>;
  return <>{query.data?.user.name ?? "A former user"}</>;
}

function UnitName({ id }: { id: string }) {
  const query = useFunctionalUnitQuery(id);
  if (query.isLoading) return <span className="text-muted-foreground">…</span>;
  return <>{query.data?.name ?? "A removed business unit"}</>;
}

/** A recorded value in words: names for people, dates and durations people can read. */
function ChangeValue({ field, value }: { field: string; value: string | null }) {
  const v = describeValue(field, value);
  if (v.kind === "empty") return <span className="text-muted-foreground">Not set</span>;
  if (v.kind === "user") return <UserName id={v.id} />;
  if (v.kind === "unit") return <UnitName id={v.id} />;
  return <>{v.text}</>;
}

type ActivityLogRowProps = {
  entry: ActivityEntry;
  duplicate?: boolean;
  fresh?: boolean;
};

/** One entry: time, who, the sentence; expands to the changes and the chain link. */
export function ActivityLogRow({ entry, duplicate = false, fresh = false }: ActivityLogRowProps) {
  const [open, setOpen] = useState(false);
  const meta = moduleMeta(entry.module);
  const href = recordHref(entry);
  const detailsId = `activity-${entry.seq}-details`;

  return (
    <li className={cn("border-b border-border-subtle last:border-b-0", fresh ? "ims-al-new" : null)}>
      <button
        type="button"
        className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-surface-muted/60 focus-visible:outline-2"
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="w-12 shrink-0 pt-0.5 text-xs tabular-nums text-muted-foreground">{timeLabel(entry.at)}</span>
        <span
          aria-hidden
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-full text-[0.6875rem] font-semibold",
            isAutomatic(entry) ? "bg-surface-muted text-muted-foreground" : "bg-info/10 text-info"
          )}
        >
          {initials(entry)}
        </span>
        <span className="min-w-0 flex-1 space-y-1">
          <span className="block text-sm text-foreground">{entry.text}</span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: meta.color }} />
              {meta.label}
            </span>
            <span>{SOURCE_LABELS[entry.source] ?? entry.source}</span>
            {entry.changes.length ? (
              <span>
                {entry.changes.length} field{entry.changes.length === 1 ? "" : "s"} changed
              </span>
            ) : null}
            {duplicate ? <span className="text-warning-foreground">Saved twice within 30 s</span> : null}
            {entry.backfilled ? <span>From earlier history</span> : null}
          </span>
        </span>
        <span className="shrink-0 pt-0.5 text-xs tabular-nums text-muted-foreground">#{entry.seq}</span>
        <ChevronDown
          aria-hidden
          className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform", open ? "rotate-180" : null)}
        />
      </button>
      {open ? (
        <div id={detailsId} className="space-y-3 bg-surface-muted/40 px-4 pb-4 pt-1 pl-[6.25rem] text-sm">
          {entry.changes.length ? (
            <table className="w-full max-w-2xl text-left text-xs">
              <caption className="sr-only">What changed</caption>
              <thead className="text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1 pr-3 font-medium">What changed</th>
                  <th scope="col" className="py-1 pr-3 font-medium">Before</th>
                  <th scope="col" className="py-1 font-medium">After</th>
                </tr>
              </thead>
              <tbody>
                {entry.changes.map((c) => (
                  <tr key={c.field} className="border-t border-border-subtle align-top">
                    <td className="py-1.5 pr-3 font-medium">{fieldLabel(c.field)}</td>
                    <td className="py-1.5 pr-3 text-muted-foreground break-words">
                      <ChangeValue field={c.field} value={c.from} />
                    </td>
                    <td className="py-1.5 break-words">
                      <ChangeValue field={c.field} value={c.to} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          <dl className="grid max-w-2xl grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">When</dt>
            <dd>
              {formatWhen(entry.at)}{" "}
              <span className="text-muted-foreground">({timeAgo(entry.at)})</span>
            </dd>
            <dt className="text-muted-foreground">Done by</dt>
            <dd>
              {entry.source === "alice"
                ? "ALICE"
                : entry.actor?.name ?? "The system, automatically"}
              {entry.source === "web" ? null : (
                <span className="text-muted-foreground"> · {SOURCE_LABELS[entry.source] ?? entry.source}</span>
              )}
            </dd>
            {entry.record ? (
              <>
                <dt className="text-muted-foreground">Record</dt>
                <dd>
                  {href ? (
                    <Link to={href} className="text-info underline-offset-2 hover:underline">
                      {[entry.record.ref, entry.record.title].filter(Boolean).join(" ") || "Open record"}
                    </Link>
                  ) : (
                    [entry.record.ref, entry.record.title].filter(Boolean).join(" ") || "—"
                  )}
                </dd>
              </>
            ) : null}
            <dt className="text-muted-foreground">Tamper-proof</dt>
            <dd>
              Entry #{entry.seq} in your organisation&apos;s sealed log. It can&apos;t be
              edited or removed without the log showing it.
              <details className="mt-1">
                <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                  Technical proof for auditors
                </summary>
                <dl className="mt-1 grid grid-cols-[6rem_1fr] gap-x-2 gap-y-0.5 text-muted-foreground">
                  <dt>Fingerprint</dt>
                  <dd className="break-all font-mono">{entry.hash}</dd>
                  <dt>Follows</dt>
                  <dd className="break-all font-mono">
                    {entry.seq === 1 ? "Start of the log" : `#${entry.seq - 1} · ${entry.prevHash}`}
                  </dd>
                </dl>
              </details>
            </dd>
          </dl>
        </div>
      ) : null}
    </li>
  );
}
