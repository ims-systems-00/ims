import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import {
  lineHref,
  STATUS_TEXT,
  useNavSummaryQuery,
  type NavStatus,
} from "@/modules/nav-summary";
import { cn } from "@/shared/lib/utils";

const OPEN_DELAY_MS = 220;
const CLOSE_DELAY_MS = 160;
const CARD_WIDTH = 320;
const GAP = 14;
const MARGIN = 12;

type Open = { id: string; label: string; anchor: HTMLElement };

function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

/**
 * What a sidebar number is made of. One card for the whole sidebar: it listens
 * on the sidebar root for items marked `data-nav-card`, so hovering never
 * re-renders the sidebar. Opens on hover or keyboard focus; the right arrow
 * moves into the card, up/down move between lines, left or Escape go back.
 */
export function SidebarNavCard({
  rootRef,
  statuses,
}: {
  rootRef: RefObject<HTMLElement | null>;
  statuses: Record<string, NavStatus>;
}) {
  const [open, setOpen] = useState<Open | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const timers = useRef<{ open?: number; close?: number }>({});
  /** After Escape returns focus to the item, don't reopen on that focus. */
  const quietUntil = useRef(0);
  const updatedAt = useNavSummaryQuery().dataUpdatedAt;

  const cancel = () => {
    window.clearTimeout(timers.current.open);
    window.clearTimeout(timers.current.close);
  };
  const close = useCallback(() => {
    cancel();
    setOpen(null);
    setPos(null);
  }, []);
  const closeSoon = useCallback(() => {
    window.clearTimeout(timers.current.open);
    window.clearTimeout(timers.current.close);
    timers.current.close = window.setTimeout(close, CLOSE_DELAY_MS);
  }, [close]);
  const back = useCallback(() => {
    const anchor = open?.anchor;
    quietUntil.current = Date.now() + 400;
    close();
    anchor?.focus();
  }, [open, close]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const itemOf = (target: EventTarget | null) =>
      target instanceof Element
        ? target.closest<HTMLElement>("[data-nav-card]")
        : null;
    const show = (anchor: HTMLElement) => {
      // An open flyout already lists the group.
      if (anchor.getAttribute("aria-expanded") === "true" && anchor.closest("[data-collapsed='true']")) return;
      setOpen({
        id: anchor.dataset.navCard!,
        label: anchor.dataset.navCardLabel ?? "",
        anchor,
      });
    };
    const onOver = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const anchor = itemOf(event.target);
      window.clearTimeout(timers.current.open);
      if (!anchor) return closeSoon();
      window.clearTimeout(timers.current.close);
      timers.current.open = window.setTimeout(() => show(anchor), OPEN_DELAY_MS);
    };
    const onFocus = (event: FocusEvent) => {
      const anchor = itemOf(event.target);
      if (!anchor || Date.now() < quietUntil.current) return;
      // Keyboard focus only: a click also focuses, and then navigates.
      if (!anchor.matches(":focus-visible")) return;
      cancel();
      show(anchor);
    };
    const onBlur = (event: FocusEvent) => {
      const next = event.relatedTarget as Node | null;
      if (next && cardRef.current?.contains(next)) return;
      if (!itemOf(next)) closeSoon();
    };
    const onKey = (event: KeyboardEvent) => {
      if (!itemOf(event.target)) return;
      if (event.key === "Escape") {
        quietUntil.current = Date.now() + 400;
        close();
      } else if (event.key === "ArrowRight") {
        const first = cardRef.current?.querySelector<HTMLElement>("a");
        if (first) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    const onLeave = () => closeSoon();
    root.addEventListener("pointerover", onOver);
    root.addEventListener("pointerleave", onLeave);
    root.addEventListener("focusin", onFocus);
    root.addEventListener("focusout", onBlur);
    root.addEventListener("keydown", onKey);
    // Captured: scroll does not bubble. A click navigates or opens a group.
    root.addEventListener("scroll", close, true);
    root.addEventListener("click", close, true);
    return () => {
      cancel();
      root.removeEventListener("pointerover", onOver);
      root.removeEventListener("pointerleave", onLeave);
      root.removeEventListener("focusin", onFocus);
      root.removeEventListener("focusout", onBlur);
      root.removeEventListener("keydown", onKey);
      root.removeEventListener("scroll", close, true);
      root.removeEventListener("click", close, true);
    };
  }, [rootRef, close, closeSoon]);

  const status = open ? statuses[open.id] : undefined;
  const hasLines = Boolean(status?.lines?.length);

  // Place beside the item once the card has its real height.
  useEffect(() => {
    if (!open || !hasLines) return;
    if (!open.anchor.isConnected) return close();
    const card = cardRef.current;
    const rect = open.anchor.getBoundingClientRect();
    const height = card?.offsetHeight ?? 220;
    const width = Math.min(CARD_WIDTH, window.innerWidth - MARGIN * 2);
    let left = rect.right + GAP;
    if (left + width > window.innerWidth - MARGIN) left = Math.max(MARGIN, rect.left - width - GAP);
    const top = Math.max(
      MARGIN,
      Math.min(rect.top - 8, window.innerHeight - height - MARGIN)
    );
    setPos({ top, left });
  }, [open, hasLines, status, close]);

  if (!open || !status || !hasLines) return null;

  const tone = status.status ?? "ok";
  const onCardKey = (event: ReactKeyboardEvent) => {
    const links = [...(cardRef.current?.querySelectorAll<HTMLElement>("a") ?? [])];
    const index = links.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      links[(index + step + links.length) % links.length]?.focus();
    } else if (event.key === "ArrowLeft" || event.key === "Escape") {
      event.preventDefault();
      back();
    }
  };

  return createPortal(
    <div
      ref={cardRef}
      role="dialog"
      aria-label={`${open.label}: details`}
      className={cn("ims-sb-card", pos && "is-on")}
      style={pos ?? { top: -9999, left: -9999 }}
      onPointerEnter={cancel}
      onPointerLeave={closeSoon}
      onKeyDown={onCardKey}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (!next || (!cardRef.current?.contains(next) && next !== open.anchor)) closeSoon();
      }}
    >
      <div className="ims-sb-card-head">
        <span className="ims-sb-card-title">{open.label}</span>
        <span className={cn("ims-sb-card-status", `is-${tone}`)}>{STATUS_TEXT[tone]}</span>
      </div>
      <ul className="ims-sb-card-lines">
        {status.lines!.map((line) => {
          const href = lineHref(open.id, line.key);
          const body = (
            <>
              <span className={cn("ims-sb-card-count", `is-${line.tone}`)}>{line.count}</span>
              <span className="ims-sb-card-label">{line.label}</span>
              {href ? <ArrowRight className="ims-sb-card-go size-3.5" aria-hidden /> : null}
            </>
          );
          return (
            <li key={line.key}>
              {href ? (
                <Link
                  to={href}
                  className="ims-sb-card-line"
                  aria-label={`${line.count} ${line.label}`}
                  onClick={close}
                >
                  {body}
                </Link>
              ) : (
                <span className="ims-sb-card-line">{body}</span>
              )}
            </li>
          );
        })}
      </ul>
      {updatedAt ? (
        <p className="ims-sb-card-foot">Updated {ago(updatedAt, Date.now())}</p>
      ) : null}
    </div>,
    document.body
  );
}
