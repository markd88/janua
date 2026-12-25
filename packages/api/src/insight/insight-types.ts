import { z } from "zod";

/** Upper edges in milliseconds. An edge belongs to its own bucket. */
export const ANSWER_TIME_EDGES = [1_000, 2_000, 3_000, 5_000, 8_000, 13_000, 20_000, 30_000, 60_000] as const;
/** The bucket of everything above the last edge. */
export const OVER_LAST_EDGE = 0;

/** Both begin with the visitor's message. docs/architecture.md says when each one ends. */
export const ANSWER_MEASURES = ["first_token", "complete"] as const;
export type AnswerMeasure = (typeof ANSWER_MEASURES)[number];

/** How long each is kept, in days, today included. */
export const QUESTION_DAYS = 30;
export const MATCH_DAYS = 90;
/** Different ones. A script could otherwise fill the table. */
export const MAX_QUESTIONS_PER_DAY = 200;
/** How many of these the assistant may have turned away, so that off-topic messages leave room for other questions. */
export const MAX_TURNED_AWAY_PER_DAY = 100;
/** How many entries the API gives of those that matched most. */
export const TOP_MATCHES = 10;

export const periodQuerySchema = z.object({
  days: z
    .enum(["7", "30", "90"])
    .default("30")
    .meta({ description: "How many days, with today as the last one, in UTC." }),
});

const countSchema = z.int().min(0);
const daySchema = z.iso.date();

export const insightsSchema = z
  .object({
    from: daySchema.meta({ description: "The first day of the period." }),
    to: daySchema.meta({ description: "The last day of the period: today, in UTC." }),
    countedSince: daySchema.nullable().meta({
      description:
        "The first day with any count, also outside the period. Nothing is known about the days before it. Null if " +
        "nothing was ever counted.",
    }),
    totals: z
      .object({
        conversations: countSchema.meta({
          description: "Conversations that got their first message, from the chat or the form.",
        }),
        newLeads: countSchema.meta({ description: "New leads, without updates of earlier ones." }),
        leadFormsShown: countSchema.meta({
          description:
            "How often the server told the widget to show the form. One visitor can count more than once, and the " +
            "widget also shows it by itself when the chat is unavailable, which is not counted.",
        }),
      })
      .meta({ description: "Sums of the period." }),
    days: z
      .array(
        z.object({
          day: daySchema,
          conversations: countSchema.nullable(),
          newLeads: countSchema.nullable(),
        }),
      )
      .meta({
        description:
          "Every day of the period, oldest first. Null is a day before `countedSince`, about which nothing is known. 0 " +
          "is a day on which nothing happened.",
      }),
    matchedSince: daySchema.nullable().meta({
      description: "The first day with any match, also outside the period. Null if there is none. Kept for 90 days.",
    }),
    topMatches: z
      .array(
        z.object({
          kind: z.enum(["faq", "page", "text"]),
          label: z.string().meta({
            description:
              "The question of the FAQ, the title of the page or the name of the text, as it was at the last count. It " +
              "may have been deleted since.",
          }),
          url: z.string().nullable().meta({ description: "The address of a page. Null for an FAQ and a text." }),
          count: countSchema,
        }),
      )
      .max(TOP_MATCHES)
      .meta({
        description:
          "What questions matched most in the period, the most frequent first. Each answered question counts once, for " +
          "what matched it best.",
      }),
  })
  .meta({ id: "Insights" });
export type Insights = z.infer<typeof insightsSchema>;

const answerTimeSchema = z
  .object({
    count: countSchema.meta({ description: "How many answers there were." }),
    averageMs: countSchema,
    halfWithinMs: z.int().nullable().meta({ description: "Half of the answers took at most this long." }),
    mostWithinMs: z.int().nullable().meta({ description: "95 of 100 answers took at most this long." }),
  })
  .meta({
    id: "AnswerTime",
    description:
      "A reply that turns a question away counts as an answer, complete with its first words. " +
      `Times begin with the visitor's message. The last two are rounded up to one of ${ANSWER_TIME_EDGES.join(", ")} ` +
      "ms, and null if it is longer.",
  });
export type AnswerTime = z.infer<typeof answerTimeSchema>;

export const modelStatusSchema = z
  .object({
    from: daySchema.meta({ description: "The first day of the period." }),
    to: daySchema.meta({ description: "The last day of the period: today, in UTC." }),
    countedSince: daySchema.nullable().meta({
      description:
        "The first day with any count, also outside the period. Nothing is known about the failures before it. Null if " +
        "nothing was ever counted.",
    }),
    timedSince: daySchema.nullable().meta({
      description: "The first day with the time of an answer, also outside the period. Null if there is none.",
    }),
    failures: z
      .object({
        total: countSchema,
        timeout: countSchema.meta({ description: "No answer in time." }),
        refused: countSchema.meta({ description: "Refused by the model service, or the model is not installed." }),
        unreachable: countSchema.meta({ description: "The network failed in another way." }),
        other: countSchema.meta({ description: "Anything else, such as an error inside the model service." }),
        unknown: countSchema.meta({ description: "From before Janua recorded reasons." }),
      })
      .meta({ description: "Failed requests to the model in the period. One message can cause several." }),
    firstToken: answerTimeSchema.nullable().meta({
      description: "Until the first words of an answer. Null without answers in the period.",
    }),
    complete: answerTimeSchema.nullable().meta({
      description: "Until the visitor can write again. Null without answers in the period.",
    }),
    days: z
      .array(
        z.object({
          day: daySchema,
          failures: countSchema.nullable(),
          averageCompleteMs: countSchema.nullable(),
        }),
      )
      .meta({
        description:
          "Every day of the period, oldest first. `failures` is null on a day before `countedSince`, and " +
          "`averageCompleteMs` on a day without answers.",
      }),
  })
  .meta({ id: "ModelStatus" });
export type ModelStatus = z.infer<typeof modelStatusSchema>;

export const unansweredQuestionSchema = z
  .object({
    id: z.string().meta({
      description:
        "Made from the words of the question, so it is the same on every day and says nothing about who asked.",
    }),
    question: z.string().meta({
      description:
        "Its newest text. Most email addresses are replaced by `[email]`, most web addresses by `[link]`, and numbers of " +
        "seven digits or more by `[number]`, also dates and ranges such as 1000-2000. Names are not recognised.",
    }),
    count: countSchema.meta({ description: "How often it was asked in the last 30 days." }),
    lastAskedOn: daySchema.meta({ description: "In UTC." }),
    isTurnedAway: z.boolean().meta({
      description:
        "Whether the assistant turned it away as not about the business, at least once in the last 30 days, instead of " +
        "trying to answer it.",
    }),
  })
  .meta({ id: "UnansweredQuestion" });
export type UnansweredQuestion = z.infer<typeof unansweredQuestionSchema>;
