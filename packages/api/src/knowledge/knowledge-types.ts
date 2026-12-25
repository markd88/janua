import { z } from "zod";

export const businessInfoSchema = z
  .object({
    businessName: z.string(),
    phone: z.string(),
    email: z.string(),
    address: z.string(),
    storeHours: z.string(),
    services: z.string(),
    customFields: z.record(z.string(), z.string()),
  })
  .meta({ id: "BusinessInfo" });

export type BusinessInfo = z.infer<typeof businessInfoSchema>;

export const qaPairSchema = z
  .object({
    id: z.string(),
    question: z.string(),
    answer: z.string(),
    tags: z.array(z.string()),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "QaPair" });

export type QaPair = z.infer<typeof qaPairSchema>;

export type QaPairInput = Pick<QaPair, "question" | "answer" | "tags">;

export const contentSourceSchema = z
  .object({
    id: z.string(),
    type: z.enum(["website", "text"]),
    name: z.string(),
    url: z.string().optional().meta({ description: "The address, when type is website." }),
    text: z.string().optional().meta({ description: "The pasted text, when type is text." }),
    status: z.enum(["waiting", "reading", "ready", "failed"]),
    error: z.string().optional().meta({ description: "Why reading failed, when status is failed." }),
    warnings: z.array(z.string()),
    readFailure: z.string().optional().meta({
      description: "Why the last reading failed. The passages of an earlier one may still be in use.",
    }),
    pagesFound: z.number().int(),
    pagesRead: z.number().int(),
    passageCount: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "ContentSource", description: "A website or a text the merchant added." });

export type ContentSource = z.infer<typeof contentSourceSchema>;

export const contentSourceListItemSchema = contentSourceSchema.omit({ text: true }).meta({
  id: "ContentSourceListItem",
  description: "A source without its text, which can be long.",
});

export type ContentSourceListItem = z.infer<typeof contentSourceListItemSchema>;

export const MAX_PASSAGES_PER_SOURCE = 2_000;
export const MAX_PASSAGES_IN_TOTAL = 10_000;

/** What a search result and an answer need of a source. Leaves out its text, which can be long. */
export type SourceSummary = Pick<ContentSource, "id" | "type" | "name">;

export interface TextSourceInput {
  name: string;
  text: string;
}

export type ContentSourceInput = ({ type: "text" } & TextSourceInput) | { type: "website"; url: string };

/** A piece of a content source, as it is searched and put in the prompt. */
export interface Passage {
  id: string;
  sourceId: string;
  pageUrl?: string;
  pageTitle: string;
  heading: string;
  content: string;
}

export type PassageDraft = Omit<Passage, "id" | "sourceId">;

export const knowledgeSourceSchema = z
  .object({
    type: z.enum(["qa", "business_info", "page", "text"]),
    id: z.string().optional().meta({ description: "The FAQ, when type is qa." }),
    question: z.string().optional().meta({ description: "The question of the FAQ, when type is qa." }),
    field: z.string().optional().meta({ description: "The label of the fact, when type is business_info." }),
    url: z.string().optional().meta({ description: "The address of the page, when type is page." }),
    title: z.string().optional().meta({ description: "The title of the page, when type is page." }),
    name: z.string().optional().meta({ description: "The name of the text, when type is text." }),
  })
  .meta({ id: "KnowledgeSource", description: "An approved fact that an answer was based on." });

export type KnowledgeSource = z.infer<typeof knowledgeSourceSchema>;

/** What the search found to fit a message best. `key` is an ID, or the address of a page. */
export interface KnowledgeMatch {
  kind: "faq" | "page" | "text";
  key: string;
  label: string;
}

export interface KnowledgeContext {
  promptPart: string;
  sources: KnowledgeSource[];
}

/** What a new installation knows about, until the merchant replaces it. */
export const DEMO_BUSINESS_INFO: BusinessInfo = {
  businessName: "Janua Spa",
  phone: "+1-555-0130",
  email: "hello@januaspa.example",
  address: "123 Wellness Avenue",
  storeHours: "Mon-Sat 10am-7pm",
  services: "Janua Spa offers massage therapy, facials, body treatments, and gift cards.",
  customFields: {},
};

export const DEMO_QA_PAIR: QaPairInput & { id: string } = {
  id: "qa_demo_1",
  question: "What services do you offer?",
  answer: "Janua Spa offers massage therapy, facials, body treatments, and gift cards.",
  tags: [],
};
