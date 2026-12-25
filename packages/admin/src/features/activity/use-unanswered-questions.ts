import { listUnansweredQuestions } from "../../lib/api.js";
import { usePagedQuery } from "../../lib/use-paged-query.js";

const PAGE_SIZE = 10;

/** The start of the query key of every page of questions without an answer. */
export const unansweredQuestionsQueryKey = ["unanswered-questions"] as const;

/** The questions of the last 30 days without an answer, those asked most first, one page at a time. */
export function useUnansweredQuestions() {
  return usePagedQuery({
    queryKey: unansweredQuestionsQueryKey,
    queryFn: (page) => listUnansweredQuestions({ query: { page, limit: PAGE_SIZE } }),
    showsOwnError: true,
  });
}
