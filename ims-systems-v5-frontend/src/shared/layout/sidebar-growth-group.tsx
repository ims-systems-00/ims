import { useEffect, useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { isNavBranchActive, type NavItem } from "@/shared/navigation";

type SidebarGrowthGroupProps = {
  label: string;
  pathname: string;
  items: NavItem[];
  /** Sidebar in icon-only mode: the header is hidden and items always show. */
  collapsed: boolean;
  /** Renders the section's items; `hidden` tells them they are off screen. */
  renderItems: (hidden: boolean) => ReactNode;
};

/**
 * The tinted "Growth · New" box. Its header opens and closes the items
 * like the sidebar's other groups: open while on a Growth page, and the
 * header holds the active pill when the group is closed over that page.
 */
export function SidebarGrowthGroup({
  label,
  pathname,
  items,
  collapsed,
  renderItems,
}: SidebarGrowthGroupProps) {
  const branchActive = items.some((item) => isNavBranchActive(pathname, item));
  const [open, setOpen] = useState(branchActive);
  const panelId = useId();

  useEffect(() => {
    if (branchActive) setOpen(true);
  }, [branchActive]);

  // Icon-only sidebar has no header to toggle with, so keep items visible.
  const shown = collapsed || open;
  const isTarget = branchActive && !shown;

  return (
    <div
      role="group"
      aria-label={label}
      className="ims-sb-grp mt-1"
      data-open={shown ? "true" : "false"}
    >
      <button
        type="button"
        className={cn(
          "ims-sb-grp-h ims-sb-label",
          isTarget && "is-target"
        )}
        data-nav-target={isTarget ? "true" : undefined}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? `Collapse ${label}` : `Expand ${label}`}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="ims-sb-grp-title">Growth</span>
        <span className="ims-sb-grp-meta">
          <span className="ims-sb-grp-badge">New</span>
          <ChevronDown
            className={cn("ims-sb-chevron size-3.5 shrink-0", open && "rotate-180")}
            aria-hidden
          />
        </span>
      </button>
      <div
        id={panelId}
        className="ims-sb-grp-body"
        data-open={shown ? "true" : "false"}
        inert={!shown}
      >
        <div className="ims-sb-grp-inner space-y-1">{renderItems(!shown)}</div>
      </div>
    </div>
  );
}
