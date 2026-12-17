import type { ReactNode } from "react";
import { AlertTriangle, HelpCircle, Trash2 } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { cn } from "@/shared/lib/utils";
import "./action-outcome/action-outcome.css";

export type ConfirmTone = "danger" | "warning" | "default";

type ConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  pending?: boolean;
  /** Destructive styling for delete / irreversible actions. Default true. */
  destructive?: boolean;
  /** Overrides `destructive`: danger (delete), warning (hard to undo), default. */
  tone?: ConfirmTone;
  onConfirm: () => void | Promise<void>;
  /** Extra content between the description and the buttons. */
  children?: ReactNode;
};

const TONE_ICON = {
  danger: Trash2,
  warning: AlertTriangle,
  default: HelpCircle,
} as const;

const TONE_CLASS: Record<ConfirmTone, string> = {
  danger: "bg-destructive/10 text-destructive ring-destructive/20",
  warning: "bg-warning/15 text-warning-foreground ring-warning/30 cf-icon-warning",
  default: "bg-primary/10 text-primary ring-primary/20",
};

/**
 * Shared confirmation dialog for destructive or irreversible actions.
 * Prefer this (or `askConfirm`) over `window.confirm` across modules.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  pending = false,
  destructive = true,
  tone,
  onConfirm,
  children,
}: ConfirmDialogProps) {
  const resolvedTone: ConfirmTone = tone ?? (destructive ? "danger" : "default");
  const Icon = TONE_ICON[resolvedTone];

  async function handleConfirm() {
    await onConfirm();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        onOpenChange(next);
      }}
    >
      <DialogContent showClose={!pending} className="z-[66] gap-5 rounded-xl">
        <DialogHeader>
          <div className="flex items-start gap-3.5">
            <span
              className={cn(
                "cf-icon mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full ring-4",
                TONE_CLASS[resolvedTone]
              )}
            >
              <Icon className="size-[18px]" aria-hidden />
            </span>
            <div className="space-y-1.5">
              <DialogTitle className="leading-snug">{title}</DialogTitle>
              {description ? (
                <DialogDescription className="leading-relaxed">
                  {description}
                </DialogDescription>
              ) : (
                <DialogDescription className="sr-only">{title}</DialogDescription>
              )}
            </div>
          </div>
        </DialogHeader>
        {children}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={resolvedTone === "danger" ? "destructive" : "default"}
            disabled={pending}
            onClick={() => void handleConfirm()}
          >
            {pending ? "Working…" : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
