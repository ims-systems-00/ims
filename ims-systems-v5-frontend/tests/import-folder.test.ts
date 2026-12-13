import { describe, expect, it } from "vitest";
import {
  buildImportSelection,
  buildImportSelectionFromSource,
  emptyFolderPaths,
  IMPORT_MAX_FILES,
  IMPORT_MAX_FOLDERS,
  IMPORT_MAX_SCANNED_ENTRIES,
  ImportScanLimitError,
  readDroppedEntries,
  removeImportEntry,
  validateImportSelection,
} from "../src/modules/document-management/lib/import-folder";

function fakeFile(
  relativePath: string,
  size = 100
): File & { webkitRelativePath: string } {
  const basename = relativePath.split("/").pop() ?? relativePath;
  const file = new File(["x".repeat(size)], basename, {
    type: "application/octet-stream",
  }) as File & { webkitRelativePath: string };
  Object.defineProperty(file, "webkitRelativePath", {
    value: relativePath,
  });
  return file;
}

describe("buildImportSelection", () => {
  it("parses nested paths and folder prefixes", () => {
    const stats = buildImportSelection([
      fakeFile("Policies/HR/handbook.pdf"),
      fakeFile("Policies/IT/policy.docx"),
    ]);
    expect(stats.fileCount).toBe(2);
    expect(stats.folderPaths).toEqual(["Policies", "Policies/HR", "Policies/IT"]);
    expect(stats.entries[0]?.basename).toBe("handbook.pdf");
    expect(stats.entries[0]?.folderSegments).toEqual(["Policies", "HR"]);
  });

  it("skips hidden files", () => {
    const stats = buildImportSelection([
      fakeFile("Root/.DS_Store"),
      fakeFile("Root/visible.txt"),
    ]);
    expect(stats.fileCount).toBe(1);
    expect(stats.skippedHidden).toBe(1);
  });

  it("removes a file but keeps its folder", () => {
    const stats = buildImportSelection([
      fakeFile("Policies/HR/handbook.pdf"),
      fakeFile("Policies/IT/policy.docx"),
    ]);
    const next = removeImportEntry(stats, "Policies/IT/policy.docx");
    expect(next.fileCount).toBe(1);
    expect(next.totalBytes).toBe(100);
    expect(next.folderPaths).toEqual(["Policies", "Policies/HR", "Policies/IT"]);
    expect(next.entries[0]?.relativePath).toBe("Policies/HR/handbook.pdf");
  });
});

describe("validateImportSelection", () => {
  it("rejects empty selection", () => {
    const stats = buildImportSelection([]);
    const issue = validateImportSelection(stats, 0);
    expect(issue?.code).toBe("empty");
  });

  it("rejects too many files", () => {
    const files = Array.from({ length: IMPORT_MAX_FILES + 1 }, (_, i) =>
      fakeFile(`Root/f${i}.txt`)
    );
    const stats = buildImportSelection(files);
    const issue = validateImportSelection(stats, 0);
    expect(issue?.code).toBe("too_many_files");
  });

  it("rejects depth that exceeds remaining capacity", () => {
    const stats = buildImportSelection([
      fakeFile("A/B/C/file.txt"),
    ]);
    // Parent already at depth 18 → only 2 segments allowed; path has 3.
    const issue = validateImportSelection(stats, 18);
    expect(issue?.code).toBe("depth_exceeded");
  });
});

describe("empty folders", () => {
  const structure = buildImportSelectionFromSource({
    files: [],
    folders: ["Clients", "Clients/Acme", "Clients/Acme/Contracts", "Clients/Beta", ".git", "Clients/.cache"],
    skippedHidden: 0,
  });

  it("keeps a folder tree with no files", () => {
    expect(structure.fileCount).toBe(0);
    expect(structure.folderPaths).toEqual([
      "Clients",
      "Clients/Acme",
      "Clients/Beta",
      "Clients/Acme/Contracts",
    ]);
    expect(structure.skippedHidden).toBe(2);
    expect(validateImportSelection(structure, 0)).toBeNull();
  });

  it("lists folders that hold no files at any depth", () => {
    const mixed = buildImportSelectionFromSource({
      files: [{ file: fakeFile("Root/A/x.pdf"), relativePath: "Root/A/x.pdf" }],
      folders: ["Root", "Root/A", "Root/B", "Root/B/C"],
      skippedHidden: 0,
    });
    expect(emptyFolderPaths(mixed)).toEqual(["Root/B", "Root/B/C"]);
  });

  it("checks depth and count on folders, not only files", () => {
    expect(validateImportSelection(structure, 18)?.code).toBe("depth_exceeded");
    const many = buildImportSelectionFromSource({
      files: [],
      folders: Array.from({ length: IMPORT_MAX_FOLDERS + 1 }, (_, i) => `R/f${i}`),
      skippedHidden: 0,
    });
    expect(validateImportSelection(many, 0)?.code).toBe("too_many_folders");
  });
});

