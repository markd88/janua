import { z } from "../../lib/zod.js";

/** What the merchant types for a FAQ. The server checks the rest, and its message says what is wrong. */
export const faqSchema = z.object({ question: z.string().min(1), answer: z.string().min(1) });

export type FaqValues = z.infer<typeof faqSchema>;
