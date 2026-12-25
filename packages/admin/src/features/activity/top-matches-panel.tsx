import { Card } from "../../components/card.js";
import { EmptyState } from "../../components/empty-state.js";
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
import { formatDay } from "../../lib/format-day.js";
import type { InsightsQuery } from "./use-insights.js";

const kindLabels = { faq: "FAQ", page: "Page", text: "Text" };

export function TopMatchesPanel({ insights }: { insights: InsightsQuery }) {
  return (
    <Card title="What visitors ask about most">
      <PanelContent query={insights}>
        {({ from, matchedSince, topMatches }) =>
          topMatches.length === 0 ? (
            <EmptyState
              title="Nothing to show yet"
              detail="When a question matches one of your FAQs, pages or texts, it is counted here. Questions from before this version of Janua are not."
            />
          ) : (
            <>
              <div className="text-muted-foreground">
                <p>Each answered question counts once, for the FAQ, page or text that matched it best.</p>
                {matchedSince && matchedSince > from ? <p>Counted since {formatDay(matchedSince)}.</p> : null}
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>FAQ, page or text</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead>Questions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {/* Two entries can have the same name, also after one of them was deleted. */}
                  {topMatches.map(({ kind, label, url, count }, index) => (
                    <TableRow key={index}>
                      <TableRowHead className="min-w-50 wrap-anywhere">
                        {url && /^https?:\/\//.test(url) ? (
                          <a href={url} target="_blank" rel="noopener noreferrer" className="underline">
                            {label || url}
                          </a>
                        ) : (
                          label
                        )}
                      </TableRowHead>
                      <TableCell className="text-muted-foreground">{kindLabels[kind]}</TableCell>
                      <TableCell className="tabular-nums">{count.toLocaleString("en-US")}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )
        }
      </PanelContent>
    </Card>
  );
}
