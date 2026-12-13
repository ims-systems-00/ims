import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiBlobRequest } = vi.hoisted(() => ({ apiBlobRequest: vi.fn() }));
vi.mock("@/shared/lib/http/client", () => ({ apiBlobRequest }));
vi.mock("@/modules/document-management/api/document-management", () => ({
  getNodeFileUrl: vi.fn(),
  getSignedCopyUrl: vi.fn(),
}));

import {
  documentFileSource,
  signedCopySource,
} from "@/modules/document-management/lib/document-files";

describe("document file sources read bytes from the API origin", () => {
  beforeEach(() => {
    apiBlobRequest.mockReset();
    apiBlobRequest.mockResolvedValue(new Blob([new Uint8Array([1, 2, 3])]));
  });

  it("streams the node's file from /content", async () => {
    const source = documentFileSource("repo1", {
      id: "node1",
      name: "Report",
      documentData: { storageInfo: { Name: "Report.pdf" } },
    } as never);
    const bytes = await source!.getBytes!();
    expect(apiBlobRequest).toHaveBeenCalledWith(
      "/document-repositories/repo1/nodes/node1/content"
    );
    expect(new Uint8Array(bytes)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("streams a signed copy from /signed-copy", async () => {
    const source = signedCopySource({
      id: "sig1",
      repositoryId: "repo1",
      documentNodeId: "node1",
      signedCopy: { Name: "Report (signed).pdf" },
    } as never);
    await source!.getBytes!();
    expect(apiBlobRequest).toHaveBeenCalledWith(
      "/document-repositories/repo1/nodes/node1/signatures/sig1/signed-copy"
    );
  });
});
