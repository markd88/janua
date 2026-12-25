/** The id of the heading of the Lead Inbox, which is always there on its page. It needs `tabIndex={-1}` to take the focus. */
export const pageHeadingId = "lead-center-heading";

/**
 * The `ref` of an element that an action inside it can take off the page, such as the row of a lead that is deleted. If
 * it has the focus then, the heading gets it. Otherwise a keyboard user would start again at the top of the page.
 *
 * A browser takes the focus off a button that is `disabled`, so give the button of such an action `aria-disabled`.
 */
export function focusHeadingOnRemoval(element: HTMLElement | null): () => void {
  // React calls this just before it removes the element.
  return () => {
    if (element?.contains(document.activeElement)) document.getElementById(pageHeadingId)?.focus();
  };
}
