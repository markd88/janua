import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { recrawlContentSource } from "../../lib/api.js";
import { useToast } from "../../lib/toast.js";
import { sourcesQueryKey } from "../../lib/use-sources.js";

/** Has the server read a website again. `isStarting` lasts until the list shows that it does. */
export function useRecrawlSource(id: string) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const mutationKey = ["recrawl-source", id];
  const { mutate } = useMutation({
    mutationKey,
    mutationFn: () => recrawlContentSource({ path: { id } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: sourcesQueryKey });
      showToast("Reading the website again");
    },
  });
  const isStarting = useIsMutating({ mutationKey }) > 0;

  function recrawlSource(): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate();
  }

  return { recrawlSource, isStarting };
}
