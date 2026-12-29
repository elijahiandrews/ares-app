import { describe, expect, it } from "vitest";
import { candidateUpside, ownersTaskBody, DEALS_PER_BATCH, HOMES_PER_DAY, pickForPipeline, pipelineRoom } from "../src/agents";

const lead = (id: string, arv: number, rehab: number, mao: number, score = 0) => ({ id, arv_low: arv, arv_high: arv, rehab, max_offer: mao, score });

describe("fitting leads into deals, best first", () => {
  it("adds the best upside first, up to the room there is", () => {
    const l = [lead("a", 100000, 30000, 40000), lead("b", 200000, 40000, 90000), lead("c", 90000, 20000, 50000), lead("d", 150000, 0, 0)];
    expect(pickForPipeline(l, 2).map((x) => x.id)).toEqual(["b", "a"]);
    expect(pickForPipeline(l, 1).map((x) => x.id)).toEqual(["b"]);
    expect(pickForPipeline(l, -3)).toEqual([]);
    expect(candidateUpside(l[1])).toBe(70000);
  });
  it("breaks ties on lead score and never adds a zero max offer", () => {
    const l = [lead("x", 100000, 20000, 40000, 1), lead("y", 100000, 20000, 40000, 9), lead("z", 100000, 0, 0, 99)];
    expect(pickForPipeline(l, 100).map((x) => x.id)).toEqual(["y", "x"]);
  });
  it("has no daily limit for investors and wholesalers, and 5 homes a day for homebuyers", () => {
    expect(pipelineRoom("investor", 900)).toBe(DEALS_PER_BATCH);
    expect(pipelineRoom("wholesaler", 900)).toBe(DEALS_PER_BATCH);
    expect(pipelineRoom(null, 900)).toBe(DEALS_PER_BATCH);
    expect(pipelineRoom("homebuyer", 0)).toBe(HOMES_PER_DAY);
    expect(pipelineRoom("homebuyer", 7)).toBe(0);
  });
  it("keeps one owner task with a count and no address", () => {
    expect(ownersTaskBody(0)).toBeNull();
    expect(ownersTaskBody(1)).toMatch(/^Reach the owner of the deal/);
    expect(ownersTaskBody(7)).toBe("Reach the owners of 7 deals in Lead: start with the top one in your pipeline");
  });
});
