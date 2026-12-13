/** Client-side limits for nested folder import (aligned with DM zip / File Handler). */
export const IMPORT_MAX_FILES = 200;
export const IMPORT_MAX_TOTAL_BYTES = 250 * 1024 * 1024;
export const IMPORT_MAX_FILE_BYTES = 25 * 1024 * 1024;
export const IMPORT_MAX_FOLDER_DEPTH = 20;
export const IMPORT_FILE_BATCH_SIZE = 50;
export const IMPORT_MAX_FOLDERS = 1000;
/** Stop walking a picked/dropped tree past this many entries (e.g. a home folder). */
export const IMPORT_MAX_SCANNED_ENTRIES = 10_000;

export type ImportFileEntry = {
  file: File;
  /** Folder segments relative to the selected root (excludes basename). */
  folderSegments: string[];
  /** Display / storage basename. */
  basename: string;
  relativePath: string;
};

export type ImportSelectionStats = {
  entries: ImportFileEntry[];
  folderPaths: string[];
  fileCount: number;
  folderCount: number;
  totalBytes: number;
  skippedHidden: number;
};

function splitRelativePath(relativePath: string): {
  segments: string[];
  basename: string;
} | null {
  const normalized = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length < 2) {
    // Directory picker always includes the root folder name; lone basename is unexpected.
    if (parts.length === 1) {
      return { segments: [], basename: parts[0]! };
    }
    return null;
  }
  const basename = parts[parts.length - 1]!;
  const segments = parts.slice(0, -1);
  return { segments, basename };
}

function isHiddenPath(segments: string[], basename: string): boolean {
  return (
    basename.startsWith(".") ||
    segments.some((segment) => segment.startsWith("."))
  );
}

/** A file plus its path from the selected root, e.g. "Policies/HR/a.pdf". */
export type ImportSourceFile = { file: File; relativePath: string };

/** Everything read from the device: files and every folder, empty ones included. */
export type ImportSource = {
  files: ImportSourceFile[];
  /** Folder paths from the selected root, e.g. "Policies/HR". */
  folders: string[];
  skippedHidden: number;
};

function addPrefixes(target: Set<string>, segments: string[]) {
  for (let i = 1; i <= segments.length; i += 1) {
    target.add(segments.slice(0, i).join("/"));
  }
}

function folderSegments(path: string): string[] {
  return path.replace(/\\/g, "/").split("/").filter(Boolean);
}

/**
 * Build import entries from a directory FileList (`webkitdirectory`). That
 * list holds files only, so pass `folders` to keep folders with no files.
 * Skips hidden/junk paths (e.g. `.DS_Store`).
 */
