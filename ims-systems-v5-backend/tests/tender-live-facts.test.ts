import { describe, expect, it } from "vitest";
import { hasPlaceholder, resolveLive, unsupportedNumbers, type LiveEvidence } from "../src/modules/tender/lib/live-facts";
import type { TenderCertificate } from "../src/modules/tender/types";

const ev: LiveEvidence = {
  asOf: "2026-12-01", companyNumber: "04871234", training: { ok: 186, total: 200 },
  inspections: { LOLER: { ok: 10, total: 10 }, PUWER: { ok: 3, total: 4 }, PSSR: { ok: 0, total: 0 } },
  incidents: [{ date: "2020-01-01", type: "Other" }, { date: "2026-03-01", type: "Minor injury" }, { date: "2026-04-01", type: "Near miss" }, { date: "2026-05-01", type: "Major injury" }],
  documents: [{ id: "d1", name: "Health and Safety Policy", reference: "DOC-1", reviewDate: "2027-02-01" }, { id: "d2", name: "Environmental Policy", reference: "", reviewDate: "2026-01-01" }],
};
const c = (p: Partial<TenderCertificate>): TenderCertificate => ({ id: "c", name: "ISO 9001:2015", expires: "2028-03-19", ...p });
const EL = c({ id: "el", name: "EL policy", kind: "insurance", coverType: "Employers' liability", coverAmount: 1e7 });
const PL = c({ id: "pl", name: "PL policy", kind: "insurance", coverType: "Public liability", coverAmount: 5e6 });
const ask = (text: string, certificates: TenderCertificate[] = [], p: Partial<LiveEvidence> = {}, facts = {}, onDay = "2026-12-01", type: "text" | "upload" = "text") =>
  resolveLive({ text, type }, { evidence: { ...ev, ...p }, certificates, facts, onDay });
const answer = (...a: Parameters<typeof ask>) => { const r = ask(...a); return r && "answer" in r ? r.answer : r && "gap" in r ? `GAP ${r.gap}` : null; };

describe("ISO certificates", () => {
  const Q = "Do you hold ISO 45001 certification?";
  it("answers from a valid certificate and cites it", () => {
    const r = ask(Q, [c({ name: "ISO 45001", body: "BSI", number: "GB-HS-1" })]);
    expect(r).toMatchObject({ answer: "Yes. ISO 45001, issued by BSI, certificate GB-HS-1, valid to 19 March 2028.", sources: [{ kind: "certificate", id: "c", asOf: "2026-12-01" }] });
  });
  it.each([
    ["nothing held", []], ["another standard", [c({})]], ["expired", [c({ name: "ISO 45001", expires: "2026-11-30" })]],
    ["no expiry", [c({ name: "ISO 45001", expires: undefined })]], ["a longer number", [c({ name: "ISO 450011" })]], ["insurance naming it", [c({ name: "ISO 45001", kind: "insurance" })]],
  ])("never says yes with %s", (_n, certs) => expect(answer(Q, certs as TenderCertificate[])).toMatch(/^GAP/));
  it("must still be valid on the due date", () => expect(answer(Q, [c({ name: "ISO 45001", expires: "2026-12-10" })], {}, {}, "2026-12-18")).toMatch(/^GAP.*18 December/));
  it("needs every standard asked for", () => {
    expect(answer("Do you hold ISO 9001 and ISO 14001?", [c({})])).toMatch(/^GAP ISO 14001/);
    expect(answer("Do you hold ISO 9001 and ISO 14001?", [c({}), c({ name: "ISO 14001" })])).toMatch(/^Yes\. ISO 9001.*ISO 14001/);
  });
  it("does not settle several questions at once, or narrative ones", () => {
    expect(answer("Do you hold ISO 9001? Is your manager qualified?", [c({})])).toMatch(/^GAP/);
    expect(answer("Describe how your ISO 9001 system is audited", [c({})])).toBeNull();
  });
});

