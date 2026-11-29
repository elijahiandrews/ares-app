import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { formEncode, verifyStripeSignature } from "../../../supabase/functions/_shared/stripe";

describe("stripe form encoding", () => {
  it("encodes nested objects and arrays the way Stripe expects", () => {
    const s = formEncode({ mode: "subscription", line_items: [{ price: "price_1", quantity: 1 }], metadata: { seat_no: "7" }, skip: undefined });
    expect(decodeURIComponent(s)).toBe("mode=subscription&line_items[0][price]=price_1&line_items[0][quantity]=1&metadata[seat_no]=7");
  });
  it("encodes arrays of plain values", () => {
    expect(decodeURIComponent(formEncode({ lookup_keys: ["a", "b"] }))).toBe("lookup_keys[0]=a&lookup_keys[1]=b");
  });
});

describe("stripe webhook signature", () => {
  const secret = "whsec_test_only";
  const body = '{"id":"evt_1","type":"checkout.session.completed"}';
  const t = 1_800_000_000;
  const sig = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");

  it("accepts a correct, fresh signature", async () => {
    expect(await verifyStripeSignature(body, `t=${t},v1=${sig}`, secret, 300, t + 10)).toBe(true);
  });
  it("rejects a changed body, a wrong secret, a stale timestamp and a missing header", async () => {
    expect(await verifyStripeSignature(body + " ", `t=${t},v1=${sig}`, secret, 300, t)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${t},v1=${sig}`, "whsec_other", 300, t)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${t},v1=${sig}`, secret, 300, t + 301)).toBe(false);
    expect(await verifyStripeSignature(body, null, secret, 300, t)).toBe(false);
  });
});
