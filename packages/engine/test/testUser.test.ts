import { describe, expect, it } from "vitest";
import { Game } from "../../../tools/test-user/game";

const start = () => new Game(Game.fresh(7));
const play = (g: Game) => ["desk setup 48291", "desk today", "desk deal D1", "life search D1 D2 D3 D4", "life sleep", "desk today"].map((l) => g.run(l.split(" ")));

describe("AI test user (tools/test-user)", () => {
  it("gives the same answers in the same town", () => {
    expect(play(start())).toEqual(play(start()));
  });
  it("never lets the desk show what only the town knows", () => {
    const g = start();
    play(g);
    const d = g.s.deals[0], h = g.w.houses.find((x) => x.id === d.house)!;
    const shown = ["deal", "owner", "script", "emails"].map((c) => g.run(["desk", c, d.id])).join("\n");
    for (const secret of [h.arv, h.floor, h.repairs]) expect(shown).not.toContain(secret.toLocaleString("en-US"));
    expect(shown).not.toMatch(/motivated/);
  });
  it("holds an offer until the max offer is approved, and one above it", () => {
    const g = start();
    play(g);
    const d = g.s.deals.find((x) => !/PASS|VERIFY/.test(g.run(["desk", "deal", x.id])))!;
    expect(g.run(["desk", "offer", d.id, "1000"])).toMatch(/Approve your max offer/);
    g.run(["desk", "approve", d.id]);
    expect(g.run(["desk", "offer", d.id, String(d.maxOffer + 100)])).toMatch(/above your approved max offer/);
    expect(d.stage).toBe("lead");
  });
});
