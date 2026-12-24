import type { AppConfig } from "../../common/config/config-types.js";
import { FakeLlmClient } from "./fake-client.js";
import type { LlmClient } from "./llm-types.js";
import { OllamaClient } from "./ollama-client.js";
import { OpenAiClient } from "./openai-client.js";

/** The client of the configured provider. */
export function createLlmClient(llm: AppConfig["llm"]): LlmClient {
  if (llm.provider === "ollama") {
    return new OllamaClient({
      baseUrl: llm.ollamaBaseUrl,
      model: llm.ollamaModel,
      embeddingModel: llm.embeddingModel,
    });
  }
  if (llm.provider === "openai") {
    return new OpenAiClient({
      // loadConfig rejects the openai provider without a key.
      apiKey: llm.openaiApiKey ?? "",
      model: llm.openaiModel,
      baseUrl: llm.openaiBaseUrl,
      embeddingModel: llm.embeddingModel,
    });
  }
  return new FakeLlmClient();
}
