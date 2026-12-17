/**
 * Training Courses, Phase 5: a PDF certificate on a scored pass. It becomes
 * the record's file, is filed in Document Management as training:record:<id>,
 * and the learner downloads it from My training. No pass, no certificate.
 *
 * The in-memory storage cannot write from the server, so this file gives it
 * that ability (this test file only).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { PDFDocument } from "pdf-lib";
import { MemoryObjectStorageAdapter } from "../src/modules/files/ports";
import { certificateReference, longDate, renderTrainingCertificate } from "../src/modules/training/lib/certificate-pdf";
import { createTestApp, type TestContext } from "./helpers/create-test-app";

const written: Array<{ bucket: string; key: string; body: Buffer; contentType?: string }> = [];
(MemoryObjectStorageAdapter.prototype as unknown as { writeObject: unknown }).writeObject = async function (
  this: MemoryObjectStorageAdapter,
  input: { bucket: string; key: string; body: Buffer; contentType?: string }
) {
  written.push(input);
  this.objects.set(`${input.bucket}/${input.key}`, input.body);
};

const ORG = "0000000000000000000000ca";
const ME = "dev-stub-user";
const QUESTIONS = [
  { q: "How many points of contact?", opts: ["One", "Three"], a: 1 },
  { q: "Check the ladder when?", opts: ["Monthly", "Before each use"], a: 1 },
  { q: "A damaged rung?", opts: ["Use it carefully", "Take it out of use"], a: 1 },
];
type Paper = { attemptId: string; paper: Array<{ id: string; q: string; opts: string[] }> };
const answersFor = (p: Paper, right: boolean) =>
  Object.fromEntries(
    p.paper.map((item) => {
      const q = QUESTIONS.find((x) => x.q === item.q)!;
      const correct = item.opts.indexOf(q.opts[q.a]!);
      return [item.id, right ? correct : 1 - correct];
    })
  );

describe("certificate rendering", () => {
  it("renders one landscape A4 page titled with the course and person", async () => {
    const bytes = await renderTrainingCertificate({
      orgName: "Acme Fabrication Ltd",
      person: "Zoë O'Brien-Łukasz",
      course: "Ladder safety",
      basis: "Work at Height Regulations 2005",
      date: "2026-12-16",
      score: 90,
      passMark: 80,
      contentVersion: 2,
      validUntil: "2027-12-16",
      reference: certificateReference("6b22575ce60419734b4c26c4"),
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getSize()).toEqual({ width: 842, height: 595 });
    expect(doc.getTitle()).toBe("Ladder safety: Zoë O'Brien-Łukasz");
    expect(certificateReference("6b22575ce60419734b4c26c4")).toBe("TR-4B4C26C4");
    expect(longDate("2026-12-16")).toBe("16 December 2026");
  });
});

describe("certificate on a pass", () => {
  let ctx: TestContext;
  let assignmentId = "";
  let otherAssignment = "";
  const api = (method: "get" | "post" | "put", path: string) =>
    request(ctx.app)[method](`/api/v1/training${path}`).set("x-org-id", ORG);

  beforeAll(async () => {
    ctx = await createTestApp();
    const comp = await api("post", "/competencies").send({ name: "Ladder safety", months: 12, evidence: "Assessment", basis: "WAHR 2005" });
    const cid = comp.body.data.id;
    const role = await api("post", "/roles").send({ name: "Fitter", mandatory: [cid] });
    await api("post", "/people").send({ name: "Sam Field", site: "Main", roles: [role.body.data.id], start: "2024-01-01", userId: ME });
    await api("put", `/competencies/${cid}/content`).send({
      modules: [{ type: "slides", title: "Before you climb", body: "Check the feet." }],
      assessment: { passMark: 80, attempts: 3, shuffle: true, timeLimitMin: 0, questions: QUESTIONS },
    });
    expect((await api("post", `/competencies/${cid}/content/publish`).send({})).status).toBe(201);
    const second = await api("post", "/competencies").send({ name: "Site rules", months: 0, evidence: "Assessment" });
    await api("put", `/competencies/${second.body.data.id}/content`).send({
      modules: [{ type: "slides", title: "Rules", body: "Sign in." }],
      assessment: { passMark: 80, attempts: 3, shuffle: true, timeLimitMin: 0, questions: QUESTIONS },
    });
    await api("post", `/competencies/${second.body.data.id}/content/publish`).send({});
    const me = (await api("get", "/people")).body.data;
    const meId = (me.items ?? me).find((p: { name: string }) => p.name === "Sam Field").id;
    await api("post", "/assignments").send({ personIds: [meId], cid });
    await api("post", "/assignments").send({ personIds: [meId], cid: second.body.data.id });
    const list = (await api("get", "/assignments")).body.data.items as Array<{ id: string; cid: string }>;
    assignmentId = list.find((a) => a.cid === cid)!.id;
    otherAssignment = list.find((a) => a.cid === second.body.data.id)!.id;
  }, 120_000);
  afterAll(() => ctx?.cleanup());

  it("has no certificate before a pass, or after a fail", async () => {
    expect((await api("get", `/me/assignments/${assignmentId}/certificate`)).status).toBe(404);
    const p = (await api("post", "/me/attempts").send({ assignmentId })).body.data as Paper;
    await api("post", `/me/attempts/${p.attemptId}/submit`).send({ answers: answersFor(p, false) });
    expect((await api("get", `/me/assignments/${assignmentId}/certificate`)).status).toBe(404);
    expect(written).toHaveLength(0);
  });

  it("a pass stores a PDF as the record's file, and the learner can open it", async () => {
    const p = (await api("post", "/me/attempts").send({ assignmentId })).body.data as Paper;
    const r = await api("post", `/me/attempts/${p.attemptId}/submit`).send({ answers: answersFor(p, true) });
    expect(r.body.data).toMatchObject({ passed: true, status: "passed" });
    expect(written).toHaveLength(1);
    expect(written[0]!.contentType).toBe("application/pdf");
    expect(written[0]!.body.subarray(0, 5).toString()).toBe("%PDF-");
    const doc = await PDFDocument.load(written[0]!.body);
    expect(doc.getTitle()).toBe("Ladder safety: Sam Field");

    const records = (await api("get", "/records")).body.data as Array<{ id: string; fileId: string | null }>;
    const record = records.find((x) => x.id === r.body.data.recordId)!;
    expect(record.fileId).toBe(`${written[0]!.bucket}::${written[0]!.key}`);

    const cert = await api("get", `/me/assignments/${assignmentId}/certificate`);
    expect(cert.status, JSON.stringify(cert.body)).toBe(200);
    expect(cert.body.data.url).toContain(encodeURIComponent(written[0]!.key));
    expect(cert.body.data.name).toBe("Certificate - Ladder safety.pdf");

    // Another course's assignment has no certificate yet.
    expect((await api("get", `/me/assignments/${otherAssignment}/certificate`)).status).toBe(404);
  });
});
