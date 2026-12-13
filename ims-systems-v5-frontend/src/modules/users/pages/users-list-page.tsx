import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Eye, UserMinus, UserPlus, Users } from "lucide-react";
import { InviteUserDialog, InvitationsPanel } from "@/modules/invitations";
import { useCurrentOrganisationQuery } from "@/modules/organisation/hooks/use-organisations";
import { Button } from "@/shared/components/ui/button";
import { EmptyState } from "@/shared/components/empty-state";
import { EntityTableRow } from "@/shared/components/entity-table-row";
import { RowActionsMenu } from "@/shared/components/row-actions-menu";
import { SearchInput } from "@/shared/components/search-input";
import { StatusBadge } from "@/shared/components/status-badge";
import { PageHeader } from "@/shared/layout";
import { cn } from "@/shared/lib/utils";
import { isApiClientError } from "@/shared/lib/http/errors";
import { RemoveUserDialog } from "../components/remove-user-dialog";
import { UserAvatar } from "../components/user-avatar";
import { UserDetailsSheet } from "../components/user-details-sheet";
import { signalTourAction, useTourAction } from "@/modules/setup-guide";
import { useSessionUserQuery, useUsersQuery } from "../hooks/use-users";
import { PageLoader } from "@/shared/components/ims-loader";
import { accessExpiryState } from "@/shared/components/access-period-field";
import { formatDate } from "@/shared/lib/format-date";

type UsersTab = "members" | "invitations";

const USER_TABS: Array<{ id: UsersTab; label: string }> = [
  { id: "members", label: "All Users" },
  { id: "invitations", label: "Invitations" },
];

/**
 * Organisation Users directory — Active members of the current organisation.
 * Row click / Details action opens the shared User Details sheet.
 * "Add user" invites by email (Invitations module); the Invitations tab
 * manages pending invites (resend / remove).
 *
 * Light URL state, as on the other list pages:
 * - `?invite=1` → Add user dialog
 * - `?user=<id>` → User Details sheet
 */
type PendingUserAction = {
  id: string;
  name: string;
  role: string | null;
};