export function buildImportSelection(
  list: FileList | File[],
  folders: string[] = []
): ImportSelectionStats {
  return buildImportSelectionFromSource({
    files: Array.from(list).map((file) => ({
      file,
      relativePath:
        (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
        file.name,
    })),
    folders,
    skippedHidden: 0,
  });
}

export function buildImportSelectionFromSource(
  source: ImportSource
): ImportSelectionStats {
  const entries: ImportFileEntry[] = [];
  const folderPathSet = new Set<string>();
  let skippedHidden = source.skippedHidden;
  let totalBytes = 0;

  for (const folder of source.folders) {
    const segments = folderSegments(folder);
    if (segments.length === 0) continue;
    if (segments.some((segment) => segment.startsWith("."))) {
      skippedHidden += 1;
      continue;
    }
    addPrefixes(folderPathSet, segments);
  }

  for (const { file, relativePath } of source.files) {
    const parsed = splitRelativePath(relativePath);
    if (!parsed) continue;
    if (isHiddenPath(parsed.segments, parsed.basename)) {
      skippedHidden += 1;
      continue;
    }
    // Accumulate every prefix folder path for ensure order.
    addPrefixes(folderPathSet, parsed.segments);
    totalBytes += file.size;
    entries.push({
      file,
      folderSegments: parsed.segments,
      basename: parsed.basename,
      relativePath,
    });
  }

  const folderPaths = sortFolderPaths(Array.from(folderPathSet));

  return {
    entries,
    folderPaths,
    fileCount: entries.length,
    folderCount: folderPaths.length,
    totalBytes,
    skippedHidden,
  };
}

/** Folders in the selection that contain no files at any depth. */
export function emptyFolderPaths(stats: ImportSelectionStats): string[] {
  const withFiles = new Set<string>();
  for (const entry of stats.entries) {
    addPrefixes(withFiles, entry.folderSegments);
  }
  return stats.folderPaths.filter((path) => !withFiles.has(path));
}

function sortFolderPaths(paths: string[]): string[] {
  return [...paths].sort((a, b) => {
    const depthA = a.split("/").length;
    const depthB = b.split("/").length;
    if (depthA !== depthB) return depthA - depthB;
    return a.localeCompare(b);
  });
}

/**
 * Drop one file from a selection. Its folders stay: they exist on the device,
 * and the import recreates the structure even where no file is left.
 */
export function removeImportEntry(
  stats: ImportSelectionStats,
  relativePath: string
): ImportSelectionStats {
  const entries = stats.entries.filter(
    (entry) => entry.relativePath !== relativePath
  );
  return {
    ...stats,
    entries,
    fileCount: entries.length,
    totalBytes: entries.reduce((sum, entry) => sum + entry.file.size, 0),
  };
}

export type ImportValidationIssue = {
  code:
    | "empty"
    | "too_many_files"
    | "too_many_folders"
    | "total_too_large"
    | "file_too_large"
    | "depth_exceeded"
    | "name_too_long";
  message: string;
};

/**
 * Hard-stop validation before any upload. `parentPathLength` is the number of
 * ancestors of the current location (0 at repo root).
 */
export function validateImportSelection(
  stats: ImportSelectionStats,
  parentPathLength: number
): ImportValidationIssue | null {
  if (stats.fileCount === 0 && stats.folderCount === 0) {
    return {
      code: "empty",
      message:
        stats.skippedHidden > 0
          ? "Nothing to import (hidden files and folders were skipped)."
          : "Select a folder to import.",
    };
  }
  if (stats.folderCount > IMPORT_MAX_FOLDERS) {
    return {
      code: "too_many_folders",
      message: `Import is limited to ${IMPORT_MAX_FOLDERS} folders (selected ${stats.folderCount}).`,
    };
  }
  if (stats.fileCount > IMPORT_MAX_FILES) {
    return {
      code: "too_many_files",
      message: `Import is limited to ${IMPORT_MAX_FILES} files (selected ${stats.fileCount}).`,
    };
  }
  if (stats.totalBytes > IMPORT_MAX_TOTAL_BYTES) {
    return {
      code: "total_too_large",
      message: `Import is limited to ${Math.round(IMPORT_MAX_TOTAL_BYTES / (1024 * 1024))} MiB total.`,
    };
  }
  const oversized = stats.entries.find(
    (entry) => entry.file.size > IMPORT_MAX_FILE_BYTES
  );
  if (oversized) {
    return {
      code: "file_too_large",
      message: `"${oversized.basename}" exceeds the ${Math.round(IMPORT_MAX_FILE_BYTES / (1024 * 1024))} MiB per-file limit.`,
    };
  }
  const maxSegments = IMPORT_MAX_FOLDER_DEPTH - parentPathLength;
  const tooDeep = stats.folderPaths.find(
    (path) => path.split("/").length > maxSegments
  );
  if (tooDeep || maxSegments < 1) {
    return {
      code: "depth_exceeded",
      message: `Import would exceed the maximum folder depth of ${IMPORT_MAX_FOLDER_DEPTH}.`,
    };
  }
  for (const entry of stats.entries) {
    if (entry.basename.length > 255) {
      return {
        code: "name_too_long",
        message: `File name is too long: "${entry.basename.slice(0, 40)}…"`,
      };
    }
  }
  for (const path of stats.folderPaths) {
    const segment = path.slice(path.lastIndexOf("/") + 1);
    if (segment.length > 255) {
      return {
        code: "name_too_long",
        message: `Folder name is too long: "${segment.slice(0, 40)}…"`,
      };
    }
  }
  return null;
}

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/** Detect directory-picker support (Chrome/Edge/Safari; limited elsewhere). */
export function supportsDirectoryPicker(): boolean {
  if (typeof document === "undefined") return false;
  const input = document.createElement("input");
  input.type = "file";
  return "webkitdirectory" in input || "directory" in input;
}

/* ---------------- reading folder trees from the device ---------------- */

export class ImportScanLimitError extends Error {
  constructor() {
    super(
      `This folder has more than ${IMPORT_MAX_SCANNED_ENTRIES.toLocaleString()} items. Choose a smaller folder.`
    );
  }
}

type DirectoryHandle = {
  kind: "directory";
  name: string;
  values(): AsyncIterable<DirectoryHandle | FileHandle>;
};
type FileHandle = { kind: "file"; name: string; getFile(): Promise<File> };
type PickerWindow = Window & {
  showDirectoryPicker?: (options?: { mode?: "read" }) => Promise<DirectoryHandle>;
};

function newScan() {
  const source: ImportSource = { files: [], folders: [], skippedHidden: 0 };
  let seen = 0;
  return {
    source,
    /** Counts an entry; false when it is hidden and must be skipped. */
    admit(name: string): boolean {
      seen += 1;
      if (seen > IMPORT_MAX_SCANNED_ENTRIES) throw new ImportScanLimitError();
      if (name.startsWith(".")) {
        source.skippedHidden += 1;
        return false;
      }
      return true;
    },
  };
}

/**
 * The directory picker that lists folders as well as files (Chromium only;
 * needs https or localhost). `<input webkitdirectory>` lists files only, so
 * empty folders are lost there.
 */
export function supportsFolderTreePicker(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as PickerWindow).showDirectoryPicker === "function"
  );
}

