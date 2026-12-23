export interface BusinessInfo {
  business_name: string;
  phone: string;
  email: string;
  address: string;
  store_hours: string;
  services: string;
  custom_fields: Record<string, string>;
}

export interface QaPair {
  id: string;
  question: string;
  answer: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export type QaPairInput = Pick<QaPair, "question" | "answer" | "tags">;

export interface KnowledgeSource {
  type: "qa" | "business_info";
  id?: string;
  question?: string;
  field?: string;
}

export interface KnowledgeContext {
  promptPart: string;
  sources: KnowledgeSource[];
}

/** What a new installation knows about, until the merchant replaces it. */
export const DEMO_BUSINESS_INFO: BusinessInfo = {
  business_name: "Janua Spa",
  phone: "+1-555-0130",
  email: "hello@januaspa.example",
  address: "123 Wellness Avenue",
  store_hours: "Mon-Sat 10am-7pm",
  services: "Janua Spa offers massage therapy, facials, body treatments, and gift cards.",
  custom_fields: {},
};

export const DEMO_QA_PAIR: QaPairInput & { id: string } = {
  id: "qa_demo_1",
  question: "What services do you offer?",
  answer: "Janua Spa offers massage therapy, facials, body treatments, and gift cards.",
  tags: [],
};
