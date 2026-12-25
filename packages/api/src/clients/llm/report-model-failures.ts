import { isTimeout } from "../../common/time/time-limit.js";
import type { LlmClient } from "./llm-types.js";

/** The same client. Calls `onFailure` once for each request that fails, unless Janua itself gave it up. */
export function reportModelFailures(llm: LlmClient, onFailure: () => void): LlmClient {
  const embed = llm.embed?.bind(llm);
  return {
    async *chat(messages, options) {
      try {
        // A reader that stops early ends this without an error.
        yield* llm.chat(messages, options);
      } catch (error) {
        onFailure();
        throw error;
      }
    },
    embeddingModel: llm.embeddingModel,
    embed:
      embed &&
      (async (texts, kind, signal) => {
        try {
          return await embed(texts, kind, signal);
        } catch (error) {
          // Aborted for another reason than a time limit: the server stops, or what the texts belong to was deleted.
          const isGivenUp = signal?.aborted && !isTimeout(signal.reason);
          if (!isGivenUp) onFailure();
          throw error;
        }
      }),
  };
}
