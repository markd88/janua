import { BusinessInfoCard } from "./business-info-card.js";
import { FaqCard } from "./faq-card.js";
import { SourcesCard } from "./sources-card.js";
import { useSources } from "../../lib/use-sources.js";

/** What the AI knows about the business. The three parts load and save on their own. */
export function BusinessKnowledgePage() {
  // Loaded here, because the business info card says when the sources replace the demo.
  const { data: sourceList, isPending: isLoadingSources } = useSources();
  return (
    <div className="grid min-w-0 items-start gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <BusinessInfoCard demoLeftOut={sourceList?.demoLeftOut ?? false} />
      <FaqCard />
      <div className="min-w-0 xl:col-span-2">
        <SourcesCard sourceList={sourceList} isPending={isLoadingSources} />
      </div>
    </div>
  );
}
