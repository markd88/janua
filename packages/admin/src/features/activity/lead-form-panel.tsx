import { Card } from "../../components/card.js";
import { EmptyState } from "../../components/empty-state.js";
import { Figure } from "../../components/figure.js";
import { PanelContent } from "../../components/panel-content.js";
import type { InsightsQuery } from "./use-insights.js";

/** Two numbers and no percentage: there can be more leads than forms. */
export function LeadFormPanel({ insights }: { insights: InsightsQuery }) {
  return (
    <Card title="Lead form">
      <PanelContent query={insights}>
        {({ totals: { leadFormsShown, newLeads } }) =>
          leadFormsShown === 0 && newLeads === 0 ? (
            <EmptyState
              title="The form has not come up in this period"
              detail="It appears when a visitor wants to be contacted. The words that bring it up are on the page Assistant."
            />
          ) : (
            <>
              <div className="flex flex-wrap gap-x-10 gap-y-3">
                <Figure label="Times the form came up" value={leadFormsShown.toLocaleString("en-US")} />
                <Figure label="New leads" value={newLeads.toLocaleString("en-US")} />
              </div>
              <p className="text-muted-foreground">
                Each time that the assistant brings up the form counts, so one visitor can count more than once. When
                the chat cannot be reached, the form comes up by itself, and Janua does not know of it. So there can be
                more leads than forms.
              </p>
            </>
          )
        }
      </PanelContent>
    </Card>
  );
}
