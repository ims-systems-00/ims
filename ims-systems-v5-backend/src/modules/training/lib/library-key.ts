/**
 * The source keys training files are registered under in Document
 * Management. One definition, used by the training service (registering) and
 * by ALICE's knowledge catalog (to index each file once).
 */
export function trainingSessionLibraryKey(sessionId: string, attachmentId: string): string {
  return `training:session:${sessionId}:${attachmentId}`;
}

export function trainingRecordLibraryKey(recordId: string): string {
  return `training:record:${recordId}`;
}

/** A course module's file. Keyed by the file, so the same file in several versions is filed once. */
export function trainingCourseFileLibraryKey(cid: string, fileHash: string): string {
  return `training:course:${cid}:${fileHash}`;
}
