import { isDeepStrictEqual } from "node:util";
import { NotFoundError } from "../common/error/app-error.js";
import { cutTitle } from "../common/text/cut-title.js";
import type { BusinessInfoDao } from "./business-info-dao.js";
import { isCoveredByBusinessInfo } from "./business-info-match-util.js";
import type { KnowledgeDao } from "./knowledge-dao.js";
import {
  DEMO_BUSINESS_INFO,
  DEMO_QA_PAIR,
  type BusinessInfo,
  type KnowledgeContext,
  type KnowledgeMatch,
  type KnowledgeSource,
  type Passage,
  type QaPair,
  type QaPairInput,
  type SourceSummary,
} from "./knowledge-types.js";
import type { PassageDao } from "./passage-dao.js";
import { referenceBlock } from "./reference-block-util.js";
import type { RetrievalService, RetrievedItem, SearchResult } from "./retrieval-service.js";
import type { SourceDao } from "./source-dao.js";

const MAX_KNOWLEDGE_CHARACTERS = 8_000;
const MAX_FILL_FAQ_CHARACTERS = 4_000;
const MAX_SOURCE_NAMES = 30;
const MAX_PAGE_TITLES = 30;
const MAX_FOUND_PASSAGES = 3;
const MAX_NAME_CHARACTERS = 80;
const EXCERPT_CHARACTERS = 200;

/** The demo has a text in each of them. */
const BUSINESS_TEXT_FIELDS = ["businessName", "phone", "email", "address", "storeHours", "services"] as const;

const NO_BUSINESS_INFO: BusinessInfo = {
  businessName: "",
  phone: "",
  email: "",
  address: "",
  storeHours: "",
  services: "",
  customFields: {},
};

/** What the model is told about this message, for the answer and for the check that it concerns the business. */
export interface BuiltContext {
  /** Empty while the demo is left out. */
  businessInfo: BusinessInfo;
  qaPairs: QaPair[];
  context: KnowledgeContext;
  /** Whether the search found something about the message, and not only a word that both have by chance. */
  matched: boolean;
  /** Whether something matches by its words. A match by meaning alone is weaker evidence. */
  matchedByWords: boolean;
  /** What fits the message best, or null when nothing matches. */
  bestMatch: KnowledgeMatch | null;
  /** Whether the business info above says something about every word of the message. */
  isCoveredByBusinessInfo: boolean;
  /** Whether the demo business info and FAQ are left out. */
  demoLeftOut: boolean;
  /** Some of the sources that have passages. Like the texts below, each is on one line and cut to a length. */
  sourceNames: string[];
  pageTitles: string[];
  /** The best passages the search found, also those that only share a word with the message. */
  foundPassages: Array<{ heading: string; excerpt: string }>;
}

/** A piece of the knowledge part of the prompt, and what an answer that had it cites, if anything. */
interface ContextEntry {
  text: string;
  source?: KnowledgeSource;
}

export type KnowledgeService = ReturnType<typeof createKnowledgeService>;

