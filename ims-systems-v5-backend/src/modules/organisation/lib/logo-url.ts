/**
 * L32 (release 4 Dec 2026: "the organisation logo disappears after a few
 * hours"). Uploads used to store the 5-minute signed view URL as `logoSrc`;
 * once it expired every surface fell back to a dead link. With `logoStorage`
 * (bucket + key) known, a fresh URL is signed on demand, so an expiring URL
 * must never be stored or used as a fallback.
 */

/** True for a presigned / time-limited object URL (S3 SigV4/V2, local handler). */
export function isExpiringSignedUrl(url: string | null | undefined): boolean {
  const value = url?.trim();
  if (!value || value.startsWith("data:")) return false;
  try {
    const params = new URL(value).searchParams;
    return (
      params.has("X-Amz-Signature") ||
      params.has("X-Amz-Expires") ||
      (params.has("Signature") && params.has("Expires")) ||
      (params.has("sig") && params.has("exp"))
    );
  } catch {
    return false;
  }
}

/** The `logoSrc` worth keeping: none when it is an expiring signed URL. */
export function durableLogoSrc(logoSrc: string | null | undefined): string | null {
  const value = logoSrc?.trim() || null;
  return value && !isExpiringSignedUrl(value) ? value : null;
}

/**
 * Bucket and key behind a signed object URL, for logos stored before
 * logoStorage existed. Handles S3 virtual-hosted and path-style URLs and the
 * local file handler (`?bucket=&key=`). Null when it cannot tell.
 */
export function storageFromSignedUrl(
  url: string | null | undefined
): { bucket: string; key: string } | null {
  if (!isExpiringSignedUrl(url)) return null;
  try {
    const parsed = new URL(url!.trim());
    const qBucket = parsed.searchParams.get("bucket");
    const qKey = parsed.searchParams.get("key");
    if (qBucket && qKey) return { bucket: qBucket, key: qKey };
    const path = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    const host = parsed.hostname.toLowerCase();
    const virtual = /^(.+)\.s3[.-]([a-z0-9-]+\.)?amazonaws\.com$/.exec(host);
    if (virtual?.[1] && path) return { bucket: virtual[1], key: path };
    if (/^s3[.-]([a-z0-9-]+\.)?amazonaws\.com$/.test(host)) {
      const [bucket, ...rest] = path.split("/");
      if (bucket && rest.length) return { bucket, key: rest.join("/") };
    }
    return null;
  } catch {
    return null;
  }
}
