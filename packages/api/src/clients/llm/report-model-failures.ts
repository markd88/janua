import { isTimeout } from "../../common/time/time-limit.js";
import type { LlmClient } from "./llm-types.js";
import { modelFailureKind, type ModelFailureKind } from "./model-failure-kind.js";

/** The same client. Calls `onFailure` once for each request that fails, with the reason, unless Janua itself gave it up. */
export function reportModelFailures(llm: LlmClient, onFailure: (kind: ModelFailureKind) => void): LlmClient {
  const embed = llm.embed?.bind(llm);
  return {
    async *chat(messages, options) {
      try {
        // A reader that stops early ends this without an error.
        yield* llm.chat(messages, options);
      } catch (error) {
        onFailure(modelFailureKind(error));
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
          const isTooLate = signal?.aborted && isTimeout(signal.reason);
          const isGivenUp = signal?.aborted && !isTooLate;
          // An aborted request may fail with an error of its own, so the reason of the signal comes first.
          if (!isGivenUp) onFailure(isTooLate ? "timeout" : modelFailureKind(error));
          throw error;
        }
      }),
  };
}
