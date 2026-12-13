const OFFICE_ONLINE_EMBED = "https://view.officeapps.live.com/op/embed.aspx";

/**
 * True when Microsoft's viewer can fetch `url`: a public http(s) address, not
 * a blob: URL or a local / private-network host (dev storage).
 */
export function canUseOfficeOnline(url: string | undefined): url is string {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "0.0.0.0" ||
    host === "[::1]" ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    !host.includes(".")
  ) {
    return false;
  }
  return true;
}

export function officeOnlineEmbedUrl(url: string): string {
  return `${OFFICE_ONLINE_EMBED}?src=${encodeURIComponent(url)}`;
}
