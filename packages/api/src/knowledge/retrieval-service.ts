import { isDeepStrictEqual } from "node:util";
import { ModelUnavailableError, type LlmClient } from "../clients/llm/llm-types.js";
import { failureDetails, logFailure } from "../common/error/log-failure.js";
import { withTimeLimit } from "../common/time/time-limit.js";
import type { KnowledgeDao } from "./knowledge-dao.js";
import type { Passage, QaPair, SourceSummary } from "./knowledge-types.js";
import type { PassageDao } from "./passage-dao.js";
import { isSameWord, questionWords, wordsOf } from "./question-words-util.js";
import { fuseRanks } from "./rank-fusion.js";
import type { SourceDao } from "./source-dao.js";
import { minSimilarityFor } from "./similarity-threshold-util.js";
import { createVectorIndex } from "./vector-index.js";

const WORD_SEARCH_LIMIT = 20;
const MEANING_SEARCH_LIMIT = 20;
const MAX_PASSAGES_PER_PAGE = 3;
/** An FAQ is an answer the merchant wrote on purpose. */
const FAQ_BOOST = 1.5;
const QUESTION_TIMEOUT_MS = 3_000;
/** How long saving a source waits for its vectors. Ollama may first have to download the model. */
const SOURCE_WAIT_MS = 10_000;
/** Embedding models refuse or cut longer texts. The heading of a passage and an FAQ have no lower limit of their own. */
const MAX_EMBEDDED_CHARACTERS = 4_000;
const FIRST_RETRY_MS = 30_000;
const MAX_RETRY_MS = 10 * 60_000;
const MEANING_OFF_WARNING = "Search by meaning is off for this source: ";

export type RetrievedItem =
  { kind: "faq"; pair: QaPair } | { kind: "passage"; passage: Passage; source: SourceSummary };

