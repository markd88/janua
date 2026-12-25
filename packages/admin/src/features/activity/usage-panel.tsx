import { Card } from "../../components/card.js";
import { DayBars } from "../../components/day-bars.js";
import { EmptyState } from "../../components/empty-state.js";
import { Figure } from "../../components/figure.js";
import { PanelContent } from "../../components/panel-content.js";
import type { InsightsQuery } from "./use-insights.js";

export function UsagePanel({ insights }: { insights: InsightsQuery }) {
  return (
    <Card title="Conversations and leads">
      <PanelContent query={insights}>
        {({ countedSince, totals, days }) =>
          countedSince === null ? (
            <EmptyState
              title="No conversations yet"
              detail="Once visitors write to the assistant, you see here how many conversations and leads there are on each day."
            />
          ) : (
            <>
              <div className="flex flex-wrap gap-x-10 gap-y-3">
                <Figure label="Conversations" value={totals.conversations.toLocaleString("en-US")} />
                <Figure label="New leads" value={totals.newLeads.toLocaleString("en-US")} />
              </div>
              <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
                <CountBars
                  title="Conversations per day"
                  total={totals.conversations}
                  days={days.map(({ day, conversations }) => ({ day, value: conversations }))}
                />
                <CountBars
                  title="New leads per day"
                  total={totals.newLeads}
                  days={days.map(({ day, newLeads }) => ({ day, value: newLeads }))}
                />
              </div>
              <p className="text-muted-foreground">
                A conversation counts when a visitor sends a first message or the form. A lead counts once, also if the
                visitor changes it later.
              </p>
            </>
          )
        }
      </PanelContent>
    </Card>
  );
}

function CountBars({
  title,
  total,
  days,
}: {
  title: string;
  total: number;
  days: Array<{ day: string; value: number | null }>;
}) {
  const highest = Math.max(0, ...days.map(({ value }) => value ?? 0));
  const summary = `${total.toLocaleString("en-US")} in all, at most ${highest.toLocaleString("en-US")} on a day.`;
  return <DayBars title={title} days={days} summary={summary} />;
}
