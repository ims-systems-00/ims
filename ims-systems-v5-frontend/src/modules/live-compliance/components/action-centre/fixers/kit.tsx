/**
 * Shared building blocks for Action Centre guided fixes: a compact step
 * indicator, a "what iMS already knows" summary, a suggested date with its
 * reason, and the footer that saves.
 */
import type { ReactNode } from "react";
import { Check, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { cn } from "@/shared/lib/utils";
import type { TopIssue } from "../../../types";

export type FixerProps = {
  issue: TopIssue;
  /** The fix was saved; `done` says what was done ("Refresher booked for 3 Dec"). */
  onDone: (done: string) => void;
  /** Finish it in the module instead (guided handoff). */
  onHandoff: () => void;
};

/** "1 Check · 2 Confirm" with the current step highlighted. */
export function FixSteps({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex items-center gap-2 text-[0.6875rem]" aria-label="Steps">
      {steps.map((step, i) => {
        const state = i < current ? "done" : i === current ? "current" : "next";
        return (
          <li key={step} className="flex items-center gap-2" aria-current={state === "current" ? "step" : undefined}>
            <span
              className={cn(
                "grid size-4 place-items-center rounded-full text-[0.625rem] font-semibold",
                state === "done" && "bg-success text-success-foreground",
                state === "current" && "bg-primary text-primary-foreground",
                state === "next" && "bg-muted text-muted-foreground"
              )}
            >
              {state === "done" ? <Check className="size-2.5" aria-hidden /> : i + 1}
            </span>
            <span className={cn(state === "current" ? "font-medium text-foreground" : "text-muted-foreground")}>
              {step}
            </span>
            {i < steps.length - 1 ? <span aria-hidden className="h-px w-4 bg-border" /> : null}
          </li>
        );
      })}
    </ol>
  );
}

/** What iMS already filled in for the user. */
export function Prefilled({ rows }: { rows: Array<[string, ReactNode]> }) {
  const shown = rows.filter(([, value]) => value !== null && value !== undefined && value !== "");
  if (!shown.length) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg border border-border-subtle bg-muted/30 px-3 py-2.5 text-xs">
      {shown.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** iMS's suggestion, shown as a hint: why this was chosen. */
export function Suggestion({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <Sparkles className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

export function DateField({
  id,
  label,
  value,
  onChange,
  min,
  max,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  hint?: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="ims-text-label block">
        {label}
      </label>
      <Input
        id={id}
        type="date"
        value={value}
        min={min}
        max={max}
        onChange={(e) => onChange(e.target.value)}
        className="w-44"
      />
      {hint ? <Suggestion>{hint}</Suggestion> : null}
    </div>
  );
}

export function FixFooter({
  busy,
  label,
  onSubmit,
  disabled,
  secondary,
}: {
  busy: boolean;
  label: string;
  onSubmit: () => void;
  disabled?: boolean;
  secondary?: ReactNode;
}) {
  return (
    <div className="acx-fix-foot flex flex-wrap items-center justify-between gap-2">
      <div>{secondary}</div>
      <Button type="button" onClick={onSubmit} disabled={busy || disabled}>
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
        {busy ? "Saving…" : label}
      </Button>
    </div>
  );
}

/** Secondary "do it in the module" link for fixers. */
export function HandoffLink({ onHandoff, label = "Open the full record instead" }: { onHandoff: () => void; label?: string }) {
  return (
    <Button type="button" variant="link" size="sm" className="h-auto px-0 text-xs" onClick={onHandoff}>
      {label}
    </Button>
  );
}

/** Choice between two or three options, as large radio cards. */
export function ChoiceCards<T extends string>({
  name,
  value,
  onChange,
  options,
}: {
  name: string;
  value: T | null;
  onChange: (value: T) => void;
  options: Array<{ value: T; title: string; text?: string }>;
}) {
  return (
    <div role="radiogroup" aria-label={name} className="grid gap-2 sm:grid-cols-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-lg border px-3 py-2.5 text-left transition-colors",
            value === o.value
              ? "border-primary bg-primary/5 ring-1 ring-primary"
              : "border-border-subtle hover:bg-muted/40"
          )}
        >
          <span className="block text-sm font-medium text-foreground">{o.title}</span>
          {o.text ? <span className="mt-0.5 block text-xs text-muted-foreground">{o.text}</span> : null}
        </button>
      ))}
    </div>
  );
}
