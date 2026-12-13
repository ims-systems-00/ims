import { useState } from "react";
import { BellOff } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { notify } from "@/shared/lib/toast";
import { formatDay } from "../lib/health";
import { MAX_SNOOZE_DAYS, SNOOZE_PRESETS, snoozeDateIn, snoozeError } from "../lib/snooze";
import { useSnoozeAdviceMutation } from "../hooks/use-live-compliance";

/**
 * Snooze a brief item (L30, release 4 Dec 2026): never one click. The person
 * says why and until when (max 90 days); both are logged in the activity feed
 * and shown in the Snoozed list, where it can be resumed early.
 */
export function SnoozeButton({
  adviceId,
  title,
  className,
  disabled,
}: {
  adviceId: string;
  title: string;
  className?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [until, setUntil] = useState(() => snoozeDateIn(7));
  const [touched, setTouched] = useState(false);
  const snooze = useSnoozeAdviceMutation();
  const error = snoozeError({ reason, until });

  function reset(next: boolean) {
    if (snooze.isPending) return;
    setOpen(next);
    if (next) {
      setReason("");
      setUntil(snoozeDateIn(7));
      setTouched(false);
    }
  }

  function submit() {
    setTouched(true);
    if (error) return;
    snooze.mutate(
      { id: adviceId, reason: reason.trim(), until },
      {
        onSuccess: () => {
          setOpen(false);
          notify.success(`Snoozed until ${formatDay(until)}`);
        },
        onError: (err) => notify.fromError(err, "Unable to snooze"),
      }
    );
  }

  return (
    <>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        className={className}
        aria-label="Snooze"
        title="Snooze…"
        disabled={disabled}
        onClick={() => reset(true)}
      >
        <BellOff className="size-3.5" />
      </Button>
      <Dialog open={open} onOpenChange={reset}>
        <DialogContent showClose={!snooze.isPending} className="gap-4">
          <DialogHeader>
            <DialogTitle>Snooze this item</DialogTitle>
            <DialogDescription className="line-clamp-2">{title}</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <div className="space-y-1.5">
              <label htmlFor={`snooze-reason-${adviceId}`} className="text-sm font-medium">
                Why are you snoozing it?
              </label>
              <textarea
                id={`snooze-reason-${adviceId}`}
                className="ims-field min-h-[4.5rem]"
                value={reason}
                maxLength={300}
                placeholder="e.g. Waiting for the supplier's new certificate"
                disabled={snooze.isPending}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`snooze-until-${adviceId}`} className="text-sm font-medium">
                Bring it back on
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id={`snooze-until-${adviceId}`}
                  type="date"
                  className="ims-field w-auto"
                  value={until}
                  min={snoozeDateIn(1)}
                  max={snoozeDateIn(MAX_SNOOZE_DAYS)}
                  disabled={snooze.isPending}
                  onChange={(event) => setUntil(event.target.value)}
                />
                {SNOOZE_PRESETS.map((preset) => (
                  <Button
                    key={preset.days}
                    type="button"
                    size="sm"
                    variant={until === snoozeDateIn(preset.days) ? "secondary" : "outline"}
                    className="h-7 rounded-full px-3 text-xs"
                    disabled={snooze.isPending}
                    onClick={() => setUntil(snoozeDateIn(preset.days))}
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
            </div>
            {touched && error ? (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={snooze.isPending} onClick={() => reset(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={snooze.isPending}>
                {snooze.isPending ? "Snoozing…" : "Snooze"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
