import { z } from "zod";
import { visitorRequestSchema } from "./conversation/conversation-types.js";

const shortTextSchema = z.string().trim().max(256);

export const chatSchema = visitorRequestSchema.extend({
  message: z.string().trim().min(1).max(4_000),
});

export const leadSchema = visitorRequestSchema.extend({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254).or(z.literal("")).optional(),
  phone: shortTextSchema.optional(),
  company: shortTextSchema.optional(),
  message: z.string().trim().min(1).max(2_000),
});

export const leadStatusSchema = z.object({
  status: z.enum(["new", "contacted", "not_interested"]),
});

export const adminLoginSchema = z.object({
  password: z.string().min(1).max(1_000),
});
