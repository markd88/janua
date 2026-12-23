import { useEffect, useState } from "react";

const AUTO_SAVE_DELAY_MS = 800;

type AutoSave<T> = {
  /** Call it after every edit. Saves when there has been no other for 800 ms. */
  saveLater: (value: T) => void;
  /** Saves at once, in place of a save that is waiting. */
  saveNow: (value: T) => void;
};

/**
 * Saves a form while it is being edited, one save at a time. Leaving the page does not wait for the delay.
 * `save` must not reject. The one from the first render is used throughout.
 */
export function useAutoSave<T>(save: (value: T) => Promise<void>): AutoSave<T> {
  const [autoSave] = useState(() => createAutoSave(save));

  useEffect(() => {
    // Closing or reloading the page in the browser does not unmount anything. If a save is running at that moment, the
    // edit after it is only queued, and lost when the page closes: sent side by side, the older one could arrive last.
    window.addEventListener("pagehide", autoSave.flush);
    return () => {
      window.removeEventListener("pagehide", autoSave.flush);
      autoSave.flush();
    };
  }, [autoSave]);

  return autoSave;
}

/**
 * An edit waits for the delay (`waiting`) and is then due (`due`). What is due is sent as soon as no other save is
 * running. In both places a newer value replaces an older one, because every save sends the whole form.
 */
function createAutoSave<T>(save: (value: T) => Promise<void>): AutoSave<T> & { flush: () => void } {
  let waiting: { value: T; timer: number } | undefined;
  let due: { value: T } | undefined;
  let isSaving = false;

  function saveLater(value: T): void {
    window.clearTimeout(waiting?.timer);
    waiting = { value, timer: window.setTimeout(flush, AUTO_SAVE_DELAY_MS) };
  }

  function saveNow(value: T): void {
    window.clearTimeout(waiting?.timer);
    waiting = undefined;
    due = { value };
    if (!isSaving) void saveWhatIsDue();
  }

  function flush(): void {
    if (waiting) saveNow(waiting.value);
  }

  async function saveWhatIsDue(): Promise<void> {
    isSaving = true;
    while (due) {
      const { value } = due;
      due = undefined;
      await save(value);
    }
    isSaving = false;
  }

  return { saveLater, saveNow, flush };
}
