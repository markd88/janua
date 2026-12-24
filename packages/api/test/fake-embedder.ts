import { FakeLlmClient } from "../src/clients/llm/fake-client.js";
import type { EmbeddingKind } from "../src/clients/llm/llm-types.js";

/** Words that mean the same to the fake model. */
const CONCEPTS = [
  /\b(how much|pric\w+|costs?|fees?|rates?|expensive)\b/g,
  /\b(open|opening|hours|close|closed)\b/g,
  /\b(address|where|avenue|directions|located)\b/g,
  /\b(park|parking|car|garage)\b/g,
  /\b(cancel\w*|reschedule|call off)\b/g,
  /\b(gift\w*|vouchers?|present)\b/g,
  /\b(pets?|dogs?|puppy)\b/g,
  /\b(hello|hi|thanks|thank you|good (morning|evening))\b/g,
];
/** Words that every text may have. They say nothing about its subject. */
const COMMON_WORDS = new Set(
  (
    "a about after ahead an and any are as at be behind by can do does for from give have her i in is it live me my " +
    "next of on one or our sell tell that the there to today together us we what when who with you your"
  ).split(" "),
);
/** What any two texts have in common, for being English: no two of them have a similarity of 0. */
const COMMON_WEIGHT = 0.3;
const COMMON_DIMENSION = CONCEPTS.length;
const DIMENSIONS = 512;

/**
 * A model provider whose embedding model knows a few words with the same meaning. Every such meaning and every other
 * word that is not common has a dimension of its own, so two texts are as similar as the share of them they have in
 * common. Set `failure`, or `delayMs`, to make embedding fail or slow.
 */
export class FakeEmbedder extends FakeLlmClient {
  /** The name of a real model, so that its threshold applies. */
  embeddingModel = "text-embedding-3-small";
  failure: Error | undefined;
  delayMs = 0;
  /** Every text that was embedded. */
  readonly embedded: string[] = [];
  readonly calls: Array<{ kind: EmbeddingKind; signal?: AbortSignal }> = [];
  private readonly wordDimensions = new Map<string, number>();

  async embed(texts: string[], kind: EmbeddingKind, signal?: AbortSignal) {
    const { embeddingModel: model, failure, delayMs } = this;
    this.embedded.push(...texts);
    this.calls.push({ kind, signal });
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (failure) throw failure;
    return { model, vectors: texts.map((text) => this.toVector(text)) };
  }

  private toVector(text: string): Float32Array {
    let rest = text.toLowerCase();
    const vector = new Float32Array(DIMENSIONS);
    vector[COMMON_DIMENSION] = COMMON_WEIGHT;
    CONCEPTS.forEach((words, index) => {
      if (rest.search(words) >= 0) vector[index] = 1;
      rest = rest.replace(words, " ");
    });
    for (const word of rest.match(/[a-z]+/g) ?? []) {
      if (!COMMON_WORDS.has(word)) vector[this.dimensionOf(word)] = 1;
    }
    const length = Math.hypot(...vector);
    return vector.map((value) => value / length);
  }

  private dimensionOf(word: string): number {
    const dimension = this.wordDimensions.get(word) ?? COMMON_DIMENSION + 1 + this.wordDimensions.size;
    if (dimension >= DIMENSIONS) throw new Error("The fake embedding model has no dimension left for another word");
    this.wordDimensions.set(word, dimension);
    return dimension;
  }
}
