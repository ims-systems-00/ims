import { describe, expect, it } from "vitest";
import { EMAIL_LOGO_URL_TTL_SECONDS } from "../src/modules/organisation/adapters/email-branding.adapter";
import { durableLogoSrc, isExpiringSignedUrl, storageFromSignedUrl } from "../src/modules/organisation/lib/logo-url";

describe("organisation logo URL (L32)", () => {
  it("recognises expiring signed URLs", () => {
    expect(isExpiringSignedUrl("https://b.s3.amazonaws.com/l.png?X-Amz-Expires=300&X-Amz-Signature=x")).toBe(true);
    expect(isExpiringSignedUrl("https://b.s3.amazonaws.com/l.png?AWSAccessKeyId=a&Expires=1&Signature=x")).toBe(true);
    expect(isExpiringSignedUrl("http://localhost:4000/files/object?bucket=b&key=k&exp=1&sig=x")).toBe(true);
    expect(isExpiringSignedUrl("https://cdn.example.com/logo.png")).toBe(false);
    expect(isExpiringSignedUrl("data:image/png;base64,AAAA")).toBe(false);
    expect(durableLogoSrc("https://cdn.example.com/logo.png")).toBe("https://cdn.example.com/logo.png");
    expect(durableLogoSrc("https://x/l.png?X-Amz-Signature=x")).toBeNull();
  });

  it("email logo links stay within the 7-day presign limit", () => {
    expect(EMAIL_LOGO_URL_TTL_SECONDS).toBeLessThanOrEqual(7 * 24 * 60 * 60);
  });
});

describe("storageFromSignedUrl (L32 backfill)", () => {
  it("recovers bucket and key from S3 and local signed URLs", () => {
    expect(
      storageFromSignedUrl("https://org-b.s3.eu-west-2.amazonaws.com/general/a%20b.png?X-Amz-Signature=x")
    ).toEqual({ bucket: "org-b", key: "general/a b.png" });
    expect(storageFromSignedUrl("https://s3.eu-west-2.amazonaws.com/org-b/general/l.png?X-Amz-Signature=x")).toEqual({
      bucket: "org-b",
      key: "general/l.png",
    });
    expect(storageFromSignedUrl("http://localhost:4000/f?bucket=b&key=general/l.png&exp=1&sig=x")).toEqual({
      bucket: "b",
      key: "general/l.png",
    });
    expect(storageFromSignedUrl("https://cdn.example.com/l.png")).toBeNull();
  });
});
