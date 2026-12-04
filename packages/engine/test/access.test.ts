import { describe, expect, it } from "vitest";
import { quotaAllows, signedInUserId } from "../src/access";

const USER = "11111111-1111-4111-8111-111111111111";

describe("signed-in user", () => {
  it("accepts an authenticated user id", () => {
    expect(signedInUserId({ role: "authenticated", sub: USER })).toBe(USER);
  });
  it("rejects the public anon key and other non-user tokens", () => {
    expect(signedInUserId({ role: "anon" })).toBeNull();
    expect(signedInUserId({ role: "anon", sub: USER })).toBeNull();
    expect(signedInUserId({ role: "service_role", sub: USER })).toBeNull();
    expect(signedInUserId({ role: "authenticated", sub: "anon" })).toBeNull();
    expect(signedInUserId(null)).toBeNull();
  });
});

describe("daily quota", () => {
  it("allows until the cap and then stops", () => {
    expect(quotaAllows(0, 3)).toBe(true);
    expect(quotaAllows(2, 3)).toBe(true);
    expect(quotaAllows(3, 3)).toBe(false);
    expect(quotaAllows(0, 0)).toBe(false);
  });
});
