import { z } from "../../lib/zod.js";

/** The same limit as the server's, so that a long paste is not sent only to be refused. */
const MAX_TEXT_LENGTH = 30_000;

export const websiteSchema = z.object({
  url: z.url({ protocol: /^https?$/, error: "Enter an address that starts with http:// or https://" }),
});

export type WebsiteValues = z.infer<typeof websiteSchema>;

export const textSourceSchema = z.object({
  name: z.string().trim().min(1, "Enter a title"),
  text: z.string().trim().min(1, "Enter the text").max(MAX_TEXT_LENGTH, "The text can be at most 30,000 characters"),
});

export type TextSourceValues = z.infer<typeof textSourceSchema>;
