import { BusinessInfoCard } from "./business-info-card.js";
import { FaqCard } from "./faq-card.js";

/** What the AI knows about the business. The two halves load and save on their own. */
export function BusinessKnowledgePage() {
  return (
    <div className="grid min-w-0 items-start gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <BusinessInfoCard />
      <FaqCard />
    </div>
  );
}
