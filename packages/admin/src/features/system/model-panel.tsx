import { Card } from "../../components/card.js";
import { DayBars } from "../../components/day-bars.js";
import { EmptyState } from "../../components/empty-state.js";
import { Figure } from "../../components/figure.js";
import { PanelContent } from "../../components/panel-content.js";
import { PeriodFilter } from "../../components/period-filter.js";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowHead,
} from "../../components/ui/table.js";
import type { ModelStatus } from "../../lib/api.js";
import { formatDay, utcNote } from "../../lib/format-day.js";
import { usePeriod } from "../../lib/use-period.js";
import { useModelStatus } from "./use-model-status.js";

/** What to check first, and for whoever knows them, the technical words. */
const reasons = [
  {
    kind: "timeout",
    text: "No answer in time. The model service may be overloaded, or the model too large for the machine.",
    term: "timeout",
  },
  {
    kind: "refused",
    text: "Refused by the model service. Check the key, the name of the model and your quota.",
    term: "HTTP 4xx, or the model is not installed",
  },
  {
    kind: "unreachable",
    text: "The model service could not be reached. Check that it runs, and its address.",
    term: "network error",
  },
  {
    kind: "other",
    text: "Another error, for example one inside the model service. The server's log has more.",
    term: "such as HTTP 5xx",
  },
  { kind: "unknown", text: "The reason is not known. These are from before Janua recorded it.", term: undefined },
] as const;

export function ModelPanel() {
  const { days, setDays } = usePeriod();
  const status = useModelStatus(days);

  return (
    <Card title="Model" action={<PeriodFilter days={days} onChange={setDays} />}>
      <p className="text-muted-foreground">{utcNote()}</p>
      <PanelContent query={status}>
        {(data) =>
          data.countedSince === null && data.timedSince === null ? (
            <EmptyState
              title="No answers yet"
              detail="After the first answer, you see here how long the model takes and how often it fails."
            />
          ) : (
            <ModelNumbers status={data} />
          )
        }
      </PanelContent>
    </Card>
  );
}

function ModelNumbers({ status }: { status: ModelStatus }) {
  const { from, countedSince, timedSince, failures, firstToken, complete, days } = status;
  const isPartlyCounted = countedSince !== null && countedSince > from;
  const mostFailures = Math.max(0, ...days.map((day) => day.failures ?? 0));
  const slowestDay = Math.max(0, ...days.map((day) => day.averageCompleteMs ?? 0));

  return (
    <>
      {isPartlyCounted ? (
        <p className="text-muted-foreground">
          The first day with numbers is {formatDay(countedSince)}. Nothing is known about the days before it.
        </p>
      ) : null}
      <div className="grid gap-2">
        <Figure label="Failed requests" value={failures.total.toLocaleString("en-US")} />
        {failures.total === 0 ? (
          <p>No request has failed {isPartlyCounted ? `since ${formatDay(countedSince)}` : "in this period"}.</p>
        ) : (
          <>
            <ul className="grid gap-1">
              {reasons.map(({ kind, text, term }) =>
                failures[kind] > 0 ? (
                  <li key={kind}>
                    {failures[kind].toLocaleString("en-US")} × {text}
                    {term ? <span className="text-muted-foreground"> ({term})</span> : null}
                  </li>
                ) : null,
              )}
            </ul>
            <p className="text-muted-foreground">
              One message can cause several failed requests. Those that prepare texts for the search by meaning count
              too.
            </p>
          </>
        )}
      </div>
      {firstToken || complete ? (
        <div className="grid min-w-0 grid-cols-1 gap-2">
          <Table aria-label="How long answers take">
            <TableHeader>
              <TableRow>
                <TableHead>Time to</TableHead>
                <TableHead>Half within</TableHead>
                <TableHead>95 of 100 within</TableHead>
                <TableHead>Average</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TimeRow name="First words" time={firstToken} />
              <TimeRow name="Complete answer" time={complete} />
            </TableBody>
          </Table>
          <p className="text-muted-foreground">
            Times begin with the visitor&apos;s message. The first two columns are rounded up to 1, 2, 3, 5, 8, 13, 20,
            30 or 60 seconds. A reply that turns a question away counts too.
            {timedSince !== null && timedSince > from ? (
              <span className="block">Times are recorded since {formatDay(timedSince)}.</span>
            ) : null}
          </p>
        </div>
      ) : (
        <p>No answer was timed in this period.</p>
      )}
      <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
        <DayBars
          title="Failed requests per day"
          days={days.map(({ day, failures: value }) => ({ day, value }))}
          summary={`${failures.total.toLocaleString("en-US")} in all, at most ${mostFailures.toLocaleString("en-US")} on a day.`}
        />
        {complete ? (
          <DayBars
            title="Average seconds to a complete answer"
            days={days.map(({ day, averageCompleteMs: value }) => ({ day, value }))}
            format={formatSeconds}
            summary={`${formatSeconds(complete.averageMs)} over the period, at most ${formatSeconds(slowestDay)} on a day.`}
            missing={{ label: "No answer timed", note: "On grey days, no answer was timed." }}
          />
        ) : null}
      </div>
    </>
  );
}

function TimeRow({ name, time }: { name: string; time: ModelStatus["complete"] }) {
  if (!time) return null;
  const within = (ms: number | null) => (ms === null ? "over 60 s" : formatSeconds(ms));
  return (
    <TableRow>
      <TableRowHead>{name}</TableRowHead>
      <TableCell className="tabular-nums">{within(time.halfWithinMs)}</TableCell>
      <TableCell className="tabular-nums">{within(time.mostWithinMs)}</TableCell>
      <TableCell className="tabular-nums">{formatSeconds(time.averageMs)}</TableCell>
    </TableRow>
  );
}

/** "9.1 s", "8 s" and "12 s": a decimal only below 10 seconds, and only if it is not 0. */
function formatSeconds(ms: number): string {
  if (ms > 0 && ms < 50) return "under 0.1 s";
  const digits = ms < 9_950 ? 1 : 0;
  return `${(ms / 1000).toLocaleString("en-US", { maximumFractionDigits: digits })} s`;
}
