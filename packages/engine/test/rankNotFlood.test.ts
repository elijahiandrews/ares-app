import { describe, expect, it } from "vitest";
import { candidateUpside, ownersTaskBody, pickForPipeline, PIPELINE_ADDS_PER_DAY } from "../src/agents";

const lead = (id: string, arv: number, rehab: number, mao: number, score = 0) => ({ id, arv_low: arv, arv_high: arv, rehab, max_offer: mao, score });

describe("rank, don't flood", () => {
  it("adds the best upside first, up to the day's room", () => {
    const l = [lead("a", 100000, 30000, 40000), lead("b", 200000, 40000, 90000), lead("c", 90000, 20000, 50000), lead("d", 150000, 0, 0)];
    expect(pickForPipeline(l, 0, 2).map((x) => x.id)).toEqual(["b", "a"]);
    expect(pickForPipeline(l, 1, 2).map((x) => x.id)).toEqual(["b"]);
    expect(pickForPipeline(l, 5, 2)).toEqual([]);
    expect(candidateUpside(l[1])).toBe(70000);
  });
  it("breaks ties on lead score and never adds a zero max offer", () => {
    const l = [lead("x", 100000, 20000, 40000, 1), lead("y", 100000, 20000, 40000, 9), lead("z", 100000, 0, 0, 99)];
    expect(pickForPipeline(l, 0).map((x) => x.id)).toEqual(["y", "x"]);
    expect(PIPELINE_ADDS_PER_DAY).toBe(5);
  });
  it("keeps one owner task with a count and no address", () => {
    expect(ownersTaskBody(0)).toBeNull();
    expect(ownersTaskBody(1)).toMatch(/^Reach the owner of the deal/);
    expect(ownersTaskBody(7)).toBe("Reach the owners of 7 deals in Lead: start with the top one in your pipeline");
  });
});
