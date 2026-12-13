import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/components/ui/popover";
import { cn } from "@/shared/lib/utils";
import { activeNavChildId, type NavItem } from "@/shared/navigation";

/** Sub-menu of a collapsed group. `trigger` must be a single button. */
export function SidebarFlyout({ item, trigger }: { item: NavItem; trigger: ReactNode }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => setOpen(false), [pathname]);
  const activeId = activeNavChildId(pathname, item.children ?? []);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={20}
        collisionPadding={12}
        aria-label={item.label}
        className="max-h-[var(--radix-popover-content-available-height)] w-60 overflow-y-auto rounded-2xl border-sidebar-border bg-sidebar text-sidebar-foreground"
      >
        <p className="px-2.5 pb-1.5 pt-1 text-[0.8125rem] font-semibold">{item.label}</p>
        {item.children?.map((child) =>
          child.href && !child.disabled ? (
            <Link
              key={child.id}
              to={child.href}
              aria-current={child.id === activeId ? "page" : undefined}
              onClick={() => setOpen(false)}
              className={cn(
                "block rounded-lg px-2.5 py-2 text-[0.875rem] hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-primary",
                child.id === activeId &&
                  "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
              )}
            >
              {child.label}
            </Link>
          ) : null
        )}
      </PopoverContent>
    </Popover>
  );
}