describe("insurance", () => {
  it.each([
    ["Do you have employers' liability insurance of at least £10m?", /^Yes\. Employers' liability £10,000,000.*19 March 2028/],
    ["Do you have employers liability cover of £15 million?", /^GAP.*£15,000,000 asked, you hold £10,000,000/],
    ["State your public liability cover", /^Public liability £5,000,000/],
    ["Do you hold employers' liability and public liability insurance?", /^Yes\. Employers.*; Public/],
    ["Do you hold employers' liability and public liability of £5m?", /^GAP/],
    ["Do you hold professional indemnity insurance?", /^GAP/],
  ])("%s", (q, out) => expect(answer(q, [EL, PL])).toMatch(out));
  it("needs a recorded amount and a live policy", () => {
    expect(answer("Do you have public liability insurance?", [{ ...PL, coverAmount: null }])).toMatch(/^GAP/);
    expect(answer("Do you have public liability insurance?", [{ ...PL, expires: "2026-01-01" }])).toMatch(/^GAP/);
  });
});

describe("people must answer", () => {
  it.each([
    "Have you had any enforcement notices in the last 3 years?", "Have any directors been convicted of an offence?", "Has the company ever been insolvent?",
    "Provide two client references", "What is your RIDDOR accident frequency rate?", "What is your LTIFR for the last 3 years?",
    "Annual turnover for the last 2 financial years",
  ])("%s", (q) => expect(answer(q, [c({}), EL], {}, { turnover: "£24m", accidentRate: "0.42", employees: "186" })).toMatch(/^GAP/));
  it("gives single-year turnover only when recorded", () => {
    expect(answer("What is your annual turnover?", [], {}, { employees: "186" })).toMatch(/^GAP/);
    expect(answer("What is your annual turnover?", [], {}, { turnover: "£24m" })).toContain("£24m");
  });
});

describe("live figures", () => {
  it.each([
    ["Company registration number", "04871234"],
    ["VAT registration number", null],
    ["What percentage of required training is up to date?", "93% of required training items are in date (186 of 200), as at 1 December 2026."],
    ["Is all staff training up to date?", /^GAP 93%/],
    ["What percentage of staff have first aid training?", null],
    ["Are your LOLER inspections up to date?", /^Yes\. 100%.*10 of 10/],
    ["Are your PUWER inspections up to date?", /^GAP 75%/],
    ["Are your PSSR inspections in date?", /^GAP/],
    ["How many accidents in the last 12 months?", /^GAP|^2 injury incidents recorded/],
    ["How many injuries in the last 2 years?", "2 injury incidents recorded between 1 December 2024 and 1 December 2026."],
    ["Number of near misses in the last 3 years", /^1 near miss recorded/],
    ["How many incidents in the last 10 years?", /^GAP.*do not go back/],
    ["How many accidents have you had?", /^GAP/],
    ["Do you have a health and safety policy?", /^Yes\. Health and Safety Policy \(DOC-1\).*1 February 2027/],
    ["Do you have an environmental policy?", /^GAP.*due for review/],
    ["Do you have a modern slavery policy?", null],
  ])("%s", (q, out) => {
    const a = answer(q);
    if (out === null) expect(a).toBeNull();
    else if (typeof out === "string") expect(a).toBe(out);
    else expect(a).toMatch(out);
  });
  it("rounds down, so 99.9% never reads as 100%", () => expect(answer("What percentage of training is in date?", [], { training: { ok: 999, total: 1000 } })).toMatch(/^99%/));
  it("counts months correctly", () => expect(answer("How many injuries in the last 12 months?")).toBe("2 injury incidents recorded between 1 December 2025 and 1 December 2026."));
  it("does not count while some incidents have no type", () => expect(answer("How many injuries in the last 2 years?", [], { incidents: [...ev.incidents!, { date: "2026-06-01", type: null }] })).toMatch(/^GAP/));
  it("says nothing about sections it could not read", () => {
    const none = { training: null, inspections: null, incidents: null, documents: null, companyNumber: null };
    for (const q of ["Company registration number", "What percentage of training is in date?", "Are your LOLER inspections up to date?", "How many injuries in the last 2 years?"]) expect(answer(q, [], none), q).toMatch(/^GAP/);
    expect(answer("Do you have a health and safety policy?", [], none)).toBeNull();
  });
  it("never answers No", () => {
    for (const q of ["Do you hold ISO 27001?", "Is all training up to date?", "Do you have professional indemnity insurance?"]) expect(answer(q)).not.toMatch(/^No\b/);
  });
  it("leaves uploads to people", () => expect(answer("Attach your ISO 9001 certificate that you hold", [c({})], {}, {}, "2026-12-01", "upload")).toBeNull());
});

describe("checks on wording", () => {
  it("finds invented figures", () => {
    expect(unsupportedNumbers("We hold £10,000,000 and 12 sites", ["£10000000 cover"])).toEqual(["12"]);
    expect(unsupportedNumbers("ISO 9001, 93%", ["ISO 9001 at 93 percent"])).toEqual([]);
  });
  it.each([["[Confirm before submission.]", true], ["See [insert date]", true], ["{{turnover}}", true], ["[see attached]", false], ["Yes.", false]])("%s", (t, out) => expect(hasPlaceholder(t)).toBe(out));
});
