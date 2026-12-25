import type { FieldValues, Path, PathValue, UseFormReturn } from "react-hook-form";

/**
 * After a save, makes `saved` what the form goes back to, and shows it in the fields. A field that has changed since
 * `sent`, a copy of the form's values at the save, keeps what is in it, as a change that is not saved yet.
 * `reset(saved)` alone would replace the inputs of a list by new ones, which loses the focus and the next letters.
 */
export function takeOverSaved<T extends FieldValues>(form: UseFormReturn<T>, sent: T, saved: T): void {
  for (const key of Object.keys(saved)) showSaved(form, key as Path<T>, sent[key], saved[key]);
  form.reset(saved, { keepValues: true });
}

function showSaved<T extends FieldValues>(form: UseFormReturn<T>, path: Path<T>, sent: unknown, saved: unknown): void {
  const isUnchanged = JSON.stringify(form.getValues(path)) === JSON.stringify(sent);
  // The entries of a list that has changed may have moved, so it is kept as a whole.
  const isOtherList = Array.isArray(saved) && !(isUnchanged && isObject(sent) && sent.length === saved.length);
  if (isObject(saved) && isObject(sent) && !isOtherList) {
    for (const key of Object.keys(saved)) showSaved(form, `${path}.${key}` as Path<T>, sent[key], saved[key]);
  } else if (isUnchanged && sent !== saved) {
    form.setValue(path, saved as PathValue<T, Path<T>>);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
