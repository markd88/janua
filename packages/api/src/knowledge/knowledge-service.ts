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
const MAX_FILL_FAQ_CHARACTERS = 2_000;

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
      const context = buildKnowledgeContext({ businessInfo, items: [...items, ...fillFaqs(qaPairs, items)] });
      return { businessInfo, qaPairs, context, matched };
    },
  };
}

/** The FAQs that did not match: whole ones, in the order of the list, up to the first that does not fit. */
function fillFaqs(qaPairs: QaPair[], matches: RetrievedItem[]): RetrievedItem[] {
  const matchedIds = new Set(matches.map((item) => item.kind === "faq" && item.pair.id));
  const items: RetrievedItem[] = [];
  let characters = 0;
  for (const pair of qaPairs) {
    if (matchedIds.has(pair.id)) continue;
    characters += formatPair(pair).length;
    if (characters > MAX_FILL_FAQ_CHARACTERS) break;
    items.push({ kind: "faq", pair });
  }
  return items;
}

/**
 * The business info, whole, then as many of the items as fit, taken in their order. An item that does not fit is
 * left out. FAQs are put before passages.
 */
export function buildKnowledgeContext({
  businessInfo,
  items,
}: {
  businessInfo: BusinessInfo;
  items: RetrievedItem[];
}): KnowledgeContext {
  const business = formatBusinessInfo(businessInfo);
  const faqs: Array<{ text: string; source: KnowledgeSource }> = [];
  const passages: typeof faqs = [];
  const render = () =>
    [business.text, faqs.length > 0 ? "Q&A:" : "", ...[...faqs, ...passages].map((entry) => entry.text)]
      .filter(Boolean)
      .join("\n\n");

  for (const item of items) {
    const list = item.kind === "faq" ? faqs : passages;
    list.push(
      item.kind === "faq"
        ? { text: formatPair(item.pair), source: { type: "qa", id: item.pair.id, question: item.pair.question } }
        : { text: formatPassage(item.passage), source: passageSource(item.passage, item.source) },
    );
    if (render().length > MAX_KNOWLEDGE_CHARACTERS) list.pop();
  }

  const sources = [...business.sources, ...[...faqs, ...passages].map((entry) => entry.source)];
  // Several passages of one page or text are one source of the answer.
  return { promptPart: render(), sources: [...new Map(sources.map((s) => [JSON.stringify(s), s])).values()] };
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
