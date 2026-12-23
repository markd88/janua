import { ModelUnavailableError, type LlmClient } from "../clients/llm/llm-types.js";
import { failureDetails, logFailure } from "../common/error/log-failure.js";
import type { KnowledgeDao } from "./knowledge-dao.js";
import type { Passage, QaPair, SourceSummary } from "./knowledge-types.js";
import type { PassageDao } from "./passage-dao.js";
import { isSameWord, questionWords, wordsOf } from "./question-words-util.js";
import { fuseRanks } from "./rank-fusion.js";
import type { SourceDao } from "./source-dao.js";
import { createVectorIndex } from "./vector-index.js";

const WORD_SEARCH_LIMIT = 20;
const MEANING_SEARCH_LIMIT = 20;
/** Texts less similar than this are not about the same thing. */
const MIN_SIMILARITY = 0.35;
const MAX_PASSAGES_PER_PAGE = 3;
/** An FAQ is an answer the merchant wrote on purpose. */
const FAQ_BOOST = 1.5;
const QUESTION_TIMEOUT_MS = 3_000;
/** How long saving a source waits for its vectors. Ollama may first have to download the model. */
const SOURCE_WAIT_MS = 10_000;
/** Embedding models refuse or cut longer texts. The heading of a passage and an FAQ have no lower limit of their own. */
const MAX_EMBEDDED_CHARACTERS = 4_000;
const MEANING_OFF_WARNING = "Search by meaning is off for this source: ";

export type RetrievedItem =
  { kind: "faq"; pair: QaPair } | { kind: "passage"; passage: Passage; source: SourceSummary };

interface RankedItem {
  key: string;
  item: RetrievedItem;
  boost?: number;
}

export type RetrievalService = ReturnType<typeof createRetrievalService>;

/** Finds FAQs and passages by words and by meaning, and keeps the vectors that the search by meaning needs. */
export function createRetrievalService({
  knowledgeDao,
  passageDao,
  sourceDao,
  llm,
}: {
  knowledgeDao: KnowledgeDao;
  passageDao: PassageDao;
  sourceDao: SourceDao;
  llm: LlmClient;
}) {
  const embed = llm.embed?.bind(llm);
  const index = createVectorIndex();
  /** The model whose vectors the index holds. Undefined when they have to be loaded before the next search. */
  let indexedModel: string | undefined;
  let lastJob = Promise.resolve();

  function resetIndex(): void {
    indexedModel = undefined;
  }

  /** Awaits nothing, so no other work can see a half-filled index or fill it at the same time. */
  function loadIndex(model: string): void {
    if (indexedModel === model) return;
    index.replaceAll([
      ...knowledgeDao.listVectors(model).map(({ id, vector }) => ({ key: faqKey(id), vector })),
      ...passageDao.listVectors(model).map(({ id, vector }) => ({ key: passageKey(id), vector })),
    ]);
    indexedModel = model;
  }

  /** The keys of the nearest FAQs and passages, nearest first. None if the question cannot be embedded in time. */
  async function searchByMeaning(question: string): Promise<string[]> {
    if (!embed || !(knowledgeDao.hasVectors() || passageDao.hasVectors())) return [];
    try {
      const { model, vectors } = await withinTime(embed([question]), QUESTION_TIMEOUT_MS);
      loadIndex(model);
      return index.search(vectors[0], MEANING_SEARCH_LIMIT, MIN_SIMILARITY).map(({ key }) => key);
    } catch (error) {
      logFailure("knowledge.search_failed", error, { step: "meaning" });
      return [];
    }
  }

  /** Runs one job after the other, so that the last one for a source or an FAQ sees its latest text. Never rejects. */
  function enqueue(job: () => Promise<void>): Promise<void> {
    lastJob = lastJob.then(job).catch((error) => logFailure("knowledge.embedding_failed", error));
    return lastJob;
  }

  /** Replaces the warning that search by meaning is off, or removes it when there is no failure. */
  function setMeaningWarning(sourceId: string, failure?: unknown): void {
    const source = sourceDao.get(sourceId);
    if (!source) return;
    const warnings = source.warnings.filter((warning) => !warning.startsWith(MEANING_OFF_WARNING));
    if (failure !== undefined) warnings.push(`${MEANING_OFF_WARNING}${describeFailure(failure)}`);
    sourceDao.setWarnings(sourceId, warnings);
  }

  async function embedPassages(embedTexts: NonNullable<LlmClient["embed"]>, sourceId: string, model?: string) {
    const passages = passageDao.listToEmbed(sourceId, model);
    if (passages.length === 0) return;
    try {
      const embedded = await embedTexts(passages.map(passageText));
      passageDao.setVectors(
        embedded.model,
        passages.map(({ id }, position) => ({ id, vector: embedded.vectors[position] })),
      );
      resetIndex();
      setMeaningWarning(sourceId);
    } catch (error) {
      logFailure("knowledge.embedding_failed", error, { sourceId });
      setMeaningWarning(sourceId, error);
    }
  }

  async function embedPairs(embedTexts: NonNullable<LlmClient["embed"]>, model?: string) {
    const pairs = knowledgeDao.listToEmbed(model);
    if (pairs.length === 0) return;
    const embedded = await embedTexts(pairs.map(pairText));
    pairs.forEach((pair, position) => knowledgeDao.setVector(pair, embedded.model, embedded.vectors[position]));
    resetIndex();
  }

  return {
    /** Whether the provider has an embedding model. */
    searchesByMeaning: embed !== undefined,

    /** Call after deleting an FAQ or passages. The methods that embed do it themselves. */
    resetIndex,

    /** The FAQs and passages that match the question, best first. `matched` says whether there are any. */
    async search(question: string): Promise<{ items: RetrievedItem[]; matched: boolean }> {
      const nearestKeys = await searchByMeaning(question);

      // Nothing is awaited from here on, so all of it is read from the same state of the database.
      const pairs = knowledgeDao.list();
      const nearestIds = nearestKeys.flatMap((key) => (key.startsWith(PASSAGE_PREFIX) ? [idOf(key)] : []));
      const byKey = new Map(
        [...pairs.map(rankFaq), ...passageDao.listByIds(nearestIds).map(rankPassage)].map((entry) => [
          entry.key,
          entry,
        ]),
      );
      const results = fuseRanks<RetrievedItem>([
        searchFaqsByWords(pairs, question).map(rankFaq),
        passageDao.searchByWords(question, WORD_SEARCH_LIMIT).map(rankPassage),
        nearestKeys.flatMap((key) => byKey.get(key) ?? []),
      ]);
      const items = limitPerPage(results.map((result) => result.item));
      return { items, matched: items.length > 0 };
    },

    /**
     * Gives the source's new passages their vectors. A failure becomes a warning of the source. Resolves after
     * 10 seconds at the latest, and then the work goes on by itself.
     */
    async embedSource(sourceId: string): Promise<void> {
      resetIndex();
      if (!embed) return;
      const job = enqueue(() => embedPassages(embed, sourceId));
      // It never fails, so the only error is that it takes longer.
      await withinTime(job, SOURCE_WAIT_MS).catch(() => undefined);
    },

    /** Gives new and changed FAQs their vectors. A failure is logged. */
    async embedFaqs(): Promise<void> {
      resetIndex();
      if (embed) await enqueue(() => embedPairs(embed));
    },

    /** Gives a vector of the current model to everything that has none, also after a change of model. Never rejects. */
    async reembedOutdated(): Promise<void> {
      if (!embed || (passageDao.countAll() === 0 && knowledgeDao.list().length === 0)) return;
      try {
        // Only an answer says which model is the current one.
        const { model } = await embed(["model"]);
        const sourceIds = passageDao.listSourcesToEmbed(model);
        await Promise.all([
          enqueue(() => embedPairs(embed, model)),
          ...sourceIds.map((sourceId) => enqueue(() => embedPassages(embed, sourceId, model))),
        ]);
      } catch (error) {
        logFailure("knowledge.embedding_failed", error);
        for (const sourceId of passageDao.listSourcesToEmbed()) setMeaningWarning(sourceId, error);
      }
    },
  };
}

