import { Card } from "../../components/card.js";
import { PanelContent } from "../../components/panel-content.js";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowHead,
} from "../../components/ui/table.js";
import type { JobQueue } from "../../lib/api.js";
import { useJobQueue } from "./use-job-queue.js";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const kindLabels: Record<JobQueue["kinds"][number]["kind"], string> = {
  lead_delivery: "Leads to send",
  source_read: "Websites to read",
  embedding: "Texts to prepare for the search by meaning",
};

export function QueuePanel() {
  return (
    <Card title="Background work">
      <PanelContent query={useJobQueue()}>
        {({ kinds }) => (
          <>
            <p aria-live="polite">{summaryOf(kinds)}</p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Work</TableHead>
                  <TableHead>Now</TableHead>
                  <TableHead>Waiting</TableHead>
                  <TableHead>Trying again</TableHead>
                  <TableHead>Oldest waiting for</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {kinds.map(({ kind, isRunning, waiting, retrying, oldestWaitMs }) => (
                  <TableRow key={kind}>
                    <TableRowHead className="min-w-50">{kindLabels[kind]}</TableRowHead>
                    <TableCell>{isRunning ? "Running" : "Idle"}</TableCell>
                    <TableCell className="tabular-nums">{waiting.toLocaleString("en-US")}</TableCell>
                    <TableCell className="tabular-nums">{retrying.toLocaleString("en-US")}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {oldestWaitMs === null ? "–" : formatWait(oldestWaitMs)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="text-muted-foreground">
              What has failed for good is not here. Leads and websites are in the two lists below. A text that could not
              be prepared for the search by meaning (its embedding) has a warning under Business Knowledge, and for FAQs
              only the server&apos;s log says so. Both are still found by their words.
            </p>
          </>
        )}
      </PanelContent>
    </Card>
  );
}

/** Work that is tried again later is no alarm: most of it works then. */
function summaryOf(kinds: JobQueue["kinds"]): string {
  if (kinds.some(({ retrying }) => retrying > 0)) return "Janua tries again by itself what has not worked yet.";
  if (kinds.some(({ waiting }) => waiting > 0)) return "Janua works through what is waiting by itself.";
  return "Nothing is waiting.";
}

/** Rounded down: "less than a minute", "5 minutes", "1 hour", "2 days". */
function formatWait(ms: number): string {
  if (ms < MINUTE_MS) return "less than a minute";
  const [size, unit] = ms < HOUR_MS ? [MINUTE_MS, "minute"] : ms < DAY_MS ? [HOUR_MS, "hour"] : [DAY_MS, "day"];
  const count = Math.floor(ms / size);
  return `${count.toLocaleString("en-US")} ${unit}${count === 1 ? "" : "s"}`;
}
