import { Button } from "@/shared/components/ui/button";
import { FormField } from "@/shared/components/form-field";
import { formatDateLong } from "@/shared/lib/format-date";
import { cn } from "@/shared/lib/utils";

/**
 * Temporary organisation access — shared by "Add user" (invitation) and
 * the user profile's "Manage access" sheet.
 *
 * Only External User / External Auditor members can be time-boxed; once
 * the end date passes, the backend treats them like org-blocked members.
 */

export const TEMPORARY_ACCESS_ROLES = ["External User", "External Auditor"];

export function supportsTemporaryAccess(role: string | null | undefined) {
  return Boolean(role) && TEMPORARY_ACCESS_ROLES.includes(role as string);
}

export type AccessPeriodValue =
  | { mode: "permanent" }
  /** `endDate` is a local calendar date, `YYYY-MM-DD` (input[type=date]). */
  | { mode: "temporary"; endDate: string };

const PRESETS = [
  { label: "7 days", days: 7 },
  { label: "30 days", days: 30 },
  { label: "90 days", days: 90 },
  { label: "6 months", days: 182 },
] as const;

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function toDateInput(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Calendar date `days` from today, as `YYYY-MM-DD`. */
export function dateInputFromToday(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return toDateInput(date);
}

/** Default for a freshly chosen External role: 30 days of access. */
export function defaultTemporaryAccess(): AccessPeriodValue {
  return { mode: "temporary", endDate: dateInputFromToday(30) };
}

/** Access runs to the end of the chosen local day. */
function endOfLocalDay(dateInput: string): Date | null {
  const [y, m, d] = dateInput.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d, 23, 59, 59, 999);
}

/** Existing membership value → editor state. */
export function accessPeriodFromExpiry(
  accessExpiresAt: string | Date | null | undefined
): AccessPeriodValue {
  if (!accessExpiresAt) return { mode: "permanent" };
  const date = new Date(accessExpiresAt);
  if (Number.isNaN(date.getTime())) return { mode: "permanent" };
  return { mode: "temporary", endDate: toDateInput(date) };
}

/** Validation message, or null when the value can be submitted. */
export function validateAccessPeriod(value: AccessPeriodValue): string | null {
  if (value.mode === "permanent") return null;
  const end = endOfLocalDay(value.endDate);
  if (!end) return "Choose the date access ends";
  if (end.getTime() <= Date.now())
    return "Access end date must be in the future";
  return null;
}

/** Editor state → API payload (ISO string, or null for permanent). */
export function accessPeriodToIso(value: AccessPeriodValue): string | null {
  if (value.mode === "permanent") return null;
  return endOfLocalDay(value.endDate)?.toISOString() ?? null;
}

export type AccessExpiryState =
  "permanent" | "active" | "ending-soon" | "ended";

/** Display state for a membership's access end date (≤7 days = ending soon). */
export function accessExpiryState(
  accessExpiresAt: string | Date | null | undefined,
  now = Date.now()
): AccessExpiryState {
  if (!accessExpiresAt) return "permanent";
  const end = new Date(accessExpiresAt).getTime();
  if (Number.isNaN(end)) return "permanent";
  if (end <= now) return "ended";
  if (end - now <= 7 * 86_400_000) return "ending-soon";
  return "active";
}

type AccessPeriodFieldProps = {
  id: string;
  value: AccessPeriodValue;
  onChange: (value: AccessPeriodValue) => void;
  error?: string | null;
  disabled?: boolean;
};

export function AccessPeriodField({
  id,
  value,
  onChange,
  error,
  disabled,
}: AccessPeriodFieldProps) {
  const temporary = value.mode === "temporary";
  const endDate = temporary ? value.endDate : "";
  const summary = temporary
    ? endOfLocalDay(endDate)
      ? `Access ends at the end of ${formatDateLong(endOfLocalDay(endDate))}. After that they can no longer open this organisation until access is extended.`
      : "Choose when access ends."
    : "Access continues until you block or remove this user.";

  return (
    <div className="space-y-3">
      <FormField label="Access period" htmlFor={`${id}-mode`}>
        <div
          id={`${id}-mode`}
          role="radiogroup"
          aria-label="Access period"
          className="grid grid-cols-2 gap-2"
        >
          {(
            [
              { mode: "temporary", label: "Temporary" },
              { mode: "permanent", label: "Permanent" },
            ] as const
          ).map((option) => {
            const selected = value.mode === option.mode;
            return (
              <button
                key={option.mode}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={disabled}
                onClick={() =>
                  onChange(
                    option.mode === "permanent"
                      ? { mode: "permanent" }
                      : temporary
                        ? value
                        : defaultTemporaryAccess()
                  )
                }
                className={cn(
                  "rounded-md border px-3 py-2 text-left text-[0.8125rem] font-medium transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  "disabled:cursor-not-allowed disabled:opacity-60",
                  selected
                    ? "border-primary bg-primary/8 text-foreground"
                    : "border-border text-muted-foreground hover:bg-surface-muted"
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </FormField>

      {temporary ? (
        <FormField
          label="Access ends on"
          htmlFor={`${id}-end`}
          required
          error={error ?? undefined}
        >
          <div className="space-y-2">
            <input
              id={`${id}-end`}
              type="date"
              className="ims-field"
              value={endDate}
              min={dateInputFromToday(0)}
              disabled={disabled}
              onChange={(event) =>
                onChange({ mode: "temporary", endDate: event.target.value })
              }
            />
            <div className="flex flex-wrap gap-1.5" aria-label="Quick periods">
              {PRESETS.map((preset) => {
                const presetDate = dateInputFromToday(preset.days);
                return (
                  <Button
                    key={preset.days}
                    type="button"
                    size="sm"
                    variant={presetDate === endDate ? "secondary" : "outline"}
                    disabled={disabled}
                    aria-pressed={presetDate === endDate}
                    onClick={() =>
                      onChange({ mode: "temporary", endDate: presetDate })
                    }
                  >
                    {preset.label}
                  </Button>
                );
              })}
            </div>
          </div>
        </FormField>
      ) : null}

      <p className="text-xs text-muted-foreground">{summary}</p>
    </div>
  );
}