const FAQ_PREFIX = "faq:";
const PASSAGE_PREFIX = "passage:";

function faqKey(id: string): string {
  return `${FAQ_PREFIX}${id}`;
}

function passageKey(id: string): string {
  return `${PASSAGE_PREFIX}${id}`;
}

function idOf(key: string): string {
  return key.slice(key.indexOf(":") + 1);
}

function rankFaq(pair: QaPair): RankedItem {
  return { key: faqKey(pair.id), item: { kind: "faq", pair }, boost: FAQ_BOOST };
}

function rankPassage(found: { passage: Passage; source: SourceSummary }): RankedItem {
  return { key: passageKey(found.passage.id), item: { kind: "passage", ...found } };
}

/** The FAQs that hold a word of the question, those with more of its words first. */
function searchFaqsByWords(pairs: QaPair[], question: string): QaPair[] {
  const words = questionWords(question);
  return pairs
    .map((pair) => ({ pair, score: scorePair(pair, words) }))
    .filter((scored) => scored.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, WORD_SEARCH_LIMIT)
    .map((scored) => scored.pair);
}

function scorePair(pair: QaPair, words: string[]): number {
  const pairWords = wordsOf(`${pair.question} ${pair.answer} ${pair.tags.join(" ")}`);
  return words.filter((word) => pairWords.some((pairWord) => isSameWord(word, pairWord))).length;
}

/** A text source counts as one page. */
function limitPerPage(items: RetrievedItem[]): RetrievedItem[] {
  const counts = new Map<string, number>();
  return items.filter((item) => {
    if (item.kind === "faq") return true;
    const page = item.passage.pageUrl ?? item.passage.sourceId;
    const count = (counts.get(page) ?? 0) + 1;
    counts.set(page, count);
    return count <= MAX_PASSAGES_PER_PAGE;
  });
}

function passageText({ pageTitle, heading, content }: Passage): string {
  return [pageTitle, heading, content].filter(Boolean).join("\n").slice(0, MAX_EMBEDDED_CHARACTERS);
}

function pairText({ question, answer }: QaPair): string {
  return `${question}\n${answer}`.slice(0, MAX_EMBEDDED_CHARACTERS);
}

/** A reason to show the merchant. Leaves out the message of an unknown error, which can hold a secret. */
function describeFailure(error: unknown): string {
  if (error instanceof ModelUnavailableError) return error.message;
  const { status, code, errorType } = failureDetails(error);
  if (status) return `the model provider answered with HTTP ${status}${code ? ` (${code})` : ""}`;
  if (code) return `the model provider could not be reached (${code})`;
  return `the embedding request failed (${errorType})`;
}

/** Resolves or rejects as the work does, or rejects once the time is up. The work itself is not stopped. */
async function withinTime<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeUp = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DOMException(`No result in ${timeoutMs} ms`, "TimeoutError")), timeoutMs);
  });
  try {
    return await Promise.race([work, timeUp]);
  } finally {
    clearTimeout(timer);
  }
}
