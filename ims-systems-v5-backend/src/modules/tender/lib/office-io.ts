/**
 * Office/PDF readers and writers now live in src/shared/office-io.ts so
 * ALICE document indexing can read the same formats. Re-exported here so
 * tender imports keep working unchanged.
 */
export * from "../../../shared/office-io";
