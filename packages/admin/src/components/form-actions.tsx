import { Button } from "./ui/button.js";

/**
 * "Save" and "Discard changes" of a form that is longer than the screen. They are always in view, and next to them is
 * whether there are unsaved changes, or why they were not saved. `failure` is why the last save failed.
 */
export function FormActions({
  isDirty,
  hasFieldErrors,
  isSaving,
  failure,
  onDiscard,
}: {
  isDirty: boolean;
  hasFieldErrors: boolean;
  isSaving: boolean;
  failure: string | undefined;
  onDiscard: () => void;
}) {
  const isDisabled = !isDirty || isSaving;
  // Once the form is as it was saved, there is nothing left that was not saved.
  const problem = hasFieldErrors
    ? "Not saved. Check the fields marked in red."
    : isDirty && failure && `Not saved: ${failure}`;

  return (
    // A little wider than the fields, to cover their focus ring.
    <div
      data-sticky-actions
      className="sticky bottom-0 -mx-1 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border bg-card px-1 py-3"
    >
      <Button type="submit" disabled={isDisabled}>
        Save
      </Button>
      <Button
        variant="outline"
        className="h-auto min-h-9 shrink whitespace-normal"
        disabled={isDisabled}
        onClick={onDiscard}
      >
        Discard changes
      </Button>
      {/* The error bar has the failure too, but at the top of the page. */}
      {problem ? (
        <p className="min-w-0 wrap-anywhere text-destructive">{problem}</p>
      ) : isDirty ? (
        <p className="text-muted-foreground">You have unsaved changes.</p>
      ) : null}
    </div>
  );
}
