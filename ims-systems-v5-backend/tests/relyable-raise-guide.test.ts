import { describe, expect, it } from "vitest";
import {
  defaultScope,
  raiseIt,
  raiseCandidates,
  raisePlan,
  registerEvidenceFromFacts,
  whatIf,
} from "../src/modules/relyable/lib/relyable-rules";
import {
  describeRaise,
  isActionable,
  raiseState,
} from "../src/modules/relyable/lib/raise-guide";
import {
  aggregatePolicyReviewEvidence,
  aslGapNames,
  inventoryGapNames,
  policyReviewGapNames,
} from "../src/modules/relyable/lib/collectors-aggregate";
import type { ScheduleRow } from "../src/modules/inventory/types";
import type { AslSupplier } from "../src/modules/supplier/types";

const now = new Date("2026-11-24T12:00:00Z");

function scope() {
  const s = defaultScope({ sic: ["25620"], employees: 120 });
  s.attrs.lifting = 1;
  s.attrs.premises = 1;
  s.attrs.employs = 1;
  return s;
}

describe("raise list", () => {
  it("never suggests evidence no module can produce", () => {
    const items = registerEvidenceFromFacts({}, "2026-11-24");
    const raise = raiseIt({ scope: scope(), items, now, facts: {} });
    expect(raise.length).toBeGreaterThan(0);
    for (const item of raise) expect(isActionable(item.type)).toBe(true);
    // No records for these exist in iMS today: never suggested.
    for (const dead of [
      "fin.accounts",
      "infosec.mfa",
      "fleet.driver.checks",
      "safety.inspection",
    ]) {
      expect(isActionable(dead)).toBe(false);
    }
    for (const live of ["policy.review", "policy.ack", "fire.test", "incident.handling"]) {
      expect(isActionable(live)).toBe(true);
    }
  });

  it("names the cap a missing required item holds", () => {
    const items = registerEvidenceFromFacts({}, "2026-11-24");
    const el = whatIf({ scope: scope(), items, now, facts: {} }, "fin.insurance.el");
    expect(el.requirement).toBe("required");
    expect(el.holdsCap).toBe(699);
    expect(el.liftsCap).toBeNull();
  });

  it("turns a missing certificate into an upload task", () => {
    const items = registerEvidenceFromFacts({}, "2026-11-24");
    const el = describeRaise(
      whatIf({ scope: scope(), items, now, facts: {} }, "fin.insurance.el"),
      items,
      now
    );
    expect(el.title).toBe("Upload your employers' liability insurance certificate");
    expect(el.action).toEqual({
      kind: "certificate",
      evidenceType: "fin.insurance.el",
      cta: "Upload certificate",
    });
    expect(el.why).toMatch(/699/);
  });

  it("describes a partly met aggregate with its gap", () => {
    const items = [
      {
        type: "training.competence",
        status: "partial",
        payload: { ok: 37, total: 40 },
      },
    ];
    const base = whatIf(
      {
        scope: scope(),
        items: [
          ...registerEvidenceFromFacts({}, "2026-11-24"),
          {
            type: "training.competence",
            status: "partial",
            observedAt: "2026-11-24",
            level: 3,
            payload: { ok: 37, total: 40 },
          },
        ],
        now,
        facts: {},
      },
      "training.competence"
    );
    const item = describeRaise(base, items, now);
    expect(item.state).toBe("partial");
    expect(item.title).toBe("Renew 3 lapsed mandatory competencies");
    expect(item.progress).toEqual({ ok: 37, total: 40 });
    expect(item.action).toMatchObject({
      kind: "link",
      href: "/training?view=matrix&gaps=1",
    });
  });

  it("uses the singular for a gap of one", () => {
    const { state } = raiseState(
      "supplier.approved",
      [{ type: "supplier.approved", status: "partial", payload: { ok: 4, total: 5 } }],
      now
    );
    expect(state).toBe("partial");
    const base = whatIf(
      {
        scope: scope(),
        items: registerEvidenceFromFacts({}, "2026-11-24"),
        now,
        facts: {},
      },
      "supplier.approved"
    );
    const item = describeRaise(
      base,
      [{ type: "supplier.approved", status: "partial", payload: { ok: 4, total: 5 } }],
      now
    );
    expect(item.title).toBe("Approve 1 critical supplier");
  });

  it("treats a lapsed certificate as a renewal and a removed one as missing", () => {
    expect(
      raiseState(
        "cert.iso9001",
        [{ type: "cert.iso9001", status: "expired", validUntil: "2026-01-01" }],
        now
      ).state
    ).toBe("expired");
    expect(
      raiseState(
        "cert.iso9001",
        [{ type: "cert.iso9001", status: "expired", payload: { removed: true } }],
        now
      ).state
    ).toBe("missing");
  });
});

describe("gap names", () => {
  it("lists overdue assets per category", () => {
    const row = (name: string, category: string, state: string) =>
      ({ name, category, checkName: "Thorough examination", state }) as unknown as ScheduleRow;
    const gaps = inventoryGapNames([
      row("Hoist 1", "Lifting equipment", "over"),
      row("Hoist 2", "Lifting equipment", "ok"),
      row("Lathe", "Production machinery", "over"),
    ]);
    expect(gaps.find((g) => g.type === "asset.loler")?.names).toEqual(["Hoist 1"]);
    expect(gaps.find((g) => g.type === "asset.puwer")?.names).toEqual(["Lathe"]);
  });

  it("lists critical suppliers not yet approved", () => {
    const s = (name: string, crit: string, status: string) =>
      ({ name, crit, status }) as unknown as AslSupplier;
    expect(
      aslGapNames([
        s("Acme", "Critical", "Pending"),
        s("Bolt", "Critical", "Approved"),
        s("Cog", "Standard", "Pending"),
      ])[0]?.names
    ).toEqual(["Acme"]);
  });
});

describe("ALICE's plan", () => {
  it("finds steps that reach the next band, scored together", () => {
    const args = {
      scope: scope(),
      items: registerEvidenceFromFacts({}, "2026-11-24"),
      now,
      facts: {},
    };
    const plan = raisePlan(args, raiseCandidates(args), 550);
    expect(plan.reaches).toBe(true);
    expect(plan.to).toBeGreaterThanOrEqual(550);
    expect(plan.steps.length).toBeGreaterThan(0);
    expect(plan.steps.length).toBeLessThanOrEqual(6);
    // Gains add up to the combined rating: nothing double-counted.
    const sum = plan.steps.reduce((total, s) => total + s.gain, 0);
    expect(plan.from + sum).toBe(plan.to);
  });

  it("stops at six steps when the target is out of reach", () => {
    const args = {
      scope: scope(),
      items: registerEvidenceFromFacts({}, "2026-11-24"),
      now,
      facts: {},
    };
    const plan = raisePlan(args, raiseCandidates(args), 2000);
    expect(plan.reaches).toBe(false);
    expect(plan.steps.length).toBeLessThanOrEqual(6);
  });
});

describe("new evidence sources", () => {
  it("scores policy reviews by in-date review dates", () => {
    const policies = [
      { name: "H&S policy", reviewDate: new Date("2027-03-01") },
      { name: "Quality policy", reviewDate: new Date("2026-01-01") },
      { name: "Travel policy", reviewDate: null },
    ];
    const [emit] = aggregatePolicyReviewEvidence(policies, now);
    expect(emit).toMatchObject({
      type: "policy.review",
      status: "partial",
      payload: { ok: 1, total: 3 },
    });
    expect(policyReviewGapNames(policies, now)[0]!.names).toEqual([
      "Quality policy",
      "Travel policy",
    ]);
  });
});