/** Minimal FileSystemEntry tree, as `webkitGetAsEntry()` returns. */
function dir(name: string, children: FileSystemEntry[]): FileSystemEntry {
  return {
    name,
    isDirectory: true,
    isFile: false,
    createReader: () => {
      // Browsers hand entries out in batches; the reader must call again until empty.
      const batches = [children.slice(0, 2), children.slice(2), []];
      return { readEntries: (ok: (e: FileSystemEntry[]) => void) => ok(batches.shift() ?? []) };
    },
  } as unknown as FileSystemEntry;
}
function file(name: string): FileSystemEntry {
  return {
    name,
    isDirectory: false,
    isFile: true,
    file: (ok: (f: File) => void) => ok(new File(["x"], name)),
  } as unknown as FileSystemEntry;
}

describe("readDroppedEntries", () => {
  it("reads empty folders and every batch of a large folder", async () => {
    const source = await readDroppedEntries([
      dir("Root", [dir("Empty", []), dir("Deep", [dir("Deeper", [])]), file("a.pdf"), file(".DS_Store")]),
    ]);
    expect(source.folders.sort()).toEqual(["Root", "Root/Deep", "Root/Deep/Deeper", "Root/Empty"]);
    expect(source.files.map((f) => f.relativePath)).toEqual(["Root/a.pdf"]);
    expect(source.skippedHidden).toBe(1);
  });

  it("stops on a huge tree", async () => {
    const huge = dir("Root", Array.from({ length: IMPORT_MAX_SCANNED_ENTRIES + 1 }, (_, i) => dir(`d${i}`, [])));
    await expect(readDroppedEntries([huge])).rejects.toBeInstanceOf(ImportScanLimitError);
  });
});

describe("readZip", () => {
  // A real archive written by `zip -r` (stored + deflated entries, empty folders).
  async function zipOf(entries: Array<[string, string?]>): Promise<File> {
    const { execFileSync } = await import("node:child_process");
    const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dirPath = mkdtempSync(join(tmpdir(), "zip-"));
    for (const [path, content] of entries) {
      if (content === undefined) mkdirSync(join(dirPath, path), { recursive: true });
      else writeFileSync(join(dirPath, path), content);
    }
    execFileSync("zip", ["-qr", "out.zip", ...entries.map(([p]) => p.split("/")[0]!)].filter((v, i, a) => a.indexOf(v) === i), { cwd: dirPath });
    return new File([readFileSync(join(dirPath, "out.zip"))], "out.zip");
  }

  it("keeps empty nested folders and file contents", async () => {
    const zip = await zipOf([
      ["Clients/Acme/Contracts"],
      ["Clients/Beta"],
      ["Clients/notes.txt", "hello ".repeat(200)],
    ]);
    const { readZip } = await import("../src/modules/document-management/lib/read-zip");
    const stats = buildImportSelectionFromSource(await readZip(zip));
    expect(stats.folderPaths).toEqual(["Clients", "Clients/Acme", "Clients/Beta", "Clients/Acme/Contracts"]);
    expect(stats.entries.map((e) => e.relativePath)).toEqual(["Clients/notes.txt"]);
    expect(await stats.entries[0]!.file.text()).toBe("hello ".repeat(200));
  });

  it("rejects something that is not a zip", async () => {
    const { readZip, ZipReadError } = await import("../src/modules/document-management/lib/read-zip");
    await expect(readZip(new File(["not a zip at all, just text here"], "x.zip"))).rejects.toBeInstanceOf(ZipReadError);
  });
});
