import { NotFoundError } from "../common/error/app-error.js";
import type { BusinessInfoDao } from "./business-info-dao.js";
import type { KnowledgeDao } from "./knowledge-dao.js";
import {
  DEMO_QA_PAIR,
  type BusinessInfo,
  type ContentSource,
  type KnowledgeContext,
  type KnowledgeSource,
  type Passage,
  type QaPair,
  type QaPairInput,
} from "./knowledge-types.js";
import type { RetrievalService, RetrievedItem } from "./retrieval-service.js";

const MAX_KNOWLEDGE_CHARACTERS = 8_000;
const MAX_FILL_FAQ_CHARACTERS = 4_000;

/** A piece of the knowledge part of the prompt, and what an answer that had it cites. */
interface ContextEntry {
  text: string;
  source: KnowledgeSource;
}

export type KnowledgeService = ReturnType<typeof createKnowledgeService>;

export function createKnowledgeService({
  businessInfoDao,
  knowledgeDao,
  retrievalService,
}: {
  businessInfoDao: BusinessInfoDao;
  knowledgeDao: KnowledgeDao;
  retrievalService: RetrievalService;
}) {
  return {
    /** Gives a new installation the demo FAQ, once: a merchant who deletes it does not get it back. */
    ensureDemoContent(): void {
      if (knowledgeDao.isDemoSeeded()) return;
      if (knowledgeDao.list().length === 0) knowledgeDao.create(DEMO_QA_PAIR);
      knowledgeDao.markDemoSeeded();
    },

    getBusinessInfo(): BusinessInfo {
      return businessInfoDao.get();
    },

    setBusinessInfo(info: BusinessInfo): BusinessInfo {
      businessInfoDao.set(info);
      return businessInfoDao.get();
    },

    listQaPairs(): QaPair[] {
      return knowledgeDao.list();
    },

    createQaPair(input: QaPairInput): QaPair {
      return knowledgeDao.create(input);
    },

    updateQaPair(id: string, input: QaPairInput): QaPair {
      const pair = knowledgeDao.update(id, input);
      if (!pair) throw new NotFoundError("FAQ not found");
      return pair;
    },

    deleteQaPair(id: string): void {
      if (!knowledgeDao.delete(id)) throw new NotFoundError("FAQ not found");
    },

    /**
     * The approved facts to put in the prompt for this message, with all the FAQs. `matched` says whether the search
     * found anything for the message.
     */
    async buildContext(
      userMessage: string,
    ): Promise<{ businessInfo: BusinessInfo; qaPairs: QaPair[]; context: KnowledgeContext; matched: boolean }> {
      const { items, matched } = await retrievalService.search(userMessage);
      const businessInfo = businessInfoDao.get();
      const qaPairs = knowledgeDao.list();
      // The other FAQs follow what matched: the model can answer from one that shares no word with the question.
      const matchedIds = new Set(items.map((item) => item.kind === "faq" && item.pair.id));
      const otherFaqs = qaPairs.filter((pair) => !matchedIds.has(pair.id));
      const context = buildKnowledgeContext({ businessInfo, items, otherFaqs });
      return { businessInfo, qaPairs, context, matched };
    },
  };
}

/**
 * The business info, whole, then as many of the items as fit, taken in their order, then as many of the FAQs that did
 * not match, within a limit of their own as well. One that does not fit is left out, and the next is tried. Matched
 * FAQs are put first, then passages, then the other FAQs.
 */
export function buildKnowledgeContext({
  businessInfo,
  items,
  otherFaqs,
}: {
  businessInfo: BusinessInfo;
  items: RetrievedItem[];
  otherFaqs: QaPair[];
}): KnowledgeContext {
  const business = formatBusinessInfo(businessInfo);
  const faqs: ContextEntry[] = [];
  const passages: ContextEntry[] = [];
  const fill: ContextEntry[] = [];
  const render = () =>
    [
      business.text,
      ...withHeading("Q&A:", faqs),
      ...passages.map((entry) => entry.text),
      // Headed again after passages, so that the FAQs do not read as part of the last page.
      ...(faqs.length > 0 && passages.length === 0 ? fill.map((entry) => entry.text) : withHeading("Q&A:", fill)),
    ]
      .filter(Boolean)
      .join("\n\n");
  /** Adds the entry, unless the text would be too long with it. */
  const add = (list: ContextEntry[], entry: ContextEntry) => {
    list.push(entry);
    if (render().length <= MAX_KNOWLEDGE_CHARACTERS) return true;
    list.pop();
    return false;
  };

  for (const item of items) {
    if (item.kind === "faq") add(faqs, faqEntry(item.pair));
    else add(passages, { text: formatPassage(item.passage), source: passageSource(item.passage, item.source) });
  }
  let fillCharacters = 0;
  for (const pair of otherFaqs) {
    const entry = faqEntry(pair);
    const characters = fillCharacters + entry.text.length;
    if (characters <= MAX_FILL_FAQ_CHARACTERS && add(fill, entry)) fillCharacters = characters;
  }

  const sources = [...business.sources, ...[...faqs, ...passages, ...fill].map((entry) => entry.source)];
  // Several passages of one page or text are one source of the answer.
  return { promptPart: render(), sources: [...new Map(sources.map((s) => [JSON.stringify(s), s])).values()] };
}

function withHeading(heading: string, entries: ContextEntry[]): string[] {
  return entries.length > 0 ? [heading, ...entries.map((entry) => entry.text)] : [];
}

function faqEntry(pair: QaPair): ContextEntry {
  return { text: formatPair(pair), source: { type: "qa", id: pair.id, question: pair.question } };
}

function formatBusinessInfo(businessInfo: BusinessInfo): { text: string; sources: KnowledgeSource[] } {
  const lines = [
    ["business_name", businessInfo.businessName],
    ["phone", businessInfo.phone],
    ["email", businessInfo.email],
    ["address", businessInfo.address],
    ["store_hours", businessInfo.storeHours],
    ["services", businessInfo.services],
    ...Object.entries(businessInfo.customFields),
  ].filter(([, value]) => value.trim().length > 0);

  return {
    text: lines.length > 0 ? ["Business Info:", ...lines.map(([f, v]) => `- ${f}: ${v}`)].join("\n") : "",
    sources: lines.map(([field]) => ({ type: "business_info", field })),
  };
}

function formatPair(pair: QaPair): string {
  return `Q: ${pair.question}\nA: ${pair.answer}`;
}

function formatPassage({ pageTitle, heading, content }: Passage): string {
  const title = heading ? `${pageTitle} — ${heading}` : pageTitle;
  return `Page: ${title}\n${content}`;
}

function passageSource(passage: Passage, source: ContentSource): KnowledgeSource {
  return passage.pageUrl
    ? { type: "page", url: passage.pageUrl, title: passage.pageTitle }
    : { type: "text", name: source.name };
}
