import { useState } from "react";
import { ChangedHighlighter } from "@/shared/components/changed-highlighter";
import { Outlet, useLocation } from "react-router-dom";
import {
  breadcrumbsForPath,
  navigationSections,
} from "@/shared/navigation";
import { NotificationPopupQueue } from "@/modules/notifications";
import {
  AliceChatPanel,
  AliceChatSheet,
  FloatingAliceButton,
} from "@/modules/ai";
import { SetupGuideHost } from "@/modules/setup-guide";
import {
  AliceTaskSheet,
  LiveComplianceStream,
  SignInActionSummary,
} from "@/modules/live-compliance";
import { TimeMachineHost } from "@/modules/time-machine";
import { AppNavbar } from "./app-navbar";
import { AppSidebar } from "./app-sidebar";
import { MainContent } from "./page-header";
import { useIsDesktop } from "./use-is-desktop";
import { useSidebarPreferences, useSidebarShortcut } from "./use-sidebar-preferences";

/**
 * Reusable authenticated application shell.
 * Business modules render via <Outlet /> and must not own this layout.
 */
export function ApplicationShell() {
  const { pathname } = useLocation();
  const { collapsed, setCollapsed } = useSidebarPreferences();
  const isDesktop = useIsDesktop();
  useSidebarShortcut();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [condensed, setCondensed] = useState(false);
  const breadcrumbs = breadcrumbsForPath(pathname, navigationSections);

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      <AppSidebar
        pathname={pathname}
        collapsed={collapsed && isDesktop}
        mobileOpen={mobileOpen}
        onCollapsedChange={setCollapsed}
        onMobileOpenChange={setMobileOpen}
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <AppNavbar
          breadcrumbs={breadcrumbs}
          condensed={condensed}
          onMenuClick={() => setMobileOpen(true)}
        />
        <main
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-5 md:px-6 md:py-6"
          onScroll={(event) => {
            // The gap stops flicker: condensing itself changes the scroll range.
            const top = event.currentTarget.scrollTop;
            setCondensed((value) => (value ? top > 4 : top > 24));
          }}
        >
          <MainContent>
            <Outlet />
          </MainContent>
        </main>
        <TimeMachineHost />
      </div>
      <NotificationPopupQueue />
      <AliceChatPanel />
      <AliceChatSheet />
      <FloatingAliceButton />
      <SetupGuideHost />
      <LiveComplianceStream />
      <ChangedHighlighter />
      <SignInActionSummary />
      <AliceTaskSheet />
    </div>
  );
}
