import { z } from "zod";
import { knowledgeSourceSchema } from "../knowledge/knowledge-types.js";

const idSchema = z.string().trim().min(1).max(128);

/** What every request about a visitor's conversation carries. */
export const visitorRequestSchema = z.object({
  conversationId: idSchema,
  visitorId: idSchema,
  siteToken: idSchema,
});

export type VisitorRequest = z.infer<typeof visitorRequestSchema>;

export const conversationMessageSchema = z
  .object({
    role: z.enum(["user", "assistant"]),
    content: z.string(),
    sources: z.array(knowledgeSourceSchema).optional(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "ConversationMessage" });

export type ConversationMessage = z.infer<typeof conversationMessageSchema>;

export interface ConversationRecord {
  id: string;
  visitorId: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}
