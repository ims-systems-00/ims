import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import * as api from "@/modules/growth/api/engine";
import { PublicPassportPage, SharedPassportPage, TrustCentrePage, VerifyPassportPage } from "@/modules/growth";
// Real responses from the backend (seeded through its HTTP API).
import fixture from "./fixtures/growth-passport-api.json";
import trustFixture from "./fixtures/growth-engine-api.json";

const F = fixture as unknown as {
  owner: Awaited<ReturnType<typeof api.getPassport>>;
  public: Awaited<ReturnType<typeof api.getPublicPassport>>;
  shared: Awaited<ReturnType<typeof api.getSharedPassport>>;
  verdict: Awaited<ReturnType<typeof api.verifyPassport>>;
};

const show = (path: string, route: string, el: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={el} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe("Compliance Passport", () => {
  beforeEach(() => {
    vi.spyOn(api, "getPassport").mockResolvedValue(F.owner);
    vi.spyOn(api, "passportReport").mockResolvedValue({ token: "t", verifyUrl: "https://app.example/passport/verify/t", view: F.public.view });
    vi.spyOn(api, "getTrust").mockResolvedValue((trustFixture as { trust: Awaited<ReturnType<typeof api.getTrust>> }).trust);
    vi.spyOn(api, "getGrowthSetup").mockRejectedValue(new Error("not needed"));
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("public page shows the data page, stamps and locked sections with a request form", async () => {
    vi.spyOn(api, "getPublicPassport").mockResolvedValue(F.public);
    const ask = vi.spyOn(api, "requestPassportAccess").mockResolvedValue({ received: true });
    show("/passport/demo-organisation", "/passport/:slug", <PublicPassportPage />);
    expect(await screen.findByRole("heading", { name: F.public.view.identity.name })).toBeTruthy();
    expect(screen.getByText(F.public.view.identity.passportNo)).toBeTruthy();
    expect(screen.getByLabelText("Machine-readable lines").textContent).toContain(F.public.view.mrz[0]);
    expect(screen.getAllByRole("img", { name: /ISO 9001/ }).length).toBeGreaterThan(0);
    // Insurance and entries are shared by link only.
    expect(screen.getByText("Insurance")).toBeTruthy();
    expect(screen.queryByText(/£10m cover/)).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Request access" })[0]!);
    const dialog = await screen.findByRole("dialog", { name: "Request access" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    expect(within(dialog).getByRole("alert").textContent).toMatch(/name, work email and organisation/);
    fireEvent.change(within(dialog).getByLabelText("Your name"), { target: { value: "Kim" } });
    fireEvent.change(within(dialog).getByLabelText("Work email"), { target: { value: "kim@buyer.example" } });
    fireEvent.change(within(dialog).getByLabelText("Organisation"), { target: { value: "Buyer Ltd" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(ask).toHaveBeenCalledWith("demo-organisation", expect.objectContaining({ name: "Kim", company: "Buyer Ltd", audience: "buyer" })));
    expect(await within(dialog).findByText("Request sent")).toBeTruthy();
  });

  it("private link shows who it is for and the cover amounts", async () => {
    vi.spyOn(api, "getSharedPassport").mockResolvedValue(F.shared);
    show("/passport/s/abc", "/passport/s/:token", <SharedPassportPage />);
    expect(await screen.findByText(F.shared.share.name)).toBeTruthy();
    expect(screen.getAllByText(/£10m cover/).length).toBeGreaterThan(0);
    expect(screen.getByText("Entries")).toBeTruthy();
  });

  it("a withdrawn link explains itself", async () => {
    vi.spyOn(api, "getSharedPassport").mockRejectedValue(new Error("This passport link has expired or been withdrawn."));
    show("/passport/s/gone", "/passport/s/:token", <SharedPassportPage />);
    expect(await screen.findByText("This link isn’t available")).toBeTruthy();
    expect(screen.getByText(/expired or been withdrawn/)).toBeTruthy();
  });

  it("check page confirms a genuine copy, and takes a pasted link", async () => {
    const verify = vi.spyOn(api, "verifyPassport").mockResolvedValue(F.verdict);
    show("/passport/verify/tok123", "/passport/verify/:token?", <VerifyPassportPage />);
    expect(await screen.findByText("Genuine and current")).toBeTruthy();
    expect(verify).toHaveBeenCalledWith("tok123");
    fireEvent.change(screen.getByLabelText("Verification link or code"), { target: { value: "https://app.example/passport/verify/other.code?x=1" } });
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    await waitFor(() => expect(verify).toHaveBeenCalledWith("other.code"));
  });

  it("owner tab switches views, sets section visibility and answers requests", async () => {
    const save = vi.spyOn(api, "updatePassportSettings").mockResolvedValue(F.owner);
    const decide = vi.spyOn(api, "decidePassportRequest").mockResolvedValue({ status: "sent", link: { url: "https://app.example/passport/s/x", emailed: true } });
    show("/growth/trust?tab=passport", "/growth/trust", <TrustCentrePage />);
    expect(await screen.findByRole("heading", { name: "Who sees what" })).toBeTruthy();
    // The preview carries the signed check code, so a saved image can be verified.
    expect(await screen.findByText("Check this copy")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Download image/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Passport", selected: true })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Insurance" })).getByRole("radio", { name: "Off" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ sections: { insurance: "off" } }, expect.anything()));
    fireEvent.click(screen.getByRole("tab", { name: "Private link view" }));
    expect(screen.getAllByText(/£10m cover/).length).toBeGreaterThan(0);
    const open = F.owner.requests.find((r) => r.status === "open")!;
    expect(screen.getByText(open.company)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send link" }));
    await waitFor(() => expect(decide).toHaveBeenCalledWith(open.id, "sent"));
  });
});