export function createKnowledgeService({
  businessInfoDao,
  knowledgeDao,
  sourceDao,
  passageDao,
  retrievalService,
}: {
  businessInfoDao: BusinessInfoDao;
  knowledgeDao: KnowledgeDao;
  sourceDao: SourceDao;
  passageDao: PassageDao;
  retrievalService: RetrievalService;
}) {
  /**
   * The sources the assistant can answer from: those with passages, whatever their status. A website that is being
   * read again, or whose new reading failed, is still answered from its old passages.
   */
  function sourcesInUse(): SourceSummary[] {
    return sourceDao.listWithPassages();
  }

  /**
   * Whether the business info is still the untouched demo while a source is in use. The demo's invented facts would
   * then stand next to real ones, so they are left out of the answers. Nothing is deleted.
   */
  function leavesDemoOut(businessInfo: BusinessInfo, sources: SourceSummary[]): boolean {
    return sources.length > 0 && isDeepStrictEqual(businessInfo, DEMO_BUSINESS_INFO);
  }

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

    demoLeftOut(): boolean {
      return leavesDemoOut(businessInfoDao.get(), sourcesInUse());
    },

    /**
     * Whether the business has a name and no field still has the text of the demo. A new name alone is not enough:
     * visitors would get the phone number and the services of the demo as facts.
     */
    hasOwnBusinessInfo(): boolean {
      const info = businessInfoDao.get();
      const hasDemoText = BUSINESS_TEXT_FIELDS.some((field) => info[field].trim() === DEMO_BUSINESS_INFO[field]);
      return info.businessName.trim() !== "" && !hasDemoText;
    },

    /** Whether answers can use a source, or an FAQ other than the untouched demo one. */
    hasOwnKnowledge(): boolean {
      return sourcesInUse().length > 0 || knowledgeDao.list().some((pair) => !isDemoQaPair(pair));
    },

    listQaPairs(): QaPair[] {
      return knowledgeDao.list();
    },

    createQaPair(input: QaPairInput): QaPair {
      return knowledgeDao.inTransaction(() => {
        const pair = knowledgeDao.create(input);
        retrievalService.requestFaqs();
        return pair;
      });
    },

    updateQaPair(id: string, input: QaPairInput): QaPair {
      return knowledgeDao.inTransaction(() => {
        const pair = knowledgeDao.update(id, input);
        if (!pair) throw new NotFoundError("FAQ not found");
        retrievalService.requestFaqs();
        return pair;
      });
    },

    deleteQaPair(id: string): void {
      if (!knowledgeDao.delete(id)) throw new NotFoundError("FAQ not found");
      retrievalService.resetIndex();
    },

    /** The approved facts to put in the prompt for this message, with all the FAQs. */
    async buildContext(userMessage: string): Promise<BuiltContext> {
      const search = await retrievalService.search(userMessage);
      const sources = sourcesInUse();
      const storedInfo = businessInfoDao.get();
      const demoLeftOut = leavesDemoOut(storedInfo, sources);
      const isUsed = (pair: QaPair) => !(demoLeftOut && isDemoQaPair(pair));

      const businessInfo = demoLeftOut ? NO_BUSINESS_INFO : storedInfo;
      const qaPairs = knowledgeDao.list().filter(isUsed);
      const items = search.items.filter((item) => item.kind !== "faq" || isUsed(item.pair));
      // The other FAQs follow what matched: the model can answer from one that shares no word with the question.
      const best = items.find((item) => item.isMatch);
      const matchedIds = new Set(items.map((item) => item.kind === "faq" && item.pair.id));
      const otherFaqs = qaPairs.filter((pair) => !matchedIds.has(pair.id));

      return {
        businessInfo,
        qaPairs,
        context: buildKnowledgeContext({ businessInfo, items, otherFaqs }),
        matched: items.some((item) => item.isMatch),
        matchedByWords: items.some((item) => item.matchesByWords),
        bestMatch: best ? toMatch(best) : null,
        isCoveredByBusinessInfo: isCoveredByBusinessInfo(userMessage, businessInfo),
        demoLeftOut,
        sourceNames: sources.slice(0, MAX_SOURCE_NAMES).map(({ name }) => oneLine(name, MAX_NAME_CHARACTERS)),
        pageTitles: passageDao.listPageTitles(MAX_PAGE_TITLES).map((title) => oneLine(title, MAX_NAME_CHARACTERS)),
        foundPassages: items
          .flatMap((item) => (item.kind === "passage" ? [item.passage] : []))
          .slice(0, MAX_FOUND_PASSAGES)
          .map(({ heading, content }) => ({
            heading: oneLine(heading, MAX_NAME_CHARACTERS),
            excerpt: oneLine(content, EXCERPT_CHARACTERS),
          })),
      };
    },
  };
}

function toMatch(item: RetrievedItem): KnowledgeMatch {
  if (item.kind === "faq") return { kind: "faq", key: item.pair.id, label: cutTitle(item.pair.question) };
  const { passage, source } = item;
  return passage.pageUrl
    ? { kind: "page", key: passage.pageUrl, label: cutTitle(passage.pageTitle || passage.pageUrl) }
    : { kind: "text", key: source.id, label: cutTitle(source.name) };
}

/** Keeps a text from looking like another part of the prompt it is listed in. */
function oneLine(text: string, maxCharacters: number): string {
  return text.replace(/\s+/g, " ").trim().slice(0, maxCharacters);
}

/** Whether this is the demo FAQ as it was added: one the merchant has changed is theirs. */
function isDemoQaPair({ id, question, answer }: QaPair): boolean {
  return id === DEMO_QA_PAIR.id && question === DEMO_QA_PAIR.question && answer === DEMO_QA_PAIR.answer;
}

/**
 * The business info, whole, then as many of the items as fit, taken in their order, then as many of the FAQs that did
 * not match, within a limit of their own as well. One that does not fit is left out, and the next is tried. Matched
 * FAQs are put first, then passages, then the other FAQs. A passage that only shares a word with the message is not
 * among the sources.
 */
export function buildKnowledgeContext({
  businessInfo,
  items,
  otherFaqs,
}: {
  businessInfo: BusinessInfo;
  items: SearchResult[];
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
      passages.length > 0 ? referenceBlock(passages.map((entry) => entry.text)) : "",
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
    else {
      const source = item.isMatch ? passageSource(item.passage, item.source) : undefined;
      add(passages, { text: formatPassage(item.passage), source });
    }
  }
  let fillCharacters = 0;
  for (const pair of otherFaqs) {
    const entry = faqEntry(pair);
    const characters = fillCharacters + entry.text.length;
    if (characters <= MAX_FILL_FAQ_CHARACTERS && add(fill, entry)) fillCharacters = characters;
  }

  const sources = [...business.sources, ...[...faqs, ...passages, ...fill].flatMap((entry) => entry.source ?? [])];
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

function passageSource(passage: Passage, source: SourceSummary): KnowledgeSource {
  return passage.pageUrl
    ? { type: "page", url: passage.pageUrl, title: passage.pageTitle }
    : { type: "text", name: source.name };
}
