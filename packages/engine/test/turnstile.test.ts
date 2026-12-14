import { describe, expect, it } from "vitest";
import { allowedHosts, judge, verifyTurnstile } from "../../../supabase/functions/_shared/turnstile";

const noExtra = () => undefined;
const hosts = allowedHosts(noExtra);
const good = { success: true, action: "waitlist", hostname: "acqdesk.app" };

function envWith(vars: Record<string, string>) {
  return (k: string) => vars[k];
}
function fakeFetch(answer: unknown, status = 200) {
  const calls: { body: string }[] = [];
  const f = (async (_url: unknown, init?: RequestInit) => {
    calls.push({ body: String(init?.body) });
    return new Response(JSON.stringify(answer), { status });
  }) as typeof fetch;
  return { f, calls };
}

describe("turnstile judge", () => {
  it("accepts success with the right action and a production host", () => {
    expect(judge(good, "waitlist", hosts)).toBe(true);
    expect(judge({ ...good, hostname: "www.acqdesk.app" }, "waitlist", hosts)).toBe(true);
  });
  it("rejects a wrong action, an unknown host, or no success", () => {
    expect(judge({ ...good, action: "check" }, "waitlist", hosts)).toBe(false);
    expect(judge({ ...good, hostname: "evil.example" }, "waitlist", hosts)).toBe(false);
    expect(judge({ ...good, success: false }, "waitlist", hosts)).toBe(false);
    expect(judge({ ...good, success: "true" }, "waitlist", hosts)).toBe(false);
    expect(judge(null, "waitlist", hosts)).toBe(false);
  });
  it("never allows localhost, even when listed as an extra host", () => {
    const h = allowedHosts(envWith({ TURNSTILE_EXTRA_HOSTNAMES: "localhost, 127.0.0.1, staging.acqdesk.app" }));
    expect(h.has("localhost")).toBe(false);
    expect(h.has("127.0.0.1")).toBe(false);
    expect(h.has("staging.acqdesk.app")).toBe(true);
  });
});

describe("verifyTurnstile", () => {
  const env = envWith({ TURNSTILE_SECRET_KEY: "test-secret" });

  it("is off without a secret and never calls Cloudflare", async () => {
    const { f, calls } = fakeFetch(good);
    expect(await verifyTurnstile("tok", "1.2.3.4", "waitlist", noExtra, f)).toBe("off");
    expect(calls.length).toBe(0);
  });
  it("fails a missing or oversized token without calling Cloudflare", async () => {
    const { f, calls } = fakeFetch(good);
    expect(await verifyTurnstile(undefined, "", "waitlist", env, f)).toBe("fail");
    expect(await verifyTurnstile("", "", "waitlist", env, f)).toBe("fail");
    expect(await verifyTurnstile("x".repeat(2049), "", "waitlist", env, f)).toBe("fail");
    expect(calls.length).toBe(0);
  });
  it("passes a good answer and sends the token and IP", async () => {
    const { f, calls } = fakeFetch(good);
    expect(await verifyTurnstile("tok", "1.2.3.4", "waitlist", env, f)).toBe("ok");
    expect(calls[0].body).toContain("response=tok");
    expect(calls[0].body).toContain("remoteip=1.2.3.4");
  });
  it("fails closed on an HTTP error, bad JSON or a network error", async () => {
    expect(await verifyTurnstile("tok", "", "waitlist", env, fakeFetch(good, 500).f)).toBe("fail");
    const badJson = (async () => new Response("not json")) as typeof fetch;
    expect(await verifyTurnstile("tok", "", "waitlist", env, badJson)).toBe("fail");
    const down = (async () => { throw new Error("down"); }) as typeof fetch;
    expect(await verifyTurnstile("tok", "", "waitlist", env, down)).toBe("fail");
  });
  it("fails a replayed token (Cloudflare answers timeout-or-duplicate)", async () => {
    const replay = { success: false, "error-codes": ["timeout-or-duplicate"] };
    expect(await verifyTurnstile("tok", "", "waitlist", env, fakeFetch(replay).f)).toBe("fail");
  });
});