/** `byWords` is false for an item that was found by its meaning alone. */
export type SearchResult = RetrievedItem & { byWords: boolean };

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
  minSimilarity,
}: {
  knowledgeDao: KnowledgeDao;
  passageDao: PassageDao;
  sourceDao: SourceDao;
  llm: LlmClient;
  /** Replaces the minimum that suits the embedding model. */
  minSimilarity?: number;
}) {
  const { embeddingModel: currentModel } = llm;
  const embed = llm.embed?.bind(llm);
  const index = createVectorIndex();
  /** The model whose vectors the index holds. Undefined when they have to be loaded before the next search. */
  let indexedModel: string | undefined;
  let lastJob: Promise<unknown> = Promise.resolve();
  let retryTimer: NodeJS.Timeout | undefined;
  /** How long the next retry waits. */
  let retryMs = FIRST_RETRY_MS;
  let isStopped = false;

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
    if (!embed || !currentModel) return [];
    if (!knowledgeDao.hasVectors(currentModel) && !passageDao.hasVectors(currentModel)) return [];
    try {
      const { model, vectors } = await withTimeLimit(QUESTION_TIMEOUT_MS, (signal) =>
        embed([question], "query", signal),
      );
      loadIndex(model);
      const threshold = minSimilarity ?? minSimilarityFor(model);
      return index.search(vectors[0], MEANING_SEARCH_LIMIT, threshold).map(({ key }) => key);
    } catch (error) {
      logFailure("knowledge.search_failed", error, { step: "meaning" });
      return [];
    }
  }

  /**
   * Runs one job after the other, so that the last one for a source or an FAQ sees its latest text. Never rejects:
   * resolves to whether the job succeeded.
   */
  function enqueue(job: () => Promise<void>): Promise<boolean> {
    const done = lastJob.then(job).then(
      () => true,
      (error) => {
        logFailure("knowledge.embedding_failed", error);
        return false;
      },
    );
    lastJob = done;
    return done;
  }

  /** Replaces the warning that search by meaning is off, or removes it when there is no failure. */
  function setMeaningWarning(sourceId: string, failure?: unknown): void {
    const source = sourceDao.get(sourceId);
    if (!source) return;
    const warnings = source.warnings.filter((warning) => !warning.startsWith(MEANING_OFF_WARNING));
    if (failure !== undefined) warnings.push(`${MEANING_OFF_WARNING}${describeFailure(failure)}`);
    if (!isDeepStrictEqual(warnings, source.warnings)) sourceDao.setState(sourceId, { warnings });
  }

  /** Gives the source's passages the vectors they lack, and sets or removes its warning. */
  async function embedPassages(sourceId: string): Promise<void> {
    if (!embed || !currentModel) return;
    try {
      const passages = passageDao.listToEmbed(sourceId, currentModel);
      if (passages.length > 0) {
        const { model, vectors } = await embed(passages.map(passageText), "document");
        passageDao.setVectors(
          model,
          passages.map(({ id }, position) => ({ id, vector: vectors[position] })),
        );
        resetIndex();
      }
    } catch (error) {
      setMeaningWarning(sourceId, error);
      throw error;
    }
    setMeaningWarning(sourceId);
  }

  async function embedPairs(): Promise<void> {
    if (!embed || !currentModel) return;
    const pairs = knowledgeDao.listToEmbed(currentModel);
    if (pairs.length === 0) return;
    const { model, vectors } = await embed(pairs.map(pairText), "document");
    pairs.forEach((pair, position) => knowledgeDao.setVector(pair, model, vectors[position]));
    resetIndex();
  }

  /** Whether everything has a vector of the current model afterwards. */
  async function embedOutdated(): Promise<boolean> {
    let succeeded = await enqueue(embedPairs);
    for (const { id } of sourceDao.listWithPassages()) {
      // Queued one by one, so that a source the merchant saves meanwhile is next in line.
      succeeded = (await enqueue(() => embedPassages(id))) && succeeded;
    }
    return succeeded;
  }

  /** Embeds what is missing, and tries again later while something fails. Never rejects. */
  async function embedOutdatedUntilDone(): Promise<void> {
    let succeeded = false;
    try {
      succeeded = await embedOutdated();
    } catch (error) {
      logFailure("knowledge.embedding_failed", error);
    }
    if (succeeded) retryMs = FIRST_RETRY_MS;
    else scheduleRetry();
  }

  /** One retry covers everything that is missing, so nothing is added to one that is already waiting. */
  function scheduleRetry(): void {
    if (isStopped || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void embedOutdatedUntilDone();
    }, retryMs);
    retryTimer.unref();
    retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
  }

  /** Embeds what was just saved. A failure is tried again later, also when nobody waits for the job any more. */
  async function embedSaved(job: () => Promise<void>): Promise<void> {
    resetIndex();
    if (embed && !(await enqueue(job))) scheduleRetry();
  }

  return {
    /** Whether the provider has an embedding model. */
    searchesByMeaning: embed !== undefined,

    /** Call after deleting an FAQ or passages. The methods that embed do it themselves. */
    resetIndex,

    /** The FAQs and passages that match the question, best first. `matched` says whether there are any. */
    async search(question: string): Promise<{ items: SearchResult[]; matched: boolean }> {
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
      const faqsByWords = searchFaqsByWords(pairs, question).map(rankFaq);
      const passagesByWords = passageDao.searchByWords(question, WORD_SEARCH_LIMIT).map(rankPassage);
      const keysByWords = new Set([...faqsByWords, ...passagesByWords].map(({ key }) => key));
      const results = fuseRanks<RetrievedItem>([
        faqsByWords,
        passagesByWords,
        nearestKeys.flatMap((key) => byKey.get(key) ?? []),
      ]);
      const items = limitPerPage(results.map(({ key, item }) => ({ ...item, byWords: keysByWords.has(key) })));
      return { items, matched: items.length > 0 };
    },

    /**
     * Gives the source's new passages their vectors. A failure becomes a warning of the source, and is tried
     * again later. Resolves after 10 seconds at the latest, and then the work goes on by itself.
     */
    async embedSource(sourceId: string): Promise<void> {
      const saved = embedSaved(() => embedPassages(sourceId));
      // It never fails, so the only error is that it takes longer.
      await withTimeLimit(SOURCE_WAIT_MS, () => saved).catch(() => undefined);
    },

    /** Gives new and changed FAQs their vectors. A failure is logged, and tried again later. */
    async embedFaqs(): Promise<void> {
      await embedSaved(embedPairs);
    },

    /**
     * Gives everything that lacks one a vector of the current model, also after a change of model. Resolves after the
     * first attempt and never rejects. While something fails, tries again later, waiting longer each time.
     */
    async reembedOutdated(): Promise<void> {
      if (embed && !isStopped) await embedOutdatedUntilDone();
    },

    /** Ends the retries. */
    stop(): void {
      isStopped = true;
      clearTimeout(retryTimer);
      retryTimer = undefined;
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
function limitPerPage(items: SearchResult[]): SearchResult[] {
  const counts = new Map<string, number>();
  return items.filter((item) => {
    if (item.kind === "faq") return true;
    const page = item.passage.pageUrl ?? item.passage.sourceId;
    const count = (counts.get(page) ?? 0) + 1;
    counts.set(page, count);
    return count <= MAX_PASSAGES_PER_PAGE;
  });
}

/** What is embedded of a passage. */
export function passageText({
  pageTitle,
  heading,
  content,
}: Pick<Passage, "pageTitle" | "heading" | "content">): string {
  return [pageTitle, heading, content].filter(Boolean).join("\n").slice(0, MAX_EMBEDDED_CHARACTERS);
}

function pairText({ question, answer }: QaPair): string {
  return `${question}\n${answer}`.slice(0, MAX_EMBEDDED_CHARACTERS);
}

/** A network error of Node or of its fetch, such as ECONNREFUSED. */
const NETWORK_ERROR = /^(E[A-Z]+$|EAI_|UND_ERR_)/;

/** A reason to show the merchant. One of a few fixed texts, because the error's own can hold a password or a key. */
function describeFailure(error: unknown): string {
  if (error instanceof ModelUnavailableError) return "the embedding model is not installed";
  const { status, code, errorType } = failureDetails(error);
  if (status) return `the model service refused the request (${status})`;
  if (errorType === "TimeoutError" || (code && NETWORK_ERROR.test(code))) return "the model service did not answer";
  return "the request to the model service failed";
}
