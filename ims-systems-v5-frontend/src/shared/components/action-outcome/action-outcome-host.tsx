import { useEffect, useRef, type CSSProperties } from "react";
import {
  ArrowBigUpDash,
  BellRing,
  ClipboardPlus,
  Search,
  Siren,
  Trash2,
} from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { confetti } from "@/shared/celebrate/effects";
import { playSound, type CelebrateSound } from "@/shared/celebrate/sounds";
import { cn } from "@/shared/lib/utils";
import {
  useOutcomeQueue,
  type OutcomeFact,
  type OutcomeTone,
} from "./outcome-store";
import "./action-outcome.css";

/** Long enough to read three or four lines; hovering the card pauses it. */
const BASE_MS = 6500;
const PER_POINT_MS = 900;
/** Radix fades the dialog out before the page behind it should react. */
const AFTER_CLOSE_MS = 200;

const SOUNDS: Record<OutcomeTone, CelebrateSound[]> = {
  success: ["chime"],
  raise: ["whoosh", "pip"],
  alert: ["whoosh", "pip"],
  escalate: ["stamp"],
  notify: ["pip"],
  progress: ["pip"],
  remove: ["whoosh"],
};

function HeroIcon({ tone }: { tone: OutcomeTone }) {
  if (tone === "success") {
    return (
      <svg viewBox="0 0 52 52" className="ao-check" aria-hidden>
        <path d="M14 27.5l8 8 16-18" />
      </svg>
    );
  }
  const Icon = {
    raise: ClipboardPlus,
    alert: Siren,
    escalate: ArrowBigUpDash,
    notify: BellRing,
    progress: Search,
    remove: Trash2,
  }[tone];
  return <Icon className="ao-icon" aria-hidden strokeWidth={2.2} />;
}

function Fact({ fact, index }: { fact: OutcomeFact; index: number }) {
  return (
    <li
      className={cn("ao-fact", fact.tone ? `ao-fact-${fact.tone}` : undefined)}
      style={{ "--ao-d": `${520 + index * 110}ms` } as CSSProperties}
    >
      <span className="ao-fact-label">{fact.label}</span>{" "}
      <span className="ao-fact-values">
        {fact.from !== undefined ? (
          <>
            <span className="ao-fact-from">{fact.from}</span>{" "}
            <span aria-hidden className="ao-fact-arrow">
              →
            </span>
            <span className="sr-only">to</span>{" "}
          </>
        ) : null}
        <span className="ao-fact-to">{fact.to}</span>
      </span>
    </li>
  );
}

/**
 * Mount once (AppProviders). After a major action (risk mitigated, incident
 * reported, task completed…) it pops a card that plays a short animation and
 * says, line by line, what the action actually did. Closes itself after a few
 * seconds; hovering pauses the countdown.
 */
export function ActionOutcomeHost() {
  const current = useOutcomeQueue((state) => state.queue[0]);
  const dismiss = useOutcomeQueue((state) => state.dismiss);
  const mount = useOutcomeQueue((state) => state.mount);
  const addons = useOutcomeQueue((state) => state.addons);
  const closing = useRef<number | null>(null);

  useEffect(() => mount(), [mount]);

  useEffect(() => {
    if (!current) return;
    if (current.confetti) confetti(2200);
    const sounds = SOUNDS[current.tone];
    sounds.forEach((sound, i) => {
      if (i === 0) playSound(sound);
      else window.setTimeout(() => playSound(sound), 260 * i);
    });
  }, [current]);

  function close() {
    if (!current || closing.current === current.key) return;
    closing.current = current.key;
    const after = current.onClosed;
    dismiss();
    if (after) window.setTimeout(after, AFTER_CLOSE_MS);
  }

  const duration = current
    ? BASE_MS + PER_POINT_MS * current.points.length
    : BASE_MS;

  return (
    <Dialog
      open={Boolean(current)}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {current ? (
        <DialogContent
          key={current.key}
          showClose={false}
          className={cn(
            "ao-card z-[65] max-w-[440px] gap-0 overflow-hidden rounded-xl p-0",
            `ao-tone-${current.tone}`
          )}
          data-testid="action-outcome"
        >
          <div className="ao-head">
            <div className="ao-hero" aria-hidden>
              <span className="ao-ripple" />
              <span className="ao-ripple ao-ripple-2" />
              <span className="ao-sparks">
                {Array.from({ length: 12 }, (_, i) => (
                  <span key={i} style={{ "--ao-i": i } as CSSProperties} />
                ))}
              </span>
              <span className="ao-badge">
                <HeroIcon tone={current.tone} />
              </span>
            </div>
            {current.eyebrow ? (
              <p className="ao-eyebrow">{current.eyebrow}</p>
            ) : null}
            <DialogTitle className="ao-title">{current.title}</DialogTitle>
            {current.subtitle ? (
              <DialogDescription className="ao-subtitle">
                {current.subtitle}
              </DialogDescription>
            ) : (
              <DialogDescription className="sr-only">
                What this action did
              </DialogDescription>
            )}
          </div>

          <div className="ao-body">
            {current.points.length ? (
              <>
                <p className="ao-section">What happened</p>
                <ul className="ao-points">
                  {current.points.map((point, i) => (
                    <li
                      key={point}
                      className="ao-point"
                      style={{ "--ao-d": `${320 + i * 110}ms` } as CSSProperties}
                    >
                      <span className="ao-dot" aria-hidden>
                        <svg viewBox="0 0 16 16">
                          <path d="M4 8.5l2.6 2.6L12 5.5" />
                        </svg>
                      </span>
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}

            {current.facts?.length ? (
              <ul className="ao-facts" aria-label="Numbers that changed">
                {current.facts.map((fact, i) => (
                  <Fact key={fact.label} fact={fact} index={i} />
                ))}
              </ul>
            ) : null}

            {addons.map((Addon, i) => (
              <Addon key={i} outcomeKey={current.key} />
            ))}
          </div>

          <div className="ao-foot">
            {current.onSeeChanges ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  const go = current.onSeeChanges;
                  close();
                  go?.();
                }}
              >
                See what changed
              </Button>
            ) : null}
            <Button type="button" onClick={close} autoFocus>
              Done
            </Button>
          </div>

          <div className="ao-timer" aria-hidden>
            <span
              style={{ animationDuration: `${duration}ms` }}
              onAnimationEnd={close}
            />
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