export function UsersListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState<UsersTab>("members");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [removeTarget, setRemoveTarget] = useState<PendingUserAction | null>(
    null
  );

  const inviteOpen = searchParams.get("invite") === "1";
  const userId = searchParams.get("user");
  const sheetOpen = Boolean(userId);

  const orgQuery = useCurrentOrganisationQuery();
  const sessionQuery = useSessionUserQuery();
  const actorRole = orgQuery.data?.membership?.role ?? null;
  const isSuperAdmin = actorRole === "Super Admin";
  const selfId = sessionQuery.data?.user.id;

  function setInviteOpen(open: boolean) {
    setSearchParams(open ? { invite: "1" } : {});
  }

  useTourAction("org.users.invite-opened", inviteOpen);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setPage(1);
      setSearch(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(handle);
  }, [searchInput]);

  const params = useMemo(
    () => ({ page, pageSize: 10, search: search || undefined }),
    [page, search]
  );
  const listQuery = useUsersQuery(params);

  function openUser(id: string) {
    setSearchParams({ user: id });
  }

  function closeSheet() {
    setSearchParams({});
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Users"
        description="Organisation directory of people with active system access."
        actions={
          <Button
            type="button"
            data-tour="org.users.add"
            onClick={() => setInviteOpen(true)}
          >
            <UserPlus className="size-4" />
            Add user
          </Button>
        }
      />

      <div
        className="flex flex-wrap gap-1 border-b border-border-subtle"
        role="tablist"
        aria-label="Users views"
        data-tour="org.users.tabs"
      >
        {USER_TABS.map((item) => {
          const selected = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className={cn(
                "relative px-3.5 py-2.5 text-sm font-medium transition-colors",
                selected
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
              onClick={() => setTab(item.id)}
            >
              {item.label}
              {selected ? (
                <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />
              ) : null}
            </button>
          );
        })}
      </div>

      {tab === "invitations" ? <InvitationsPanel /> : null}

      {tab === "members" ? (
        <>
      <div className="ims-toolbar">
        <SearchInput
          placeholder="Search by name or email"
          aria-label="Search users"
          containerClassName="min-w-[16rem] max-w-md flex-1"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
        />
      </div>

      {listQuery.isLoading ? (
        <PageLoader label="Loading users…" />
      ) : null}

      {listQuery.isError ? (
        <p className="ims-alert ims-alert-error" role="alert">
          {isApiClientError(listQuery.error)
            ? listQuery.error.message
            : "Unable to load users."}
        </p>
      ) : null}

      {listQuery.isSuccess && listQuery.data.total === 0 ? (
        <EmptyState
          icon={<Users />}
          title={search ? "No users match your search" : "No active users"}
          description={
            search
              ? "Try a different name or email."
              : "Active organisation members will appear here."
          }
        />
      ) : null}

      {listQuery.isSuccess && listQuery.data.items.length > 0 ? (
        <div className="ims-table-wrap">
          <table className="ims-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Job title</th>
                <th>Role</th>
                <th>Status</th>
                <th className="w-12 text-right">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {listQuery.data.items.map(({ user, membership }) => (
                <EntityTableRow
                  key={user.id}
                  onOpen={() => openUser(user.id)}
                >
                  <td>
                    <div className="flex items-center gap-2.5">
                      <UserAvatar name={user.name} size="sm" />
                      <span className="font-medium">{user.name}</span>
                    </div>
                  </td>
                  <td className="text-muted-foreground">{user.email}</td>
                  <td className="text-muted-foreground">
                    {membership?.jobTitle ?? "—"}
                  </td>
                  <td className="text-muted-foreground">
                    <div>{membership?.role ?? "—"}</div>
                    <AccessPeriodHint
                      accessExpiresAt={membership?.accessExpiresAt}
                    />
                  </td>
                  <td>
                    <StatusBadge
                      tone={
                        user.systemAccess.status === "Active"
                          ? "success"
                          : "neutral"
                      }
                    >
                      {user.systemAccess.status}
                    </StatusBadge>
                  </td>
                  <td className="text-right">
                    <RowActionsMenu
                      label={`Actions for ${user.name}`}
                      actions={[
                        {
                          id: "details",
                          label: "Details",
                          icon: <Eye />,
                          onSelect: () => openUser(user.id),
                        },
                        ...(isSuperAdmin && user.id !== selfId
                          ? [
                              {
                                id: "remove",
                                label: "Remove from organisation",
                                icon: <UserMinus />,
                                variant: "destructive" as const,
                                onSelect: () =>
                                  setRemoveTarget({
                                    id: user.id,
                                    name: user.name,
                                    role: membership?.role ?? null,
                                  }),
                              },
                            ]
                          : []),
                      ]}
                    />
                  </td>
                </EntityTableRow>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {listQuery.isSuccess && listQuery.data.totalPages > 1 ? (
        <div className="ims-pagination">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            Previous
          </Button>
          <span>
            Page {listQuery.data.page} of {listQuery.data.totalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page >= listQuery.data.totalPages}
            onClick={() => setPage((current) => current + 1)}
          >
            Next
          </Button>
        </div>
      ) : null}
        </>
      ) : null}

      <InviteUserDialog
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        onInvited={({ role }) => {
          signalTourAction("org.users.invited");
          if (role === "External Auditor") {
            signalTourAction("remote.auditor.invited");
          }
          setTab("invitations");
        }}
      />

      <UserDetailsSheet
        open={sheetOpen}
        userId={userId}
        onOpenChange={(open) => {
          if (!open) closeSheet();
        }}
        onRemoved={() => closeSheet()}
      />

      {removeTarget ? (
        <RemoveUserDialog
          open={Boolean(removeTarget)}
          onOpenChange={(open) => {
            if (!open) setRemoveTarget(null);
          }}
          userId={removeTarget.id}
          userName={removeTarget.name}
          userRole={removeTarget.role}
          onRemoved={() => {
            if (userId === removeTarget.id) closeSheet();
          }}
        />
      ) : null}
    </div>
  );
}

/** Temporary-access note under the role (External roles with an end date). */
function AccessPeriodHint({
  accessExpiresAt,
}: {
  accessExpiresAt: string | null | undefined;
}) {
  const state = accessExpiryState(accessExpiresAt);
  if (state === "permanent") return null;
  if (state === "ended") {
    return <div className="text-xs text-destructive">Access ended</div>;
  }
  return (
    <div
      className={
        state === "ending-soon" ? "text-xs text-warning-foreground" : "text-xs"
      }
    >
      Access until {formatDate(accessExpiresAt)}
    </div>
  );
}
