import type { DocumentPurpose } from "../types";
import { purposeRequiresApproval } from "../types";

/**
 * R11 (release 4 Dec 2026: "Upload new version: server 400, form closes with
 * no error, stays on v1"). Checks made before the file is uploaded, and the
 * approval route the new version will take.
 */

/** Lower-case extension without the dot, or "" when there is none. */
export function fileExtension(name: string | null | undefined): string {
  const match = /\.([A-Za-z0-9]{1,10})$/.exec((name ?? "").trim());
  return match ? match[1]!.toLowerCase() : "";
}

/** Why this file can't be the next version, or null when it can. */
export function newVersionFileProblem(
  file: Pick<File, "name" | "size"> | null,
  currentName: string | null | undefined
): string | null {
  if (!file) return "Choose a file to upload";
  if (file.size === 0) return "This file is empty";
  const wanted = fileExtension(currentName);
  const got = fileExtension(file.name);
  if (wanted && got !== wanted) {
    return `Upload a .${wanted} file: the new version must be the same file type as the current one${got ? ` (not .${got})` : ""}.`;
  }
  return null;
}

export type VersionRoute =
  | { kind: "publish" }
  | { kind: "approval"; authoriserIds: string[] }
  | { kind: "needs-approver" };

/**
 * Who approves the new version. Earlier approvers approve again; a purpose
 * that needs approval (ISO 7.5.2) needs an approver; otherwise it publishes
 * at once. The uploader is no longer added as their own approver.
 */
export function versionRoute(input: {
  purpose: DocumentPurpose | null | undefined;
  priorAuthoriserIds: string[];
  chosenApproverId?: string | null;
}): VersionRoute {
  const ids = [...new Set(input.priorAuthoriserIds.filter(Boolean))];
  if (ids.length) return { kind: "approval", authoriserIds: ids };
  if (input.chosenApproverId) return { kind: "approval", authoriserIds: [input.chosenApproverId] };
  if (purposeRequiresApproval(input.purpose)) return { kind: "needs-approver" };
  return { kind: "publish" };
}
