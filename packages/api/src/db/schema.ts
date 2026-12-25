import { blob, index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const knowledge = sqliteTable("knowledge", {
  id: text("id").primaryKey(),
  question: text("question").notNull(),
  answer: text("answer").notNull(),
  tags: text("tags").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  embedding: blob("embedding", { mode: "buffer" }),
  embeddingModel: text("embedding_model"),
});

export const knowledgeSources = sqliteTable("knowledge_sources", {
  id: text("id").primaryKey(),
  type: text("type", { enum: ["website", "text"] }).notNull(),
  name: text("name").notNull(),
  url: text("url"),
  text: text("text"),
  status: text("status", { enum: ["waiting", "reading", "ready", "failed"] }).notNull(),
  error: text("error"),
  warnings: text("warnings").notNull(),
  pagesFound: integer("pages_found").notNull(),
  pagesRead: integer("pages_read").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/**
 * The full-text index `knowledge_passages_fts` and the triggers that keep it in step are written by hand in the
 * migrations, because drizzle-kit does not know virtual tables. A migration that rebuilds this table drops the
 * triggers and renumbers the rows: it has to create them again and rebuild the index.
 */
export const knowledgePassages = sqliteTable(
  "knowledge_passages",
  {
    id: text("id").primaryKey(),
    sourceId: text("source_id")
      .notNull()
      .references(() => knowledgeSources.id, { onDelete: "cascade" }),
    generation: integer("generation").notNull(),
    pageUrl: text("page_url"),
    pageTitle: text("page_title").notNull(),
    heading: text("heading").notNull(),
    content: text("content").notNull(),
    embedding: blob("embedding", { mode: "buffer" }),
    embeddingModel: text("embedding_model"),
  },
  (table) => [index("knowledge_passages_source_id_idx").on(table.sourceId)],
);

export const conversations = sqliteTable(
  "conversations",
  {
    id: text("id").primaryKey(),
    visitorId: text("visitor_id").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    expiresAt: text("expires_at").notNull(),
  },
  (table) => [index("conversations_expires_at_idx").on(table.expiresAt)],
);

export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    sources: text("sources").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("messages_conversation_id_created_at_idx").on(table.conversationId, table.createdAt)],
);

export const leads = sqliteTable("leads", {
  id: text("id").primaryKey(),
  /** One lead per conversation. Null once the conversation has expired: the lead outlives it. */
  conversationId: text("conversation_id")
    .unique()
    .references(() => conversations.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  company: text("company"),
  message: text("message").notNull(),
  source: text("source", { enum: ["janua-widget"] }).notNull(),
  status: text("status", { enum: ["new", "contacted", "not_interested"] }).notNull(),
  notificationStatus: text("notification_status", { enum: ["not_configured", "pending", "sent", "failed"] }).notNull(),
  lastNotifyError: text("last_notify_error"),
  /** Attempts to send it since the visitor last sent the form. Null for a lead from before Janua counted them. */
  notifyAttempts: integer("notify_attempts"),
  /** When the last of them ended. Null before the first, and for a lead from before Janua kept it. */
  lastNotifyAt: text("last_notify_at"),
  createdAt: text("created_at").notNull(),
});

/** The work that is owed, of every kind. A row is deleted once its work is done or has finally failed. */
export const jobs = sqliteTable(
  "jobs",
  {
    kind: text("kind", { enum: ["lead_delivery", "source_read", "embedding"] }).notNull(),
    /** What the job is about. Not a foreign key, because each kind points to another table. */
    key: text("key").notNull(),
    /** How many attempts have failed. */
    attempts: integer("attempts").notNull().default(0),
    runAt: text("run_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.kind, table.key] })],
);

/** How often something happened on a day. Nothing is deleted: there are at most eleven rows a day. */
export const dailyCounts = sqliteTable(
  "daily_counts",
  {
    /** `YYYY-MM-DD`, in UTC. */
    day: text("day").notNull(),
    metric: text("metric", {
      enum: [
        "conversation_started",
        "visitor_message",
        "answer",
        "lead_captured",
        "lead_form_shown",
        "model_failure",
        "model_failure_timeout",
        "model_failure_refused",
        "model_failure_unreachable",
        "model_failure_other",
        "answer_limit_reached",
      ],
    }).notNull(),
    count: integer("count").notNull(),
  },
  (table) => [primaryKey({ columns: [table.day, table.metric] })],
);

/** How long answers took on a day, as sums and not a row for each answer. At most 20 rows a day, never deleted. */
export const answerTimes = sqliteTable(
  "answer_times",
  {
    /** `YYYY-MM-DD`, in UTC. */
    day: text("day").notNull(),
    measure: text("measure", { enum: ["first_token", "complete"] }).notNull(),
    /** The upper edge of the bucket in milliseconds, or 0 for everything above the last edge. */
    upToMs: integer("up_to_ms").notNull(),
    count: integer("count").notNull(),
    totalMs: integer("total_ms").notNull(),
  },
  (table) => [primaryKey({ columns: [table.day, table.measure, table.upToMs] })],
);

/**
 * How often each FAQ, page or text fitted an answered message best on a day. Deleted after 90 days. Not a foreign key,
 * so that the count and the name of an entry outlive it.
 */
export const knowledgeMatchCounts = sqliteTable(
  "knowledge_match_counts",
  {
    /** `YYYY-MM-DD`, in UTC. */
    day: text("day").notNull(),
    kind: text("kind", { enum: ["faq", "page", "text"] }).notNull(),
    /** The ID of the FAQ or the text, or the address of the page. */
    key: text("key").notNull(),
    /** What it was called at the last count. */
    label: text("label").notNull(),
    count: integer("count").notNull(),
  },
  (table) => [primaryKey({ columns: [table.day, table.kind, table.key] })],
);

/**
 * Questions that the knowledge had nothing about, masked, and nothing about who asked. A row for each day, so that each
 * day expires by itself, 30 days later.
 */
export const unansweredQuestions = sqliteTable(
  "unanswered_questions",
  {
    /** `YYYY-MM-DD`, in UTC. */
    day: text("day").notNull(),
    /** Made from the words of the question, so it is the same on every day. */
    id: text("id").notNull(),
    question: text("question").notNull(),
    count: integer("count").notNull(),
    /** Whether the assistant took it for unrelated to the business, at least once on that day. */
    isTurnedAway: integer("turned_away", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [primaryKey({ columns: [table.day, table.id] })],
);

export const adminUsers = sqliteTable("admin_users", {
  username: text("username").primaryKey(),
  passwordHash: text("password_hash").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const adminSessions = sqliteTable("admin_sessions", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  username: text("username")
    .notNull()
    .references(() => adminUsers.username, { onDelete: "cascade" }),
  createdAt: text("created_at").notNull(),
  expiresAt: text("expires_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
});
