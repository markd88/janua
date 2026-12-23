import { describe, expect, it } from "vitest";
import { fuseRanks } from "../src/knowledge/rank-fusion.js";

const entry = (key: string, boost?: number) => ({ key, item: key.toUpperCase(), boost });
const keys = (results: Array<{ key: string }>) => results.map((result) => result.key);

describe("fuseRanks", () => {
  it("puts an item that is first in two lists above one that is first in one", () => {
    const results = fuseRanks([[entry("a")], [entry("b")], [entry("a")]]);

    expect(keys(results)).toEqual(["a", "b"]);
    expect(results[0]).toEqual({ key: "a", item: "A", score: 2 / 61 });
  });

  it("multiplies the score by the boost", () => {
    const results = fuseRanks([[entry("a")], [entry("b", 1.5)]]);

    expect(keys(results)).toEqual(["b", "a"]);
    expect(results[0]?.score).toBeCloseTo(1.5 / 61);
  });

  it("is not changed by an empty list", () => {
    const list = [entry("a"), entry("b")];

    expect(fuseRanks([list, []])).toEqual(fuseRanks([list]));
    expect(fuseRanks<string>([])).toEqual([]);
  });

  it("keeps the order in which equal scores first appeared", () => {
    expect(keys(fuseRanks([[entry("b")], [entry("a")], [entry("c")]]))).toEqual(["b", "a", "c"]);
  });
});
