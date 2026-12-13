import { useNotificationsUiStore } from "../store/use-notifications-ui-store";

/**
 * Opens the notifications drawer. The drawer marks the new ones as seen once
 * its list has loaded (L26), so the badge never clears before you see them.
 */
export function useOpenNotifications(): () => void {
  const setDrawerOpen = useNotificationsUiStore((state) => state.setDrawerOpen);
  return () => setDrawerOpen(true);
}
