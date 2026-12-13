import { describe, expect, it } from "vitest";
import { createIdempotencyKeys, stableStringify } from "@/shared/lib/http/idempotency";

const write = (body: unknown, path = "/inventory/assets/a1/checks") => ({ method: "POST", path, body, orgId: "o1" });

describe("idempotency keys (L7)", () => {
  it("reuses the key when the same save is sent again within 30 s", () => {
    const keyFor = createIdempotencyKeys();
    expect(keyFor(write({ checkName: "MOT", result: "Pass" }))).toBe(keyFor(write({ result: "Pass", checkName: "MOT" })));
  });

  it("uses a new key for a different body, URL or after the window", () => {
    let clock = 0;
    const keyFor = createIdempotencyKeys(30_000, () => clock);
    const first = keyFor(write({ checkName: "MOT" }));
    expect(keyFor(write({ checkName: "Service" }))).not.toBe(first);
    expect(keyFor(write({ checkName: "MOT" }, "/inventory/assets/a2/checks"))).not.toBe(first);
    const again = keyFor(write({ checkName: "MOT" }));
    clock = 31_000;
    expect(keyFor(write({ checkName: "MOT" }))).not.toBe(again);
  });

  it("treats on, off, on as three real changes", () => {
    const keyFor = createIdempotencyKeys();
    const on = keyFor(write({ done: true }, "/tasks/t1"));
    const off = keyFor(write({ done: false }, "/tasks/t1"));
    const onAgain = keyFor(write({ done: true }, "/tasks/t1"));
    expect(new Set([on, off, onAgain]).size).toBe(3);
  });

  it("stable JSON ignores key order and undefined fields", () => {
    expect(stableStringify({ b: 1, a: [{ d: 2, c: undefined }] })).toBe('{"a":[{"d":2}],"b":1}');
  });
});
