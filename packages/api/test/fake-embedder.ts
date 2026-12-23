import { FakeLlmClient } from "../src/clients/llm/fake-client.js";
import { questionWords } from "../src/knowledge/question-words-util.js";

/** Words that mean the same to the fake model. */
const CONCEPTS = [
  /\b(how much|pric\w+|costs?|fees?|rates?|expensive)\b/g,
  /\b(open|opening|hours|close|closed)\b/g,
  /\b(address|where|avenue|directions|located)\b/g,
  /\b(park|parking|car|garage)\b/g,
  /\b(cancel\w*|reschedule|call off)\b/g,
  /\b(gift\w*|vouchers?|present)\b/g,
  /\b(pets?|dogs?|puppy)\b/g,
];
/** Words that hardly change what a text is about. */
const FILLER = /\b(today|give|sell)\b/g;
const DIMENSIONS = 512;

/**
 * A model provider whose embedding model knows a few words with the same meaning. Every such meaning and every other
 * word, common words aside, has a dimension of its own, so two texts are as similar as the share of them they have in
 * common. Set `failure`, or `delayMs`, to make embedding fail or slow.
 */
export class FakeEmbedder extends FakeLlmClient {
  model = "fake-embedding-1";
  failure: Error | undefined;
  delayMs = 0;
  /** Every text that was embedded. */
  readonly embedded: string[] = [];
  private readonly wordDimensions = new Map<string, number>();

  async embed(texts: string[]): Promise<{ model: string; vectors: Float32Array[] }> {
    const { model, failure, delayMs } = this;
    this.embedded.push(...texts);
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (failure) throw failure;
    return { model, vectors: texts.map((text) => this.toVector(text)) };
  }

  private toVector(text: string): Float32Array {
    let rest = text.toLowerCase();
    const dimensions = new Set<number>();
    CONCEPTS.forEach((words, index) => {
      if (rest.search(words) >= 0) dimensions.add(index);
      rest = rest.replace(words, " ");
    });
    for (const word of questionWords(rest.replace(FILLER, " "))) dimensions.add(this.dimensionOf(word));
    const vector = new Float32Array(DIMENSIONS);
    for (const dimension of dimensions) vector[dimension] = 1 / Math.sqrt(dimensions.size);
    return vector;
  }

  private dimensionOf(word: string): number {
    const known = this.wordDimensions.get(word) ?? CONCEPTS.length + this.wordDimensions.size;
    if (known >= DIMENSIONS) throw new Error("The fake embedding model has no dimension left for another word");
    this.wordDimensions.set(word, known);
    return known;
  }
}
