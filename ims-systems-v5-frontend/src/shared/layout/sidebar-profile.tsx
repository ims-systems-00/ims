import { useNavSummaryQuery } from "@/modules/nav-summary";
import { UserAvatar } from "@/modules/users/components/user-avatar";
import { UserMenu } from "./user-menu";

/** Signed-in user, with a ring for their own tasks due today. */
export function SidebarProfile({
  collapsed,
  onNavigate,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const today = useNavSummaryQuery().data?.items.find((item) => item.id === "tasks")?.progress;
  const sub = !today
    ? undefined
    : today.total === 0
      ? "Nothing due today"
      : `${today.done} of ${today.total} ${today.total === 1 ? "task" : "tasks"} done today`;
  const percent = today?.total ? Math.floor((today.done / today.total) * 100) : 0;

  return (
    <UserMenu
      side={collapsed ? "right" : "top"}
      align={collapsed ? "end" : "start"}
      onNavigate={onNavigate}
      renderTrigger={({ name, email, imageUrl }) => (
        <button
          type="button"
          className="ims-sb-profile focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-primary"
          aria-label={[`${name}, account menu`, sub].filter(Boolean).join(", ")}
          data-nav-label={collapsed ? name : undefined}
          data-nav-sub={collapsed ? (sub ?? email) : undefined}
        >
          <span className="ims-sb-avatar" aria-hidden>
            <svg viewBox="0 0 48 48">
              <circle className="ims-sb-ring-track" cx="24" cy="24" r="22" />
              {percent > 0 ? (
                <circle
                  className="ims-sb-avatar-arc"
                  cx="24"
                  cy="24"
                  r="22"
                  pathLength={100}
                  strokeDasharray={`${percent} 100`}
                />
              ) : null}
            </svg>
            <UserAvatar name={name} imageUrl={imageUrl} className="size-9 rounded-full" />
          </span>
          {collapsed ? null : (
            <span className="ims-sb-label min-w-0 flex-1 text-left" aria-hidden>
              <span className="block truncate font-medium leading-tight">{name}</span>
              <span className="ims-sb-sub">{sub ?? email}</span>
            </span>
          )}
        </button>
      )}
    />
  );
}
