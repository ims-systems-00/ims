import { useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { AppSheet } from "@/shared/components/app-sheet";
import { EmptyState } from "@/shared/components/empty-state";
import { Button } from "@/shared/components/ui/button";
import {
  useMarkReadMutation,
  DRAWER_LIST_PARAMS,
  useMarkAllSentMutation,
  useNotificationsInfiniteQuery,
} from "../hooks/use-notifications";
import { useNotificationsUiStore } from "../store/use-notifications-ui-store";
import type { Notification } from "../types";
import { NotificationItem } from "./notification-item";
import { PageLoader } from "@/shared/components/ims-loader";

export function NotificationDrawer() {
  const navigate = useNavigate();
  const open = useNotificationsUiStore((state) => state.drawerOpen);
  const setDrawerOpen = useNotificationsUiStore((state) => state.setDrawerOpen);

  // Same query as the bell's badge (L26). Opened: refresh, then mark the
  // new ones as seen only once the list showing them has loaded.
  const listQuery = useNotificationsInfiniteQuery(DRAWER_LIST_PARAMS, true);
  const markAllSent = useMarkAllSentMutation();
  const unsentShown = listQuery.data?.pages[0]?.unsent ?? 0;
  const refetchList = listQuery.refetch;
  const openedAt = useRef<number | null>(null);
  const markedFor = useRef<number | null>(null);
  useEffect(() => {
    if (!open) {
      openedAt.current = null;
      return;
    }
    openedAt.current = Date.now();
    void refetchList();
  }, [open, refetchList]);
  const updatedAt = listQuery.dataUpdatedAt;
  const markSeen = markAllSent.mutate;
  useEffect(() => {
    const since = openedAt.current;
    if (!open || since === null || markedFor.current === since) return;
    // Only data fetched after opening: what the person is actually looking at.
    if (updatedAt < since || unsentShown === 0) return;
    markedFor.current = since;
    markSeen();
  }, [open, updatedAt, unsentShown, markSeen]);
  const markRead = useMarkReadMutation();

  const items =
    listQuery.data?.pages.flatMap((page) => page.items) ??
    ([] as Notification[]);

  async function handleSelect(
    notification: Notification,
    href: string | null
  ) {
    try {
      if (notification.read.status === "unread") {
        await markRead.mutateAsync(notification.id);
      }
    } catch {
      // Navigation still proceeds; badge refresh happens on invalidate.
    }
    setDrawerOpen(false);
    if (href) navigate(href);
  }

  return (
    <AppSheet
      open={open}
      onOpenChange={setDrawerOpen}
      title="Notifications"
      description="Alerts from across your organisation."
      className="sm:max-w-md"
    >
      {listQuery.isLoading ? (
        <PageLoader label="Loading notifications…" />
      ) : listQuery.isError ? (
        <EmptyState
          title="Unable to load notifications"
          description="Try again in a moment."
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="No notifications yet"
          description="When something needs your attention, it will show up here."
        />
      ) : (
        <div className="space-y-1">
          {items.map((notification) => (
            <NotificationItem
              key={notification.id}
              notification={notification}
              pending={markRead.isPending}
              onSelect={(item, href) => void handleSelect(item, href)}
            />
          ))}
          {listQuery.hasNextPage ? (
            <div className="pt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full"
                disabled={listQuery.isFetchingNextPage}
                onClick={() => void listQuery.fetchNextPage()}
              >
                {listQuery.isFetchingNextPage ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : null}
                Load more
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </AppSheet>
  );
}
