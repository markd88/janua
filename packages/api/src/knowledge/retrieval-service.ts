import type { ContentSource, Passage, QaPair } from "./knowledge-types.js";
import type { KnowledgeDao } from "./knowledge-dao.js";
import type { PassageDao } from "./passage-dao.js";
import { questionWords } from "./question-words-util.js";
import { fuseRanks } from "./rank-fusion.js";

const WORD_SEARCH_LIMIT = 20;
const MAX_PASSAGES_PER_PAGE = 3;
/** An FAQ is an answer the merchant wrote on purpose. */
const FAQ_BOOST = 1.5;

export type RetrievedItem =
  { kind: "faq"; pair: QaPair } | { kind: "passage"; passage: Passage; source: ContentSource };

export type RetrievalService = ReturnType<typeof createRetrievalService>;

export function createRetrievalService({
  knowledgeDao,
  passageDao,
}: {
  knowledgeDao: KnowledgeDao;
  passageDao: PassageDao;
}) {
  /** The FAQs that hold a word of the question, those with more of its words first. */
  function searchFaqs(question: string): QaPair[] {
    const words = questionWords(question);
    return knowledgeDao
      .list()
      .map((pair) => ({ pair, score: scorePair(pair, words) }))
      .filter((scored) => scored.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, WORD_SEARCH_LIMIT)
      .map((scored) => scored.pair);
  }

  return {
    /** The FAQs and passages that match the question, best first. `matched` says whether there are any. */
    async search(question: string): Promise<{ items: RetrievedItem[]; matched: boolean }> {
      const faqs = searchFaqs(question).map((pair) => ({
        key: `faq:${pair.id}`,
        item: { kind: "faq", pair } as RetrievedItem,
        boost: FAQ_BOOST,
      }));
      const passages = passageDao.searchByWords(question, WORD_SEARCH_LIMIT).map((found) => ({
        key: `passage:${found.passage.id}`,
        item: { kind: "passage", ...found } as RetrievedItem,
      }));
      const items = limitPerPage(fuseRanks([faqs, passages]).map((result) => result.item));
      return { items, matched: items.length > 0 };
    },
  };
}

function scorePair(pair: QaPair, words: string[]): number {
  const haystack = `${pair.question} ${pair.answer} ${pair.tags.join(" ")}`
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ");
  return words.filter((word) => haystack.includes(word)).length;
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
