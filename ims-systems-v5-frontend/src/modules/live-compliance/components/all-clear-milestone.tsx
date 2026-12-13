import { useMilestone } from "@/shared/celebrate";
import { useActionCentreQuery } from "../hooks/use-live-compliance";
import { useLiveComplianceEnabled } from "../lib/action-centre";

/**
 * Organisation-wide "All clear" big moment: fires when nothing is overdue or
 * failing anywhere, the first time it happens while an admin is watching.
 * The backend downgrades `scope: "all"` to "mine" for non-admins, so this only
 * arms when the response really is org-wide (the personal variant lives in
 * the navbar Action Centre button). Renders nothing.
 */
export function AllClearMilestone() {
  const enabled = useLiveComplianceEnabled() && import.meta.env.MODE !== "test";
  const query = useActionCentreQuery("all", enabled);
  const data = query.data;
  const orgWide = data?.scope === "all";

  useMilestone(enabled && orgWide && data ? data.counts.now === 0 : undefined, {
    id: "all-clear-org",
    title: "All clear",
    text: "Nothing is overdue anywhere in your organisation. iMS OS will tell you before anything lapses.",
    medal: "✓",
  });

  return null;
}
