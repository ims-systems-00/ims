import { Link } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import { useEffect, useId, useState, type CSSProperties, type ReactNode } from "react";
import { useOpenNotifications } from "@/modules/notifications";
import { accessibleName, type NavStatus } from "@/modules/nav-summary";
import { cn } from "@/shared/lib/utils";
import {
  activeNavChildId,
  isNavBranchActive,
  isNavItemActive,
  type NavItem,
} from "@/shared/navigation";

import { SidebarFlyout } from "./sidebar-flyout";
import { SidebarBadge, SidebarFlash, SidebarHealthRing } from "./sidebar-status";

type SidebarNavItemProps = {
  item: NavItem;
  pathname: string;
  /** Live status; only top-level items have one. */
  status?: NavStatus;
  collapsed?: boolean;
  depth?: number;
  /** An ancestor group is closed, so this item is not on screen. */
  hidden?: boolean;
  /**
   * Set by the parent group: whether this is its best-matching child. A
   * sibling with a more specific href (e.g. /documents/forms) beats a
   * prefix (/documents), so only one child is current at a time.
   */
  selected?: boolean;
  onNavigate?: () => void;
};

/**
 * One sidebar entry. The visible item that represents the current route
 * sets `data-nav-target="true"`; AppSidebar glides its active pill there.
 */
