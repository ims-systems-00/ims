import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CircleHelp, Menu, Palette } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { DropdownMenuItem } from "@/shared/components/ui/dropdown-menu";
import { useNavSummaryQuery } from "@/modules/nav-summary";
import { useSetupGuideStore } from "@/modules/setup-guide";
import { NotificationBell } from "@/modules/notifications";
import { ActionCentreButton } from "@/modules/live-compliance";
import { RelyableNavChip, useRelyableDashboardQuery } from "@/modules/relyable";
import { TimeMachineButton, useTimeMachineStore } from "@/modules/time-machine";
import { UserAvatar } from "@/modules/users/components/user-avatar";
import type { BreadcrumbItem } from "@/shared/navigation";
import { AppearanceToggle } from "./appearance-toggle";
import { CommandBar } from "./command-bar";
import { DeckLiveChip } from "./deck-live-chip";
import { OrganisationSwitcher } from "./organisation-switcher";
import { ThemeSelector } from "./theme-selector";
import { isTyping } from "./use-sidebar-preferences";
import { UserMenu } from "./user-menu";
import "./command-deck.css";

type AppNavbarProps = {
  breadcrumbs: BreadcrumbItem[];
  /** The page has scrolled: shrink the deck. */
  condensed?: boolean;
  onMenuClick: () => void;
};

/** T opens the time machine, L returns to live. */
function useTimeMachineShortcuts(available: boolean): void {
  useEffect(() => {
    if (!available) return;
    function onKey(event: KeyboardEvent) {
      if (event.repeat || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      if (document.querySelector('[role="dialog"][data-state="open"], [role="menu"]')) return;
      const { toggle, setDay, day } = useTimeMachineStore.getState();
      const key = event.key.toLowerCase();
      if (key === "t") toggle();
      else if (key === "l" && day) setDay(null);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [available]);
}

/** Top bar ("Command Deck"). Design: src/assets/ims-os-topbar.html */
export function AppNavbar({ breadcrumbs, condensed = false, onMenuClick }: AppNavbarProps) {
  const openSetupGuide = useSetupGuideStore((state) => state.openChecklist);
  const past = useTimeMachineStore((s) => s.day !== null);
  const [themeOpen, setThemeOpen] = useState(false);
  useTimeMachineShortcuts(Boolean(useRelyableDashboardQuery().data));

  const today = useNavSummaryQuery().data?.items.find((item) => item.id === "tasks")?.progress;
  const percent = today?.total ? Math.floor((today.done / today.total) * 100) : 0;

  return (
    <div className="deck-wrap">
      <header
        className="deck"
        data-condensed={condensed ? "true" : "false"}
        data-past={past ? "true" : "false"}
      >
        <div className="deck-ctx">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="md:hidden"
            aria-label="Open navigation"
            onClick={onMenuClick}
          >
            <Menu />
          </Button>
          <nav aria-label="Breadcrumb" className="min-w-0">
            <ol className="deck-crumbs">
              {breadcrumbs.map((crumb, index) => {
                const isLast = index === breadcrumbs.length - 1;
                return (
                  <li key={`${crumb.label}-${index}`}>
                    {crumb.href && !isLast ? (
                      <Link to={crumb.href}>{crumb.label}</Link>
                    ) : (
                      <span aria-current={isLast ? "page" : undefined}>{crumb.label}</span>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>
          <DeckLiveChip />
        </div>

        <CommandBar />

        <div className="deck-right">
          <OrganisationSwitcher />
          <TimeMachineButton />
          <RelyableNavChip />
          <span className="deck-sep" aria-hidden />
          <ActionCentreButton />
          <NotificationBell />
          <AppearanceToggle />
          <UserMenu
            extraItems={
              <>
                <DropdownMenuItem onSelect={() => setThemeOpen(true)}>
                  <Palette />
                  Appearance and accent
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openSetupGuide()}>
                  <CircleHelp />
                  Setup guide
                </DropdownMenuItem>
              </>
            }
            renderTrigger={({ name, imageUrl }) => (
              <button
                type="button"
                className="deck-me"
                aria-label={
                  today?.total
                    ? `Open account menu, ${today.done} of ${today.total} tasks done today`
                    : "Open account menu"
                }
              >
                <svg viewBox="0 0 42 42" aria-hidden>
                  <circle className="deck-me-track" cx="21" cy="21" r="19" />
                  {percent > 0 ? (
                    <circle
                      className="deck-me-arc"
                      cx="21"
                      cy="21"
                      r="19"
                      pathLength={100}
                      strokeDasharray={`${percent} 100`}
                    />
                  ) : null}
                </svg>
                <UserAvatar name={name} imageUrl={imageUrl} className="size-8 rounded-full" />
              </button>
            )}
          />
          <ThemeSelector open={themeOpen} onOpenChange={setThemeOpen} />
        </div>
      </header>
    </div>
  );
}
