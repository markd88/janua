import { z } from "zod";
import { visitorRequestSchema } from "./conversation/conversation-types.js";

export const chatSchema = visitorRequestSchema.extend({
  message: z.string().trim().min(1).max(4_000),
});
