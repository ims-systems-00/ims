/**
 * L32 (release 4 Dec 2026: "the organisation logo disappears after a few
 * hours"). Uploads stored the 5-minute signed view URL as `logoSrc`; once it
 * expired the sidebar hid the logo for good. A logo with `logoStorage` is
 * re-signed on demand, so an expiring URL is never stored or used.
 * Mirrors ims-systems-v5-backend/src/modules/organisation/lib/logo-url.ts.
 */

/** True for a presigned / time-limited object URL (S3 SigV4/V2, local handler). */
export function isExpiringSignedUrl(url: string | null | undefined): boolean {
  const value = url?.trim();
  if (!value || value.startsWith("data:")) return false;
  try {
    const params = new URL(value, "http://localhost").searchParams;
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

/** The stored `logoSrc` worth showing: none when it is an expiring signed URL. */
export function durableLogoSrc(logoSrc: string | null | undefined): string | null {
  const value = logoSrc?.trim() || null;
  return value && !isExpiringSignedUrl(value) ? value : null;
}
