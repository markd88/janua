import { NotFoundError } from "../common/error/app-error.js";
import type { BusinessInfoDao } from "./business-info-dao.js";
import type { KnowledgeDao } from "./knowledge-dao.js";
import {
  DEMO_QA_PAIR,
  type BusinessInfo,
  type KnowledgeContext,
  type KnowledgeSource,
  type QaPair,
  type QaPairInput,
} from "./knowledge-types.js";

export type KnowledgeService = ReturnType<typeof createKnowledgeService>;

export function createKnowledgeService({
  businessInfoDao,
  knowledgeDao,
}: {
  businessInfoDao: BusinessInfoDao;
  knowledgeDao: KnowledgeDao;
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

    /** The approved facts to put in the prompt for this message, with the knowledge they were chosen from. */
    buildContext(userMessage: string): { businessInfo: BusinessInfo; qaPairs: QaPair[]; context: KnowledgeContext } {
      const businessInfo = businessInfoDao.get();
      const qaPairs = knowledgeDao.list();
      return { businessInfo, qaPairs, context: buildKnowledgeContext({ businessInfo, qaPairs, userMessage }) };
    },
  };
}

export interface BuildKnowledgeContextInput {
  businessInfo: BusinessInfo;
  qaPairs: QaPair[];
  userMessage: string;
  maxCharacters?: number;
}

export function buildKnowledgeContext(input: BuildKnowledgeContextInput): KnowledgeContext {
  const maxCharacters = input.maxCharacters ?? 4_000;
  const sources: KnowledgeSource[] = [];
  const sections: string[] = [];

  const businessLines = [
    ["business_name", input.businessInfo.businessName],
    ["phone", input.businessInfo.phone],
    ["email", input.businessInfo.email],
    ["address", input.businessInfo.address],
    ["store_hours", input.businessInfo.storeHours],
    ["services", input.businessInfo.services],
    ...Object.entries(input.businessInfo.customFields),
  ].filter(([, value]) => value.trim().length > 0);

  if (businessLines.length > 0) {
    sections.push(
      [
        "Business Info:",
        ...businessLines.map(([field, value]) => {
          sources.push({ type: "business_info", field });
          return `- ${field}: ${value}`;
        }),
      ].join("\n"),
    );
  }

  const selectedPairs = selectRelevantPairs(input.qaPairs, input.userMessage);
  const qaLines: string[] = [];
  for (const pair of selectedPairs) {
    const next = [`Q: ${pair.question}`, `A: ${pair.answer}`].join("\n");
    const candidate = [...sections, "Q&A:", ...qaLines, next].join("\n\n");
    if (candidate.length > maxCharacters) break;
    qaLines.push(next);
    sources.push({ type: "qa", id: pair.id, question: pair.question });
  }

  if (qaLines.length > 0) {
    sections.push(["Q&A:", ...qaLines].join("\n\n"));
  }

  return {
    promptPart: sections.join("\n\n"),
    sources,
  };
}

function selectRelevantPairs(qaPairs: QaPair[], userMessage: string): QaPair[] {
  const terms = normalize(userMessage)
    .split(/\s+/)
    .filter((term) => term.length > 2);
  return [...qaPairs].sort((a, b) => {
    const scoreDiff = scorePair(b, terms) - scorePair(a, terms);
    if (scoreDiff !== 0) return scoreDiff;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

function scorePair(pair: QaPair, terms: string[]): number {
  const haystack = normalize(`${pair.question} ${pair.answer} ${pair.tags.join(" ")}`);
  return terms.reduce((score, term) => score + (haystack.includes(term) ? 1 : 0), 0);
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ");
}
