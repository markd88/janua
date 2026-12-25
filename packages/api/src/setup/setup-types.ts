import { z } from "zod";

export const setupStatusSchema = z
  .object({
    isDismissed: z.boolean().meta({ description: "Whether the merchant has hidden the first steps." }),
    usesDefaultCredentials: z
      .boolean()
      .meta({ description: "Whether the Admin password or the API key is the default one, which everyone knows." }),
    hasOwnBusinessInfo: z.boolean().meta({ description: "False while any detail of the demo business is left." }),
    hasOwnKnowledge: z.boolean().meta({
      description: "Whether there is an FAQ other than the unchanged demo one, or a source that answers can use.",
    }),
    hasLead: z.boolean().meta({ description: "Whether a lead was ever captured, also if it has been deleted." }),
    widgetOrigin: z
      .string()
      .nullable()
      .meta({ description: "The first allowed website on which the widget was loaded. Null until then." }),
    allowedOrigins: z
      .array(z.string())
      .meta({ description: "The websites on which the widget works, from JANUA_ALLOWED_ORIGINS. `*` is every one." }),
    hasNotifications: z.boolean().meta({ description: "Whether new leads are sent to an address." }),
  })
  .meta({ id: "SetupStatus", description: "What is done of the first steps on a new installation." });

export type SetupStatus = z.infer<typeof setupStatusSchema>;

export const setupStatusInputSchema = z.object({ isDismissed: z.boolean() }).meta({ id: "SetupStatusInput" });
