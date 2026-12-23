import { z } from "../../lib/zod.js";

/** The fields of the form. What they may contain is up to the server, whose message says what is wrong. */
export const businessInfoFormSchema = z.object({
  businessName: z.string(),
  phone: z.string(),
  email: z.string(),
  address: z.string(),
  storeHours: z.string(),
  services: z.string(),
});

export type BusinessInfoFormValues = z.infer<typeof businessInfoFormSchema>;

/** The stored info, with the custom fields, which the form does not show. */
export const businessInfoSchema = businessInfoFormSchema.extend({
  customFields: z.record(z.string(), z.string()),
});
