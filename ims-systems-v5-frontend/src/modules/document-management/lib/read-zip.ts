/**
 * Minimal zip reader for folder import. Zip archives record empty folders,
 * which the browser's file-only folder picker cannot see. Handles stored and
 * deflated entries (what Windows, macOS and `zip` write); no encryption or zip64.
 */
import {
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MAX_SCANNED_ENTRIES,
  IMPORT_MAX_TOTAL_BYTES,
  type ImportSource,
} from "./import-folder";

export class ZipReadError extends Error {}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export function isZipFile(file: File): boolean {
  return /\.zip$/i.test(file.name);
}

function findEndOfCentralDirectory(view: DataView): number {
  // The record is 22 bytes plus a comment of up to 65535 bytes.
  const stop = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let i = view.byteLength - 22; i >= stop; i -= 1) {
    if (view.getUint32(i, true) === EOCD) return i;
  }
  throw new ZipReadError("This is not a valid .zip file.");
}

/** Safe folder/file path segments, or null for paths that must not be imported. */
function pathSegments(name: string): string[] | null {
  const parts = name.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.some((p) => p === "." || p === "..")) return null;
  // macOS Archive Utility adds resource-fork copies under __MACOSX.
  if (parts[0] === "__MACOSX") return null;
  return parts;
}

async function inflate(data: Uint8Array, expected: number): Promise<Uint8Array> {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  }).pipeThrough(new DecompressionStream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>);
  const reader = stream.getReader();
  const out = new Uint8Array(expected);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // Never trust the declared size: stop a zip bomb as soon as it overflows.
    if (length + value.length > expected) {
      await reader.cancel();
      throw new ZipReadError("The .zip file is damaged (an entry is larger than declared).");
    }
    out.set(value, length);
    length += value.length;
  }
  if (length !== expected) throw new ZipReadError("The .zip file is damaged.");
  return out;
}

export async function readZip(zip: File): Promise<ImportSource> {
  const buffer = await zip.arrayBuffer();
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 22) throw new ZipReadError("This is not a valid .zip file.");
  const end = findEndOfCentralDirectory(view);
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  if (count === 0xffff || offset === 0xffffffff) {
    throw new ZipReadError("This .zip uses the zip64 format, which is not supported. Make a smaller .zip.");
  }
  if (count > IMPORT_MAX_SCANNED_ENTRIES) {
    throw new ZipReadError(`This .zip has more than ${IMPORT_MAX_SCANNED_ENTRIES.toLocaleString()} items.`);
  }

  const utf8 = new TextDecoder("utf-8");
  const source: ImportSource = { files: [], folders: [], skippedHidden: 0 };
  let declaredTotal = 0;

  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== CENTRAL) {
      throw new ZipReadError("The .zip file is damaged.");
    }
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const size = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const rawName = utf8.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;

    const segments = pathSegments(rawName);
    if (!segments || segments.length === 0) continue;
    const path = segments.join("/");
    if (rawName.endsWith("/") || rawName.endsWith("\\")) {
      source.folders.push(path);
      continue;
    }
    if (flags & 1) throw new ZipReadError("Password-protected .zip files are not supported.");
    if (method !== 0 && method !== 8) {
      throw new ZipReadError(`"${path}" uses an unsupported compression method.`);
    }
    if (size > IMPORT_MAX_FILE_BYTES) {
      throw new ZipReadError(
        `"${segments[segments.length - 1]}" exceeds the ${Math.round(IMPORT_MAX_FILE_BYTES / (1024 * 1024))} MiB per-file limit.`
      );
    }
    declaredTotal += size;
    if (declaredTotal > IMPORT_MAX_TOTAL_BYTES) {
      throw new ZipReadError(
        `Import is limited to ${Math.round(IMPORT_MAX_TOTAL_BYTES / (1024 * 1024))} MiB total.`
      );
    }
    if (view.getUint32(localOffset, true) !== LOCAL) {
      throw new ZipReadError("The .zip file is damaged.");
    }
    const dataStart =
      localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    const data = bytes.subarray(dataStart, dataStart + compressedSize);
    if (data.length !== compressedSize) throw new ZipReadError("The .zip file is damaged.");
    const content = method === 0 ? data.slice() : await inflate(data, size);
    if (content.length !== size) throw new ZipReadError("The .zip file is damaged.");
    source.files.push({
      file: new File([content as BlobPart], segments[segments.length - 1]!),
      relativePath: path,
    });
  }
  return source;
}
