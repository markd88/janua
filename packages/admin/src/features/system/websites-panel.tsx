import { Link } from "react-router-dom";
import { Card } from "../../components/card.js";
import { EmptyState } from "../../components/empty-state.js";
import { PanelContent } from "../../components/panel-content.js";
import { buttonVariants } from "../../components/ui/button-variants.js";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowHead,
} from "../../components/ui/table.js";
import { toShownError } from "../../lib/api-error.js";
import type { ContentSourceListItem } from "../../lib/api.js";
import { formatShortDate } from "../../lib/format-date.js";
import { isBeingRead, useSources } from "../../lib/use-sources.js";
import { POLL_INTERVAL_MS } from "./poll-interval.js";

export function WebsitesPanel() {
  const { error, ...query } = useSources({ refetchInterval: POLL_INTERVAL_MS, showsOwnError: true });

  return (
    <Card title="Website readings">
      <PanelContent query={{ ...query, error: error && toShownError(error) }}>
        {({ sources }) => {
          const websites = sources.filter(({ type }) => type === "website");
          return websites.length === 0 ? (
            <EmptyState
              title="No websites"
              detail="Add your website under Business Knowledge, and you see here when it was read and what went wrong."
            >
              <Link className={buttonVariants({ variant: "outline" })} to="/knowledge">
                Open Business Knowledge
              </Link>
            </EmptyState>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Website</TableHead>
                    <TableHead>State</TableHead>
                    <TableHead>Last read</TableHead>
                    <TableHead>Last failure</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {websites.map((website) => (
                    <WebsiteRow key={website.id} website={website} />
                  ))}
                </TableBody>
              </Table>
              <p>
                <Link className="underline" to="/knowledge">
                  Read a website again under Business Knowledge
                </Link>
              </p>
            </>
          );
        }}
      </PanelContent>
    </Card>
  );
}

function WebsiteRow({ website }: { website: ContentSourceListItem }) {
  const { name, url, passageCount, updatedAt, readFailure, warnings } = website;
  // The failure of a reading is one of the warnings while an earlier reading is still in use.
  const otherWarnings = warnings.filter((warning) => !readFailure || !warning.endsWith(readFailure));

  return (
    <TableRow>
      <TableRowHead className="min-w-40 wrap-anywhere" title={url}>
        {name}
      </TableRowHead>
      <TableCell className="min-w-40 wrap-anywhere">
        {stateOf(website)}
        {otherWarnings.length > 0 ? (
          <ul className="mt-1 grid gap-1 text-[0.8125rem] text-muted-foreground">
            {otherWarnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        ) : null}
      </TableCell>
      {/* Only a successful reading changes the time, and without passages there was none. */}
      <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
        {passageCount > 0 ? formatShortDate(updatedAt) : "Never"}
      </TableCell>
      <TableCell className="min-w-40 wrap-anywhere">
        {/* Queueing a new reading forgets the failure of a website that has no passages yet. */}
        {readFailure ?? (isBeingRead(website) ? "–" : "None")}
      </TableCell>
    </TableRow>
  );
}

function stateOf({ status, pagesRead, pagesFound }: ContentSourceListItem): string {
  if (status === "reading") return `Reading ${pagesRead} of ${pagesFound}`;
  return { waiting: "Waiting", ready: "Ready", failed: "Failed" }[status];
}
