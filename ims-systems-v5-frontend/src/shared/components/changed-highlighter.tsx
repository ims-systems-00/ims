import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { applyHighlights, parseChanged } from "@/shared/lib/highlight";
import { playRaise, type RaiseKind } from "@/shared/celebrate/raise";
import { risenKeys } from "@/shared/hooks/use-sheet-action";

/** `?raised=risk:<id>` (N3): the record that was just raised elsewhere. */
function parseRaised(value: string | null): { kind: RaiseKind; id: string } | null {
  const match = /^(risk|incident):([A-Za-z0-9_-]+)$/.exec(value ?? "");
  return match ? { kind: match[1] as RaiseKind, id: match[2]! } : null;
}

/** How long to wait for the page's tiles to render. */
const WAIT_MS = 5_000;

/**
 * Mounted once in the shell. When a page opens with `?changed=…` (an action
 * just moved its numbers, N2), outline the tiles that moved, then drop the
 * parameter so a reload or a shared link does not replay it.
 */
export function ChangedHighlighter() {
  const [searchParams, setSearchParams] = useSearchParams();
  const changed = searchParams.get("changed");
  const raisedParam = searchParams.get("raised");

  useEffect(() => {
    const deltas = parseChanged(changed);
    const raised = parseRaised(raisedParam);
    if (!deltas.length) return;
    let done = false;
    const strip = () =>
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("changed");
          next.delete("raised");
          return next;
        },
        { replace: true }
      );
    const tryApply = () => {
      if (done) return;
      if (applyHighlights(document, deltas) > 0) {
        done = true;
        observer.disconnect();
        if (raised) void playRaise(document.body, raised.kind, raised.id, risenKeys(deltas));
        strip();
      }
    };
    const observer = new MutationObserver(tryApply);
    observer.observe(document.body, { childList: true, subtree: true });
    tryApply();
    const giveUp = setTimeout(() => {
      if (done) return;
      done = true;
      observer.disconnect();
      strip();
    }, WAIT_MS);
    return () => {
      done = true;
      observer.disconnect();
      clearTimeout(giveUp);
    };
  }, [changed, raisedParam, setSearchParams]);

  return null;
}
