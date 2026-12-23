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

export const knowledgeSourceSchema = z
  .object({
    type: z.enum(["qa", "business_info"]),
    id: z.string().optional().meta({ description: "The FAQ, when type is qa." }),
    question: z.string().optional().meta({ description: "The question of the FAQ, when type is qa." }),
    field: z.string().optional().meta({ description: "The label of the fact, when type is business_info." }),
  })
  .meta({ id: "KnowledgeSource", description: "An approved fact that an answer was based on." });

export type KnowledgeSource = z.infer<typeof knowledgeSourceSchema>;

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
