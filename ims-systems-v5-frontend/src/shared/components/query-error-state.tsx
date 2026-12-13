import { RefreshCw } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { isApiClientError, isRetryableError } from "@/shared/lib/http/errors";

type QueryErrorStateProps = {
  /** What failed to load, e.g. "activities": "Activities could not be loaded." */
  what: string;
  error: unknown;
  /** The query's refetch; shows a "Try again" button. */
  onRetry?: () => unknown;
  /** True while the retry is running. */
  retrying?: boolean;
  className?: string;
  compact?: boolean;
};

/**
 * A failed read with a plain reason and a "Try again" button (R12). Errors
 * the server explained (403, 404, validation) show the server's message; a
 * gateway or network failure shows the plain "temporarily unavailable" text.
 */
export function QueryErrorState({
  what,
  error,
  onRetry,
  retrying = false,
  className,
  compact = false,
}: QueryErrorStateProps) {
  const reason = isApiClientError(error) ? error.message : null;
  const title = `${what.charAt(0).toUpperCase()}${what.slice(1)} could not be loaded.`;
  // A 403 or 404 will not change on retry; anything else might.
  const canRetry = !isApiClientError(error) || isRetryableError(error);
  return (
    <div
      role="alert"
      className={cn(
        "ims-alert ims-alert-error flex flex-wrap items-center justify-between gap-3",
        compact ? "px-3 py-2" : null,
        className
      )}
    >
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm font-medium">{title}</p>
        {reason ? <p className="text-xs opacity-90">{reason}</p> : null}
      </div>
      {onRetry && canRetry ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={retrying}
          onClick={() => void onRetry()}
        >
          <RefreshCw className={cn("size-3.5", retrying ? "animate-spin" : null)} aria-hidden />
          {retrying ? "Trying…" : "Try again"}
        </Button>
      ) : null}
    </div>
  );
}
