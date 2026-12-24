import { useSearchParams } from "react-router-dom";
import { readLeadView, writeLeadView, type LeadView } from "./lead-view.js";

/**
 * Which leads the page shows. It is kept in the address, so that a reload and the browser's Back button bring it back.
 * A change goes to the first page, unless it names another. With `replace`, Back skips the view before the change.
 */
export function useLeadView() {
  const [params, setParams] = useSearchParams();
  const view = readLeadView(params);

  function changeView(changes: Partial<LeadView>, options?: { replace: boolean }): void {
    const next = writeLeadView({ ...view, page: 1, ...changes });
    if (next.toString() !== params.toString()) setParams(next, options);
  }

  return { view, changeView };
}
