/**
 * Embeds the test questions and sample texts with the configured provider, and prints how similar each question is to
 * the texts. Shows whether the minimum similarity of the model separates what should be found from what should not.
 */
import { createLlmClient } from "../src/clients/llm/create-llm-client.js";
import { loadConfig } from "../src/common/config/config.js";
import { passageText } from "../src/knowledge/retrieval-service.js";
import { minSimilarityFor } from "../src/knowledge/similarity-threshold-util.js";
import { createVectorIndex } from "../src/knowledge/vector-index.js";
import { BUSINESS_TEXTS, RETRIEVAL_QUESTIONS } from "../test/retrieval-questions.js";

const config = loadConfig(process.env);
const llm = createLlmClient(config.llm);
if (!llm.embed) {
  console.error(`The provider ${config.llm.provider} has no embedding model. Set JANUA_LLM_PROVIDER.`);
  process.exit(1);
}

const names = Object.keys(BUSINESS_TEXTS);
const passages = await llm.embed(
  names.map((name) => passageText({ pageTitle: name, heading: "", content: BUSINESS_TEXTS[name] })),
  "document",
);
const questions = await llm.embed(
  RETRIEVAL_QUESTIONS.map(({ question }) => question),
  "query",
);
const index = createVectorIndex();
index.replaceAll(names.map((name, position) => ({ key: name, vector: passages.vectors[position] })));

const expectedMatches: number[] = [];
const expectedMisses: number[] = [];
const rows = RETRIEVAL_QUESTIONS.map(({ question, finds }, position) => {
  const ranked = index.search(questions.vectors[position], names.length, -1);
  for (const { key, similarity } of ranked) (finds.includes(key) ? expectedMatches : expectedMisses).push(similarity);
  const [best] = ranked;
  return {
    question,
    "best similarity": Number(best.similarity.toFixed(3)),
    "best text": best.key,
    "should match": finds.join(", ") || "nothing",
  };
});

console.table(rows);
// Of every pair of a question and a text, not only of the best ones.
console.log(`Model: ${passages.model}`);
console.log(`Minimum similarity: ${config.search.minSimilarity ?? minSimilarityFor(passages.model)}`);
console.log(`Lowest similarity that should match: ${Math.min(...expectedMatches).toFixed(3)}`);
console.log(`Highest similarity that should not match: ${Math.max(...expectedMisses).toFixed(3)}`);
