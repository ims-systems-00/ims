import { useLiveComplianceStream } from "../hooks/use-live-compliance-stream";

/**
 * Mounted once in the application shell. Opens the live stream for every
 * member: the sidebar needs it in all organisations. The server withholds
 * compliance events from users who cannot read Compliance. Renders nothing.
 */
export function LiveComplianceStream() {
  // Unit tests render the shell without an API; they test the hook directly.
  useLiveComplianceStream(import.meta.env.MODE !== "test");
  return null;
}
