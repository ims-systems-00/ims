import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { SidebarBrand } from "@/shared/layout/sidebar-brand";
import {
  durableLogoSrc,
  isExpiringSignedUrl,
} from "@/modules/organisation/lib/logo-url";

describe("organisation logo URL (L32)", () => {
  it("recognises expiring signed URLs", () => {
    expect(
      isExpiringSignedUrl(
        "https://b.s3.eu-west-2.amazonaws.com/logo.png?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=300&X-Amz-Signature=abc"
      )
    ).toBe(true);
    expect(isExpiringSignedUrl("http://localhost:4000/api/v1/files/object?bucket=b&key=k&exp=1&sig=x")).toBe(true);
    expect(isExpiringSignedUrl("https://cdn.example.com/logo.png")).toBe(false);
    expect(isExpiringSignedUrl("data:image/png;base64,AAAA")).toBe(false);
    expect(isExpiringSignedUrl(null)).toBe(false);
  });

  it("keeps only durable stored sources", () => {
    expect(durableLogoSrc("https://cdn.example.com/logo.png")).toBe("https://cdn.example.com/logo.png");
    expect(durableLogoSrc("https://x/logo.png?X-Amz-Signature=abc")).toBeNull();
    expect(durableLogoSrc("  ")).toBeNull();
  });
});

describe("SidebarBrand logo retry (L32)", () => {
  afterEach(cleanup);

  function renderBrand(onLogoError?: () => void, logoUrl = "https://x/logo.png?X-Amz-Signature=1") {
    return render(
      <MemoryRouter>
        <SidebarBrand logoUrl={logoUrl} organisationName="Acme" onLogoError={onLogoError} />
      </MemoryRouter>
    );
  }

  it("asks for a fresh URL before hiding a logo that failed to load", () => {
    const refresh = vi.fn();
    renderBrand(refresh);
    fireEvent.error(screen.getByAltText("Acme logo"));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByAltText("Acme logo")).toBeInTheDocument();
    fireEvent.error(screen.getByAltText("Acme logo"));
    fireEvent.error(screen.getByAltText("Acme logo"));
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(screen.queryByAltText("Acme logo")).not.toBeInTheDocument();
    expect(screen.getByText("iMS OS")).toBeInTheDocument();
  });

  it("hides at once when no fresh URL can be signed", () => {
    renderBrand(undefined, "https://cdn.example.com/logo.png");
    fireEvent.error(screen.getByAltText("Acme logo"));
    expect(screen.queryByAltText("Acme logo")).not.toBeInTheDocument();
  });
});
