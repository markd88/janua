import { z } from "zod";
import type { KnowledgeSource } from "../knowledge/knowledge-types.js";

const idSchema = z.string().trim().min(1).max(128);

/** What every request about a visitor's conversation carries. */
export const visitorRequestSchema = z.object({
  conversationId: idSchema,
  visitorId: idSchema,
  siteToken: idSchema,
});

export type VisitorRequest = z.infer<typeof visitorRequestSchema>;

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