/** Ask for a folder and read its whole tree. Null when the user cancels. */
export async function pickFolderTree(): Promise<ImportSource | null> {
  const picker = (window as PickerWindow).showDirectoryPicker;
  if (!picker) return null;
  let root: DirectoryHandle;
  try {
    root = await picker.call(window, { mode: "read" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
  const scan = newScan();
  async function walk(dir: DirectoryHandle, path: string) {
    scan.source.folders.push(path);
    for await (const child of dir.values()) {
      if (!scan.admit(child.name)) continue;
      const childPath = `${path}/${child.name}`;
      if (child.kind === "directory") await walk(child, childPath);
      else scan.source.files.push({ file: await child.getFile(), relativePath: childPath });
    }
  }
  await walk(root, root.name);
  return scan.source;
}

/**
 * Entries of a drop. Must be called inside the drop handler: the browser
 * empties the item list once the event returns.
 */
export function droppedEntries(items: DataTransferItemList): FileSystemEntry[] {
  return Array.from(items)
    .filter((item) => item.kind === "file")
    .map((item) => item.webkitGetAsEntry?.())
    .filter((entry): entry is FileSystemEntry => Boolean(entry));
}

function readBatch(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

function entryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

/** Read dropped folders (and loose files) with their full tree, empty folders included. */
export async function readDroppedEntries(
  entries: FileSystemEntry[]
): Promise<ImportSource> {
  const scan = newScan();
  async function walk(entry: FileSystemEntry, path: string) {
    if (entry.isDirectory) {
      scan.source.folders.push(path);
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      // readEntries returns at most ~100 entries per call; read until empty.
      for (let batch = await readBatch(reader); batch.length; batch = await readBatch(reader)) {
        for (const child of batch) {
          if (scan.admit(child.name)) await walk(child, `${path}/${child.name}`);
        }
      }
    } else if (entry.isFile) {
      scan.source.files.push({
        file: await entryFile(entry as FileSystemFileEntry),
        relativePath: path,
      });
    }
  }
  for (const entry of entries) {
    if (scan.admit(entry.name)) await walk(entry, entry.name);
  }
  return scan.source;
}
