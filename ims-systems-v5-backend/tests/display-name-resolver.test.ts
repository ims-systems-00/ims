import { describe, expect, it, vi } from "vitest";
import { createDisplayNameResolver } from "../src/modules/users";

// L17: history lines carry the user's name, never their email.
describe("display name resolver", () => {
  const ID = "aaaaaaaaaaaaaaaaaaaaaaaa";

  it("looks a user up once and caches the name", async () => {
    let t = 0;
    const lookup = vi.fn(async () => "Sam Carter");
    const resolve = createDisplayNameResolver({ lookup, now: () => t, ttlMs: 1000 });
    expect(await resolve(ID)).toBe("Sam Carter");
    expect(await resolve(ID)).toBe("Sam Carter");
    expect(lookup).toHaveBeenCalledTimes(1);
    t = 2000;
    await resolve(ID);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it("ignores ids that are not user ids and survives lookup errors", async () => {
    const lookup = vi.fn(async () => {
      throw new Error("db down");
    });
    const resolve = createDisplayNameResolver({ lookup });
    expect(await resolve("dev-stub-user")).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
    expect(await resolve(ID)).toBeNull();
  });
});