export function SidebarNavItem({
  item,
  pathname,
  status,
  collapsed = false,
  depth = 0,
  hidden = false,
  selected,
  onNavigate,
}: SidebarNavItemProps) {
  const hasChildren = Boolean(item.children?.length);
  const branchActive = isNavBranchActive(pathname, item);
  const [open, setOpen] = useState(branchActive);
  const panelId = useId();
  const Icon = item.icon;

  useEffect(() => {
    if (branchActive) setOpen(true);
  }, [branchActive]);

  const baseItem = cn(
    depth > 0 ? "is-child" : "",
    "ims-sb-item group relative z-[1] flex w-full items-center gap-3.5 rounded-2xl px-3 text-[0.9375rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-primary"
  );

  const icon = Icon ? (
    <span className="ims-sb-icon">
      {collapsed && status?.health !== undefined ? (
        <SidebarHealthRing health={status.health} />
      ) : null}
      <Icon className="size-[1.375rem] opacity-85" aria-hidden />
    </span>
  ) : null;

  const name = accessibleName(item.label, status);
  // Items with a breakdown get the hover card; it replaces the collapsed tooltip.
  const card = status?.lines?.length
    ? { "data-nav-card": item.id, "data-nav-card-label": item.label }
    : undefined;
  const tip =
    card ??
    (collapsed
      ? {
          "data-nav-label": item.label,
          "data-nav-sub": status?.sub,
          "data-nav-health": status?.health,
        }
      : undefined);
  const extras = (
    <>
      {status?.badge ? (
        <SidebarBadge id={item.id} badge={status.badge} collapsed={collapsed} />
      ) : null}
      <SidebarFlash id={item.id} collapsed={collapsed} />
    </>
  );
  const text = (
    <span className="ims-sb-label min-w-0 flex-1 text-left">
      <span className="block truncate leading-tight">{item.label}</span>
      {status?.sub ? <span className="ims-sb-sub">{status.sub}</span> : null}
    </span>
  );

  if (hasChildren) {
    const childrenHidden = hidden || !open || collapsed;
    const activeChildId = branchActive
      ? activeNavChildId(pathname, item.children!)
      : undefined;
    // The group stands in for its active child while that child is out of view.
    const isTarget = branchActive && !hidden && (collapsed || !open);

    if (collapsed) {
      return (
        <SidebarFlyout
          item={item}
          trigger={
            <button
              type="button"
              className={cn(
                baseItem,
                "justify-center px-2 text-sidebar-foreground/90",
                isTarget && "text-sidebar-accent-foreground"
              )}
              data-nav-target={isTarget ? "true" : undefined}
              {...tip}
              aria-label={name}
            >
              {icon}
              {extras}
            </button>
          }
        />
      );
    }

    return (
      <div className="space-y-1">
        <button
          type="button"
          className={cn(
            baseItem,
            "text-sidebar-foreground/90",
            branchActive && "text-sidebar-foreground",
            isTarget && "font-medium text-sidebar-accent-foreground",
            collapsed && "justify-center px-2"
          )}
          data-nav-target={isTarget ? "true" : undefined}
          {...card}
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={open ? `Collapse ${name}` : `Expand ${name}`}
          onClick={() => setOpen((value) => !value)}
        >
          {icon}
          {!collapsed ? (
            <>
              {text}
              {extras}
              <ChevronDown
                className={cn(
                  "ims-sb-chevron size-3.5 shrink-0 opacity-60",
                  open && "rotate-180"
                )}
                aria-hidden
              />
            </>
          ) : null}
        </button>
        {!collapsed ? (
          <div
            id={panelId}
            className="ims-sb-children"
            data-open={open ? "true" : "false"}
            role="group"
            inert={!open}
          >
            <div className="ims-sb-children-inner space-y-0.5 pl-1">
              {item.children!.map((child, index) => (
                <div
                  key={child.id}
                  style={{ "--i": index } as CSSProperties}
                >
                  <SidebarNavItem
                    item={child}
                    pathname={pathname}
                    depth={depth + 1}
                    hidden={childrenHidden}
                    selected={child.id === activeChildId}
                    onNavigate={onNavigate}
                  />
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  if (item.action === "notifications") {
    return (
      <NotificationsButton
        className={cn(
          baseItem,
          "text-sidebar-foreground/80 hover:text-sidebar-foreground",
          collapsed && "justify-center px-2"
        )}
        name={collapsed || status ? name : undefined}
        tip={tip}
        onNavigate={onNavigate}
      >
        {icon}
        {collapsed ? null : text}
        {extras}
      </NotificationsButton>
    );
  }

  if (!item.href || item.disabled) {
    return (
      <div
        className={cn(
          baseItem,
          "cursor-default text-sidebar-muted",
          depth > 0 && "pl-[3.25rem]",
          collapsed && "justify-center px-2"
        )}
        title={item.label}
        aria-disabled="true"
      >
        {Icon ? (
          <Icon className="size-[1.375rem] shrink-0 opacity-60" aria-hidden />
        ) : null}
        {!collapsed ? (
          <span className="ims-sb-label truncate">{item.label}</span>
        ) : null}
        {!collapsed && item.placeholder ? (
          <span className="ml-auto rounded-full border border-sidebar-border px-1.5 py-px text-[0.5625rem] font-medium uppercase tracking-wider opacity-70">
            Soon
          </span>
        ) : null}
      </div>
    );
  }

  const active = selected ?? isNavItemActive(pathname, item.href);
  const isTarget = active && !hidden;

  return (
    <Link
      to={item.href}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed || status ? name : undefined}
      onClick={onNavigate}
      {...tip}
      data-nav-target={isTarget ? "true" : undefined}
      className={cn(
        baseItem,
        "text-sidebar-foreground/80 hover:text-sidebar-foreground",
        depth > 0 && "pl-[3.25rem]",
        active &&
          "font-medium text-sidebar-accent-foreground hover:text-sidebar-accent-foreground",
        collapsed && "justify-center px-2"
      )}
    >
      {icon}
      {collapsed ? null : text}
      {extras}
    </Link>
  );
}

/** Own component so only this row subscribes to the notifications mutation. */
function NotificationsButton({
  className,
  name,
  tip,
  onNavigate,
  children,
}: {
  className: string;
  name?: string;
  tip?: Record<string, string | number | undefined>;
  onNavigate?: () => void;
  children: ReactNode;
}) {
  const openNotifications = useOpenNotifications();
  return (
    <button
      type="button"
      className={className}
      aria-haspopup="dialog"
      aria-label={name}
      {...tip}
      onClick={() => {
        onNavigate?.();
        openNotifications();
      }}
    >
      {children}
    </button>
  );
}
