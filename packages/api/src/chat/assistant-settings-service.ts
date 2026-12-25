import type { AppConfig, OldSetting } from "../common/config/config-types.js";
import { logMovedSetting } from "../common/config/moved-setting-log.js";
import { logFailure } from "../common/error/log-failure.js";
import type { DailyCountService } from "../daily-count/daily-count-service.js";
import type { AssistantSettingsDao } from "./assistant-settings-dao.js";
import {
  assistantSettingsSchema,
  DEFAULT_ASSISTANT_SETTINGS,
  type AssistantSettings,
} from "./assistant-settings-types.js";
import { readStoredAssistantSettings, toOverrides } from "./assistant-settings-util.js";
import type { PromptName } from "./prompt-templates.js";

/** The names of the prompts in agent-config.json. */
const OLD_PROMPT_KEYS: Record<PromptName, string> = {
  system: "prompt.system",
  knowledgeInjection: "prompt.knowledge_injection",
  antiHallucination: "prompt.anti_hallucination",
  leadCapture: "prompt.lead_capture",
  handoff: "prompt.handoff",
};

export type AssistantSettingsService = ReturnType<typeof createAssistantSettingsService>;

/** The prompts, the trigger words and the limit of answers per day. */
export function createAssistantSettingsService({
  assistantSettingsDao,
  dailyCountService,
}: {
  assistantSettingsDao: AssistantSettingsDao;
  dailyCountService: DailyCountService;
}) {
  let hasLoggedInvalidSettings = false;

  /** Read each time, with the default in place of anything stored that breaks a rule, which is logged once. */
  function get(): AssistantSettings {
    const { settings, error, invalidFields } = readStoredAssistantSettings(assistantSettingsDao.get());
    if (error !== undefined && !hasLoggedInvalidSettings) {
      hasLoggedInvalidSettings = true;
      logFailure("assistant_settings.invalid", error, { fields: invalidFields });
    }
    return settings;
  }

  /** Takes checked input. Returns what is stored now. */
  function save(settings: AssistantSettings): AssistantSettings {
    assistantSettingsDao.set(JSON.stringify(toOverrides(settings)));
    return get();
  }

  /** What counts towards the limit: every answer saved today, in UTC, also a redirect. */
  function countAnswersToday(): number {
    return dailyCountService.countToday("answer");
  }

  /** The old words, or the default ones if there are none or they break a rule. Logs the place. */
  function copyTriggerWords(old: OldSetting<string[]> | undefined): string[] {
    if (!old) return DEFAULT_ASSISTANT_SETTINGS.triggerWords;
    const { success, data } = assistantSettingsSchema.shape.triggerWords.safeParse(old.value);
    logMovedSetting(old.place, success ? "copied" : "invalid");
    return success ? data : DEFAULT_ASSISTANT_SETTINGS.triggerWords;
  }

  /** The old prompts, with the default for each that is missing or breaks a rule. Logs the place, and each of those. */
  function copyPrompts(old: OldSetting<Record<string, string>> | undefined): AssistantSettings["prompts"] {
    const prompts = { ...DEFAULT_ASSISTANT_SETTINGS.prompts };
    if (!old) return prompts;
    let hasCopied = false;
    for (const [name, key] of Object.entries(OLD_PROMPT_KEYS) as [PromptName, string][]) {
      if (old.value[key] === undefined) continue;
      const { success, data } = assistantSettingsSchema.shape.prompts.shape[name].safeParse(old.value[key]);
      if (success) {
        prompts[name] = data;
        hasCopied = true;
      } else {
        logMovedSetting(`${old.place}.${key}`, "invalid");
      }
    }
    logMovedSetting(old.place, hasCopied ? "copied" : "invalid");
    return prompts;
  }

  return {
    get,
    save,
    countAnswersToday,

    /** False when today's count cannot be read, so that visitors get answers. */
    hasReachedAnswerLimit(): boolean {
      const { dailyAnswerLimit } = get();
      return dailyAnswerLimit !== null && countAnswersToday() >= dailyAnswerLimit;
    },

    /**
     * Call it at startup. Writes the row if there is none, also when there is nothing to copy: the row is the sign that
     * nothing is copied any more, so that what the merchant saved is never replaced. Only the first of the old places of
     * a setting can be copied, also when it cannot be used. Each of them is logged.
     */
    adoptOldSettings({ triggerWords, prompts }: Pick<AppConfig["oldSettings"], "triggerWords" | "prompts">): void {
      let ignored: OldSetting<unknown>[] = [...triggerWords, ...prompts];
      if (assistantSettingsDao.get() === undefined) {
        save({
          ...DEFAULT_ASSISTANT_SETTINGS,
          prompts: copyPrompts(prompts[0]),
          triggerWords: copyTriggerWords(triggerWords[0]),
        });
        ignored = [...triggerWords.slice(1), ...prompts.slice(1)];
      }
      for (const { place } of ignored) logMovedSetting(place, "ignored");
    },
  };
}
