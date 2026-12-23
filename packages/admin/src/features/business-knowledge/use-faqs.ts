import { listQaPairs } from "../../lib/api.js";
import { usePagedQuery } from "../../lib/use-paged-query.js";

const PAGE_SIZE = 20;

/** The start of the query key of every page of FAQs. */
export const faqsQueryKey = ["faqs"] as const;

/** The FAQs, the one updated last first, one page at a time. */
export function useFaqs() {
  return usePagedQuery({
    queryKey: faqsQueryKey,
    queryFn: (page) => listQaPairs({ query: { page, limit: PAGE_SIZE } }),
  });
}
