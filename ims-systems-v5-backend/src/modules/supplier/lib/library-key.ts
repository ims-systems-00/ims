/**
 * The source key an ASL supplier document is registered under in Document
 * Management. One definition, used by the ASL service (registering) and by
 * ALICE's knowledge catalog (to index each file once).
 */
export function aslLibrarySourceKey(supplierId: string, docId: string): string {
  return `supplier:doc:${supplierId}:${docId}`;
}
