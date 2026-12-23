import { describe, expect, it } from "vitest";
import { recommendOllamaModel } from "../src/clients/llm/hardware-util.js";

describe("HardwareModelRecommendation", () => {
  it("recommends small local models for constrained hardware", () => {
    const result = recommendOllamaModel({ cpuCount: 2, totalMemoryGb: 8 });

    expect(result).toMatchObject({
      provider: "ollama",
      model: "llama3.2:3b",
    });
    expect(result.warning).toContain("Responses may still feel slow");
  });

  it("recommends OpenAI below the local model baseline", () => {
    const result = recommendOllamaModel({ cpuCount: 1, totalMemoryGb: 2 });

    expect(result).toMatchObject({
      provider: "openai",
      model: "gpt-4o-mini",
    });
  });

  it("recommends larger local models on stronger hardware", () => {
    expect(recommendOllamaModel({ cpuCount: 4, totalMemoryGb: 12 }).model).toBe("qwen2.5:7b");
    expect(recommendOllamaModel({ cpuCount: 8, totalMemoryGb: 24 }).model).toBe("qwen2.5:14b");
  });
});
