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

type LegacyBusinessInfo = Omit<BusinessInfo, "services"> & {
  services?: string | string[];
  service_area?: string;
};

export function normalizeBusinessInfo(input: LegacyBusinessInfo): BusinessInfo {
  return {
    business_name: input.business_name ?? "",
    phone: input.phone ?? "",
    email: input.email ?? "",
    address: input.address ?? "",
    store_hours: input.store_hours ?? "",
    services: normalizeServices(input.services),
    custom_fields: input.custom_fields ?? {},
  };
}

function normalizeServices(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value.join(", ");
  return value ?? "";
}
