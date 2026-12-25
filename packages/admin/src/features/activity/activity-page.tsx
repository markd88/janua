import { PeriodFilter } from "../../components/period-filter.js";
import { formatDay, utcNote } from "../../lib/format-day.js";
import { usePeriod } from "../../lib/use-period.js";
import { LeadFormPanel } from "./lead-form-panel.js";
import { TopMatchesPanel } from "./top-matches-panel.js";
import { UnansweredPanel } from "./unanswered-panel.js";
import { UsagePanel } from "./usage-panel.js";
import { useInsights } from "./use-insights.js";

/** How the chat is used, and what to add to the knowledge. The questions load apart from the numbers. */
export function ActivityPage() {
  const { days, setDays } = usePeriod();
  const insights = useInsights(days);
  const { data } = insights;

  return (
    <div className="grid min-w-0 grid-cols-1 gap-8">
      <div className="grid gap-2">
        <PeriodFilter days={days} onChange={setDays} />
        <p className="text-muted-foreground">{utcNote()}</p>
        {data?.countedSince && data.countedSince > data.from ? (
          <p className="text-muted-foreground">
            The first day with numbers is {formatDay(data.countedSince)}. Nothing is known about the days before it.
          </p>
        ) : null}
      </div>
      <UsagePanel insights={insights} />
      <LeadFormPanel insights={insights} />
      <TopMatchesPanel insights={insights} />
      <UnansweredPanel />
    </div>
  );
}
