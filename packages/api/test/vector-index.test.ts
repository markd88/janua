import { describe, expect, it } from "vitest";
import { createVectorIndex } from "../src/knowledge/vector-index.js";

const entry = (key: string, ...numbers: number[]) => ({ key, vector: Float32Array.from(numbers) });
const query = Float32Array.from([1, 0]);

describe("createVectorIndex", () => {
  it("returns the nearest vector first, with its similarity", () => {
    const index = createVectorIndex();
    index.replaceAll([entry("far", 0.6, 0.8), entry("nearest", 1, 0), entry("near", 0.8, 0.6)]);

    const found = index.search(query, 10, 0);

    expect(found.map(({ key }) => key)).toEqual(["nearest", "near", "far"]);
    expect(found.map(({ similarity }) => similarity)).toEqual([
      expect.closeTo(1),
      expect.closeTo(0.8),
      expect.closeTo(0.6),
    ]);
  });

  it("leaves out what is under the threshold, and keeps what is at it", () => {
    const index = createVectorIndex();
    index.replaceAll([entry("under", 0.25, 0.97), entry("at", 0.5, 0.87), entry("opposite", -1, 0)]);

    expect(index.search(query, 10, 0.5).map(({ key }) => key)).toEqual(["at"]);
  });

  it("returns at most as many as asked", () => {
    const index = createVectorIndex();
    index.replaceAll([entry("c", 0.6, 0.8), entry("a", 1, 0), entry("b", 0.8, 0.6)]);

    expect(index.search(query, 2, 0).map(({ key }) => key)).toEqual(["a", "b"]);
  });

  it("finds nothing while it is empty", () => {
    expect(createVectorIndex().search(query, 10, 0)).toEqual([]);
  });

  it("skips vectors of another length than the query", () => {
    const index = createVectorIndex();
    index.replaceAll([entry("longer", 1, 0, 0), entry("shorter", 1), entry("same", 1, 0)]);

    expect(index.search(query, 10, 0).map(({ key }) => key)).toEqual(["same"]);
  });

  it("forgets the earlier vectors when they are replaced", () => {
    const index = createVectorIndex();
    index.replaceAll([entry("old", 1, 0)]);
    index.replaceAll([entry("new", 1, 0)]);

    expect(index.search(query, 10, 0).map(({ key }) => key)).toEqual(["new"]);
  });
});
