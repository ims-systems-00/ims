import { useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { useNotificationBadge } from "../hooks/use-notifications";
import { useOpenNotifications } from "../hooks/use-open-notifications";
import { NotificationDrawer } from "./notification-drawer";

export function NotificationBell() {
  const openDrawer = useOpenNotifications();
  const { count, loaded } = useNotificationBadge();
  const previous = useRef<number | null>(null);
  const [ringing, setRinging] = useState(false);
  useEffect(() => {
    if (!loaded) return;
    // Ring for new arrivals, not for the count found on load.
    if (previous.current !== null && count > previous.current) setRinging(true);
    previous.current = count;
  }, [count, loaded]);
  const badge =
    count > 99 ? "99+" : count > 0 ? String(count) : null;

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={
          badge
            ? `Notifications, ${count} new`
            : "Notifications"
        }
        className={cn("deck-bell relative", ringing && "is-ringing")}
        onAnimationEnd={() => setRinging(false)}
        onClick={openDrawer}
      >
        <Bell className="size-4" />
        {badge ? (
          <span
            key={badge}
            className={cn(
              "deck-badge absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full",
              "bg-destructive px-1 text-[0.625rem] font-semibold leading-none text-destructive-foreground"
            )}
          >
            {badge}
          </span>
        ) : null}
      </Button>
      <NotificationDrawer />
    </>
  );
}
