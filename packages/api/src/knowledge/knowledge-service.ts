import { NotFoundError } from "../common/error/app-error.js";
import type { JanuaStore } from "../db/store.js";
import type { BusinessInfo, KnowledgeContext, KnowledgeSource, QaPair, QaPairInput } from "./knowledge-types.js";

export type KnowledgeService = ReturnType<typeof createKnowledgeService>;

export function createKnowledgeService({ store }: { store: JanuaStore }) {
  return {
    getBusinessInfo(): BusinessInfo {
      return store.getBusinessInfo();
    },

    setBusinessInfo(info: BusinessInfo): BusinessInfo {
      store.setBusinessInfo(info);
      return store.getBusinessInfo();
    },

    listQaPairs(): QaPair[] {
      return store.listQAPairs();
    },

    /** Updates the pair with this id, or creates one when there is none. */
    upsertQaPair(input: QaPairInput & { id?: string }): QaPair {
      return store.upsertQAPair(input);
    },

    deleteQaPair(id: string): void {
      if (!store.deleteQAPair(id)) throw new NotFoundError("FAQ not found");
    },

    /** The approved facts to put in the prompt for this message, and where each came from. */
    buildContext(userMessage: string): KnowledgeContext {
      return buildKnowledgeContext({
        businessInfo: store.getBusinessInfo(),
        qaPairs: store.listQAPairs(),
        userMessage,
      });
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
    ["business_name", input.businessInfo.business_name],
    ["phone", input.businessInfo.phone],
    ["email", input.businessInfo.email],
    ["address", input.businessInfo.address],
    ["store_hours", input.businessInfo.store_hours],
    ["services", input.businessInfo.services],
    ...Object.entries(input.businessInfo.custom_fields),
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
