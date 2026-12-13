import { useEffect, useState, type FormEvent } from "react";
import { AppSheet } from "@/shared/components/app-sheet";
import { ConfirmDialog } from "@/shared/components/confirm-dialog";
import {
  AccessPeriodField,
  accessExpiryState,
  accessPeriodFromExpiry,
  accessPeriodToIso,
  validateAccessPeriod,
  type AccessPeriodValue,
} from "@/shared/components/access-period-field";
import { Button } from "@/shared/components/ui/button";
import { formatDateLong } from "@/shared/lib/format-date";
import { notify } from "@/shared/lib/toast";
import { useSetUserAccessPeriodMutation } from "../hooks/use-users";
import type { OrgMembershipView } from "../types";

type ManageAccessPeriodSheetProps = {
  open: boolean;
  userId: string;
  userName: string;
  membership: OrgMembershipView;
  onOpenChange: (open: boolean) => void;
};

/**
 * Temporary access management for External Users / External Auditors:
 * extend, shorten, make permanent, or end access now.
 */
export function ManageAccessPeriodSheet({
  open,
  userId,
  userName,
  membership,
  onOpenChange,
}: ManageAccessPeriodSheetProps) {
  const mutation = useSetUserAccessPeriodMutation(userId);
  const [value, setValue] = useState<AccessPeriodValue>(() =>
    accessPeriodFromExpiry(membership.accessExpiresAt)
  );
  const [error, setError] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const state = accessExpiryState(membership.accessExpiresAt);

  useEffect(() => {
    if (!open) return;
    // An ended period opens as a fresh 30-day extension rather than a past date.
    setValue(
      state === "ended"
        ? { mode: "temporary", endDate: "" }
        : accessPeriodFromExpiry(membership.accessExpiresAt)
    );
    setError(null);
  }, [open, membership.accessExpiresAt, state]);

  async function save(accessExpiresAt: string | null, message: string) {
    try {
      await mutation.mutateAsync(accessExpiresAt);
      notify.success(message);
      onOpenChange(false);
    } catch (err) {
      notify.fromError(err, "Unable to update access period");
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const message = validateAccessPeriod(value);
    if (message) {
      setError(message);
      return;
    }
    const iso = accessPeriodToIso(value);
    await save(
      iso,
      iso
        ? `${userName} has access until ${formatDateLong(iso)}`
        : `${userName} now has permanent access`
    );
  }

  const currentLabel =
    state === "permanent"
      ? "Permanent access"
      : state === "ended"
        ? `Access ended on ${formatDateLong(membership.accessExpiresAt)}`
        : `Access until ${formatDateLong(membership.accessExpiresAt)}`;

  return (
    <>
      <AppSheet
        open={open}
        onOpenChange={onOpenChange}
        title="Manage access"
        description={`Control how long ${userName} (${membership.role}) can access this organisation.`}
        footer={
          <>
            {state !== "ended" ? (
              <Button
                type="button"
                variant="outline"
                className="mr-auto text-destructive"
                disabled={mutation.isPending}
                onClick={() => setConfirmEnd(true)}
              >
                End access now
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              disabled={mutation.isPending}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="manage-access-period-form"
              disabled={mutation.isPending}
            >
              {mutation.isPending ? "Saving…" : "Save"}
            </Button>
          </>
        }
      >
        <form
          id="manage-access-period-form"
          className="space-y-4"
          onSubmit={(e) => void handleSubmit(e)}
        >
          <p
            className={
              state === "ended"
                ? "ims-alert ims-alert-error"
                : "ims-alert ims-alert-info"
            }
            role="status"
          >
            {currentLabel}
          </p>
          <AccessPeriodField
            id="manage-access"
            value={value}
            disabled={mutation.isPending}
            error={error}
            onChange={(next) => {
              setValue(next);
              setError(null);
            }}
          />
        </form>
      </AppSheet>

      <ConfirmDialog
        open={confirmEnd}
        onOpenChange={setConfirmEnd}
        title="End access now?"
        description={`${userName} will immediately lose access to this organisation. You can grant a new access period later.`}
        confirmLabel="End access"
        destructive
        pending={mutation.isPending}
        onConfirm={async () => {
          setConfirmEnd(false);
          await save(
            new Date().toISOString(),
            `${userName}'s access has ended`
          );
        }}
      />
    </>
  );
}
