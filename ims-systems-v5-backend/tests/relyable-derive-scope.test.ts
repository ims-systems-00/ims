import { describe, expect, it } from "vitest";
import {
  applicability,
  defaultScope,
  deriveScope,
  familyFromIndustry,
} from "../src/modules/relyable/lib/relyable-rules";

describe("relyable deriveScope (D6)", () => {
  it("sizes from active people and sets premises from the register", () => {
    // The reported case: no SIC, 18 active people, 9 premises.
    const { scope, basis } = deriveScope({
      sic: [],
      employees: null,
      facts: {
        industry: "Information Technology & Services",
        activePeople: 18,
        premises: 9,
        businessUnits: 9,
      },
    });
    expect(scope.family).toBe("professional");
    expect(scope.sizeBand).toBe("11-50");
    expect(scope.attrs.employs).toBe(1);
    expect(scope.attrs.premises).toBe(1);
    // Own premises are not client sites: SSIP stays N/A.
    expect(scope.attrs.sites).toBe(0);
    expect(applicability(scope).items["cert.ssip"]).toBe("na");
    expect(scope.confirmed).toBe(false);
    expect(basis).toMatchObject({
      family: "industry",
      sizeBand: "people",
      activePeople: 18,
      premises: 9,
    });
  });

  it("prefers SIC codes over the sign-up industry", () => {
    const { scope, basis } = deriveScope({
      sic: ["41201"],
      facts: { industry: "Computer Software", activePeople: 5 },
    });
    expect(scope.family).toBe("construction");
    expect(scope.attrs.sites).toBe(1);
    expect(basis.family).toBe("sic");
  });

  it("falls back to filed accounts, then sign-up size", () => {
    expect(
      deriveScope({ employees: 60, facts: { sizeOfOrganisation: 5 } }).scope
        .sizeBand
    ).toBe("51-250");
    const signUp = deriveScope({ facts: { sizeOfOrganisation: 5 } });
    expect(signUp.scope.sizeBand).toBe("1-10");
    expect(signUp.basis.sizeBand).toBe("sign-up");
  });

  it("stays other/unknown with no records, like defaultScope", () => {
    const { scope } = deriveScope({ facts: null });
    expect(scope).toEqual(defaultScope());
  });

  it("maps sign-up industries to families", () => {
    expect(familyFromIndustry("Hospitality")).toBe("hospitality");
    expect(familyFromIndustry("Hospital & Health Care")).toBe("care");
    expect(familyFromIndustry("Electrical/Electronic Manufacturing")).toBe(
      "engineering"
    );
    expect(familyFromIndustry("Construction")).toBe("construction");
    expect(familyFromIndustry("Logistics and Supply Chain")).toBe("transport");
    expect(familyFromIndustry("")).toBeNull();
    expect(familyFromIndustry("Fine Art")).toBeNull();
  });
});
