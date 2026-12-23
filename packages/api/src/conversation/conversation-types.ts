import type { KnowledgeSource } from "../knowledge/knowledge-types.js";

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
  sources?: KnowledgeSource[];
  createdAt: string;
}

export interface ConversationRecord {
  id: string;
  visitorId: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}
