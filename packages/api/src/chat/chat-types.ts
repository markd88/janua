import { z } from "zod";
import { visitorRequestSchema } from "../conversation/conversation-types.js";
import type { KnowledgeSource } from "../knowledge/knowledge-types.js";

export const chatRequestSchema = visitorRequestSchema
  .extend({
    message: z.string().trim().min(1).max(4_000),
  })
  .meta({ id: "ChatRequest" });

export type ChatRequest = z.infer<typeof chatRequestSchema>;

export interface LeadCaptureDecision {
  shouldCapture: boolean;
  reason: "trigger_word" | "ai_judgement" | "answer_limit" | "none";
  detail?: string;
}

/** One server-sent event: `type` is the event name and the other fields are its JSON data. */
export type ChatEvent =
  | { type: "token"; content: string }
  | { type: "sources"; sources: KnowledgeSource[] }
  | ({ type: "lead" } & LeadCaptureDecision)
  | { type: "done"; ok: true; deduplicated?: true }
  | { type: "error"; message: string };
