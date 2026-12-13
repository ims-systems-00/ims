import { useEffect } from "react";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { confetti } from "../effects";
import { useMilestoneQueue } from "../milestone-store";
import { playSound } from "../sounds";
import "../celebrate.css";

const AUTO_CLOSE_MS = 6000;

/**
 * Mount once (AppProviders). Shows queued milestone banners one at a time,
 * with confetti and a fanfare as each one opens.
 */
export function CelebrationHost() {
  const current = useMilestoneQueue((state) => state.queue[0]);
  const dismiss = useMilestoneQueue((state) => state.dismiss);

  useEffect(() => {
    if (!current) return;
    confetti();
    playSound("fanfare");
    const timer = window.setTimeout(dismiss, AUTO_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [current, dismiss]);

  return (
    <Dialog
      open={Boolean(current)}
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      {current ? (
        <DialogContent
          key={current.id}
          showClose={false}
          className="z-[80] max-w-[420px] rounded-xl px-9 py-8"
        >
          <div className="cel-banner grid justify-items-center gap-2">
            <div className="cel-medal" aria-hidden>
              {current.medal ?? "★"}
            </div>
            <DialogTitle className="text-[1.375rem] font-semibold">
              {current.title}
            </DialogTitle>
            <DialogDescription className="text-[0.90625rem]">
              {current.text}
            </DialogDescription>
            <Button type="button" className="mt-3" onClick={dismiss} autoFocus>
              {current.button ?? "Brilliant"}
            </Button>
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
