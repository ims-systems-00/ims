import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => ({
  company: vi.fn(),
  training: vi.fn(),
  check: vi.fn(),
  refresh: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/modules/document-management/hooks/use-certificate-areas", () => ({
  useCertificateAreas: () => ["company", "training", "equipment"],
}));
vi.mock("@/modules/files", () => ({
  deleteStoredFile: mocks.remove,
  FileDropZone: ({ onUploaded }: { onUploaded: (m: unknown, f: File) => void }) => (
    <button
      type="button"
      onClick={() =>
        onUploaded({ Name: "iso.pdf", Key: "k", key: "k", Bucket: "b" }, new File(["x"], "iso.pdf"))
      }
    >
      upload
    </button>
  ),
}));
vi.mock("@/modules/tender/hooks/use-tender", () => ({
  useUpsertTenderCertificateMutation: () => ({ mutateAsync: mocks.company }),
}));
vi.mock("@/modules/training/hooks/use-training", () => ({
  useCreateRecordMutation: () => ({ mutateAsync: mocks.training }),
  usePeopleQuery: () => ({ data: [{ id: "p1", name: "Ann", status: "Active" }] }),
  useCompetenciesQuery: () => ({ data: [{ id: "c1", name: "First aid", archived: false }] }),
}));
vi.mock("@/modules/inventory/hooks/use-inventory", () => ({
  useRecordInventoryCheckMutation: () => ({ mutateAsync: mocks.check }),
  useInventoryAssetsQuery: () => ({
    data: { items: [{ id: "a1", tag: "T1", name: "Hoist", category: "Lifting" }] },
  }),
  useInventoryCategoriesQuery: () => ({
    data: [{ name: "Lifting", checks: [{ name: "LOLER", intervalMonths: 6 }] }],
  }),
  useInventorySettingsQuery: () => ({ data: { competentPersons: [] } }),
}));
vi.mock("@/modules/relyable/hooks/use-relyable", () => ({
  relyableKeys: { all: ["relyable"], dashboard: () => ["relyable", "dashboard"] },
  useRefreshRelyableMutation: () => ({ mutateAsync: mocks.refresh }),
}));

import { CertificateUploadDialog } from "@/modules/document-management/components/certificate-upload-dialog";

function open(onOpenChange = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <CertificateUploadDialog open onOpenChange={onOpenChange} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return onOpenChange;
}
const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByText(name));

function fillCompany() {
  type(/Certificate type/, "cert.iso9001");
  type(/Issue date/, "2026-01-01");
  type(/Expiry date/, "2099-01-01");
  click("upload");
}

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset().mockResolvedValue({});
  mocks.refresh.mockResolvedValue({
    rating: { before: 500, after: 540, band: "D", bandName: "At risk" },
  });
});
afterEach(cleanup);

describe("certificate upload", () => {
  it("saves a company certificate, rescoring before the success screen", async () => {
    open();
    fillCompany();
    click("Save certificate");
    expect(await screen.findByText("Certificate uploaded")).toBeTruthy();
    expect(screen.getByText("+40")).toBeTruthy();
    expect(mocks.company).toHaveBeenCalledWith(
      expect.objectContaining({ evidenceType: "cert.iso9001", expires: "2099-01-01", fileName: "iso.pdf" })
    );
    expect(screen.getByText("View certificate").getAttribute("href")).toBe("/tender?view=evidence");
  });

  it("needs every required field and a file", () => {
    open();
    click("Save certificate");
    expect(screen.getByText("Choose the certificate type")).toBeTruthy();
    expect(screen.getByText("Upload the certificate file")).toBeTruthy();
    expect(mocks.company).not.toHaveBeenCalled();
  });

  it("rejects an expired certificate", () => {
    open();
    fillCompany();
    type(/Expiry date/, "2026-01-02");
    vi.useFakeTimers({ now: new Date("2026-12-01T12:00:00"), toFake: ["Date"] });
    click("Save certificate");
    vi.useRealTimers();
    expect(screen.getByText("This certificate has expired")).toBeTruthy();
  });

  it("saves a person's certificate to Training", async () => {
    open();
    click("A person");
    type(/Person/, "p1");
    type(/Competency/, "c1");
    type(/Date completed/, "2026-01-01");
    click("upload");
    click("Save certificate");
    await screen.findByText("Certificate uploaded");
    expect(mocks.training).toHaveBeenCalledWith(
      expect.objectContaining({ personId: "p1", cid: "c1", fileId: "b::k" })
    );
  });

  it("saves an equipment certificate as a passed check", async () => {
    open();
    click("Equipment");
    type(/^Equipment/, "a1");
    type(/Passed check/, "LOLER");
    type(/Carried out by/, "Lab");
    type(/Date completed/, "2026-01-01");
    click("upload");
    click("Save certificate");
    await screen.findByText("Certificate uploaded");
    expect(mocks.check).toHaveBeenCalledWith(
      expect.objectContaining({ checkName: "LOLER", by: "Lab", result: "Pass", fileId: "b::k" })
    );
  });

  it("still succeeds when only the rating refresh fails", async () => {
    mocks.refresh.mockRejectedValue(new Error("down"));
    open();
    fillCompany();
    click("Save certificate");
    expect(await screen.findByText(/updates on the next Relyable sync/)).toBeTruthy();
  });

  it("shows no success when the save fails", async () => {
    mocks.company.mockRejectedValue(new Error("no"));
    open();
    fillCompany();
    click("Save certificate");
    await waitFor(() => expect(mocks.company).toHaveBeenCalled());
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(screen.queryByText("Certificate uploaded")).toBeNull();
  });

  it("removes an unsaved file on cancel", () => {
    const onOpenChange = open();
    click("upload");
    click("Cancel");
    expect(mocks.remove).toHaveBeenCalledWith({ key: "k", bucket: "b" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
