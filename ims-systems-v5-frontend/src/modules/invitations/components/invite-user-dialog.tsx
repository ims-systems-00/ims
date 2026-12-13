import { useState } from "react";
import { Loader2, UserPlus } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { FormField } from "@/shared/components/form-field";
import {
  AccessPeriodField,
  accessPeriodToIso,
  defaultTemporaryAccess,
  supportsTemporaryAccess,
  validateAccessPeriod,
  type AccessPeriodValue,
} from "@/shared/components/access-period-field";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { notify } from "@/shared/lib/toast";
import { isApiClientError } from "@/shared/lib/http/errors";
import { INVITATION_ROLES, type InvitationRole } from "../types";
import { useCreateInvitationMutation } from "../hooks/use-invitations";

type InviteUserDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful invite (e.g. switch to the Invitations tab). */
  onInvited?: (payload: { email: string; role: InvitationRole }) => void;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ROLE_DESCRIPTIONS: Record<InvitationRole, string> = {
  "Super Admin": "Full access, including organisation settings and billing.",
  "Head of Service": "Manages services, teams and invitations.",
  "Basic User": "Standard member access.",
  "Internal Auditor": "Read-focused access for internal audits and evidence review.",
  "External Auditor": "Read-focused access for external audits and evidence review.",
  "External User": "Limited member access for external collaborators.",
};

/**
 * "Add user" — invitation-based onboarding (no direct user creation).
 * The invitee receives an email link and becomes a member on acceptance.
 */
export function InviteUserDialog({
  open,
  onOpenChange,
  onInvited,
}: InviteUserDialogProps) {
  const inviteMutation = useCreateInvitationMutation();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InvitationRole>("Basic User");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [accessPeriod, setAccessPeriod] = useState<AccessPeriodValue>(
    defaultTemporaryAccess
  );
  const [accessError, setAccessError] = useState<string | null>(null);
  const temporaryAccessRole = supportsTemporaryAccess(role);

  function resetForm() {
    setEmail("");
    setRole("Basic User");
    setAccessPeriod(defaultTemporaryAccess());
    setEmailError(null);
    setAccessError(null);
  }

  async function handleSubmit() {
    const normalized = email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(normalized)) {
      setEmailError("Enter a valid email address");
      return;
    }
    setEmailError(null);
    const periodError = temporaryAccessRole
      ? validateAccessPeriod(accessPeriod)
      : null;
    if (periodError) {
      setAccessError(periodError);
      return;
    }
    setAccessError(null);
    try {
      const created = await inviteMutation.mutateAsync({
        email: normalized,
        role,
        ...(temporaryAccessRole
          ? { accessExpiresAt: accessPeriodToIso(accessPeriod) }
          : {}),
      });
      notify.success(`${created.email} is invited to your organisation.`);
      resetForm();
      onOpenChange(false);
      onInvited?.({ email: created.email, role: created.role });
    } catch (error) {
      notify.error(
        isApiClientError(error)
          ? error.message
          : "Could not send the invitation. Please try again."
      );
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add user</DialogTitle>
          <DialogDescription>
            Invite a person to join your organisation by email. They will
            become a member with the selected role once they accept.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <FormField
            label="Email"
            htmlFor="invite-email"
            error={emailError ?? undefined}
            required
            dataTour="org.users.invite.email"
          >
            <Input
              id="invite-email"
              type="email"
              placeholder="person@example.com"
              value={email}
              disabled={inviteMutation.isPending}
              onChange={(event) => setEmail(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleSubmit();
                }
              }}
            />
          </FormField>

          <FormField
            label="Role"
            htmlFor="invite-role"
            description={ROLE_DESCRIPTIONS[role]}
            dataTour="org.users.invite.role"
          >
            <select
              id="invite-role"
              className="ims-select"
              value={role}
              disabled={inviteMutation.isPending}
              onChange={(event) => {
                setRole(event.target.value as InvitationRole);
                setAccessError(null);
              }}
            >
              {INVITATION_ROLES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </FormField>

          {temporaryAccessRole ? (
            <div
              className="rounded-lg border border-border bg-surface-muted/40 p-3"
              data-tour="org.users.invite.access-period"
            >
              <AccessPeriodField
                id="invite-access"
                value={accessPeriod}
                disabled={inviteMutation.isPending}
                error={accessError}
                onChange={(next) => {
                  setAccessPeriod(next);
                  setAccessError(null);
                }}
              />
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={inviteMutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={inviteMutation.isPending}
            data-tour="org.users.invite.send"
            onClick={() => void handleSubmit()}
          >
            {inviteMutation.isPending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <UserPlus className="size-3.5" />
            )}
            Send invitation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
