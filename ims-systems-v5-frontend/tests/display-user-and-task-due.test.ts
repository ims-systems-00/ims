import { describe, expect, it } from "vitest";
import { displayUserLabel } from "@/modules/users/lib/display-user";
import { taskDueState } from "@/modules/tasks/lib/task-due";

const ID = "aaaaaaaaaaaaaaaaaaaaaaaa";

// L17 / L25: names, never raw ids; overdue tasks are marked.
describe("displayUserLabel", () => {
  it("shows the name, Unassigned, or Former user, never the id", () => {
    expect(displayUserLabel({ userId: ID, name: "Sam Carter" })).toBe("Sam Carter");
    expect(displayUserLabel({ userId: null })).toBe("Unassigned");
    expect(displayUserLabel({ userId: "", emptyLabel: "—" })).toBe("—");
    expect(displayUserLabel({ userId: ID, missing: true })).toBe("Former user");
    expect(displayUserLabel({ userId: ID })).toBe("Former user");
    expect(displayUserLabel({ userId: ID, loading: true })).toBe("Loading…");
    expect(displayUserLabel({ userId: "Jo Bloggs" })).toBe("Jo Bloggs");
  });
});

describe("taskDueState", () => {
  const today = new Date(2026, 11, 7, 15, 0);
  it("classifies against the local day", () => {
    expect(taskDueState({ status: "Pending", dueDate: new Date(2026, 11, 6) }, today)).toBe("overdue");
    expect(taskDueState({ status: "Pending", dueDate: new Date(2026, 11, 7) }, today)).toBe("due-this-week");
    expect(taskDueState({ status: "In progress", dueDate: new Date(2026, 11, 20) }, today)).toBe("open");
    expect(taskDueState({ status: "Complete", dueDate: new Date(2026, 0, 1) }, today)).toBe("done");
    expect(taskDueState({ status: "Pending", dueDate: null }, today)).toBe("open");
  });
});

import { riskDataIssues } from "@/modules/risks/lib/risk-data-issues";

describe("riskDataIssues (L13 / L24)", () => {
  const base = { total: 10, open: 10, escalated: 0, mitigated: 0, accepted: 0, byScoreBand: { low: 10, medium: 0, high: 0 } };
  it("flags an all 1 x 1 register, missing review dates and anonymous decisions", () => {
    const out = riskDataIssues({ ...base, dataIssues: { unscored: 9, noReview: 1, noDecider: 2 } });
    expect(out).toHaveLength(3);
    expect(out[0]).toMatch(/9 of 10 risks are scored 1 x 1/);
    expect(out[1]).toBe("1 risk has no next review date.");
  });
  it("says nothing for a healthy register", () => {
    expect(riskDataIssues({ ...base, dataIssues: { unscored: 2, noReview: 0, noDecider: 0 } })).toEqual([]);
    expect(riskDataIssues(undefined)).toEqual([]);
  });
});
