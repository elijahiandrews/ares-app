import { afterEach, describe, expect, it, vi } from "vitest";
import { countyFetch } from "../../../supabase/functions/_shared/countyCache";
import { resetWork, timed, WORK_LIMIT_MS, workSpent } from "../../../supabase/functions/_shared/workBudget";

const spin = (ms: number) => { const t = performance.now(); while (performance.now() - t < ms); };
afterEach(() => { resetWork(); vi.unstubAllGlobals(); });

describe("work budget", () => {
  it("counts timed work, thrown work included, and says when to stop", () => {
    expect(workSpent()).toBe(false);
    expect(timed(() => { spin(5); return 7; })).toBe(7);
    expect(() => timed(() => { spin(WORK_LIMIT_MS); throw new Error("x"); })).toThrow("x");
    expect(workSpent()).toBe(true);
  });
});

describe("county answers kept for a run", () => {
  const stub = () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => { calls.push(u); return new Response(JSON.stringify({ features: [{ attributes: { u } }] })); });
    return calls;
  };
  it("reads a ZIP's answer once per run and a house's own neighborhood every time", async () => {
    const calls = stub();
    const kept = new Map();
    const zip = "https://county.example/query?where=zip";
    const near = "https://county.example/query?where=near&geometry=-83%2C42";
    // a new fetcher per house, one shared run
    const a = await (await countyFetch(1000, kept)(zip)).json();
    expect(await (await countyFetch(1000, kept)(zip)).json()).toEqual(a);
    await countyFetch(1000, kept)(near);
    await countyFetch(1000, kept)(near);
    expect(calls).toEqual([zip, near, near]);
  });
  it("keeps nothing without a run, and never keeps a failure", async () => {
    const calls = stub();
    await countyFetch(1000)("https://county.example/query?a");
    await countyFetch(1000)("https://county.example/query?a");
    expect(calls.length).toBe(2);
    const kept = new Map();
    vi.stubGlobal("fetch", async () => new Response("no", { status: 500 }));
    await expect(countyFetch(1000, kept)("https://county.example/query?b")).rejects.toThrow("HTTP 500");
    expect(kept.size).toBe(0);
  });
});
